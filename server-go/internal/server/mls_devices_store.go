package server

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
)

const (
	maxMLSKeyPackagesPerDevice     = 100
	maxMLSManifestsPerFetch        = 20
	mlsKeyPackageCapabilityVersion = 2
)

var (
	errMLSUnknownDevice   = errors.New("MLS device is not active in the user's manifest")
	errMLSLeaseSuperseded = errors.New("MLS device lease was superseded")
	errMLSKeyPackageLimit = errors.New("too many MLS KeyPackages for this device")
)

type mlsStaleManifestError struct {
	CurrentSequence int64
}

func (e mlsStaleManifestError) Error() string {
	return fmt.Sprintf("device manifest sequence must follow %d", e.CurrentSequence)
}

// mlsDeviceLease identifies the one session allowed to write for a device. A
// newer lease for the same device makes every older one fail.
type mlsDeviceLease struct {
	UserID   string
	DeviceID string
	Lease    int64
}

type mlsManifestDevice struct {
	DeviceID string
	Active   bool
}

type mlsClaimedKeyPackage struct {
	DeviceID   string
	KeyPackage []byte
}

func checkMLSLeaseTx(tx *sql.Tx, lease mlsDeviceLease) error {
	var active bool
	var current int64
	err := tx.QueryRow(`SELECT active, lease FROM mls_devices WHERE user_id = ? AND device_id = ?`, lease.UserID, lease.DeviceID).Scan(&active, &current)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !active) {
		return errMLSUnknownDevice
	}
	if err != nil {
		return err
	}
	if lease.Lease != current {
		return errMLSLeaseSuperseded
	}
	return nil
}

// publishManifest stores the exact signed manifest text. The server only
// enforces ownership and consecutive sequence numbers; clients verify the
// signature and hash chain against their TOFU pins.
func (m *mlsStore) publishManifest(userID string, sequence int64, signedManifest string, devices []mlsManifestDevice, now int64) error {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var latest int64
	if err := tx.QueryRow(`SELECT COALESCE(MAX(sequence), 0) FROM mls_manifests WHERE user_id = ?`, userID).Scan(&latest); err != nil {
		return err
	}
	if sequence != latest+1 {
		return mlsStaleManifestError{CurrentSequence: latest}
	}
	if _, err := tx.Exec(`INSERT INTO mls_manifests(user_id, sequence, signed_manifest, published_at) VALUES (?, ?, ?, ?)`, userID, sequence, signedManifest, now); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE mls_devices SET active = 0 WHERE user_id = ?`, userID); err != nil {
		return err
	}
	for _, device := range devices {
		if _, err := tx.Exec(`INSERT INTO mls_devices(user_id, device_id, active) VALUES (?, ?, ?)
			ON CONFLICT(user_id, device_id) DO UPDATE SET active = excluded.active`, userID, device.DeviceID, device.Active); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`DELETE FROM mls_keypackages WHERE user_id = ? AND device_id IN (
		SELECT device_id FROM mls_devices WHERE user_id = ? AND active = 0)`, userID, userID); err != nil {
		return err
	}
	return tx.Commit()
}

func (m *mlsStore) manifests(userID string, afterSequence int64) ([]string, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	rows, err := m.store.db.Query(`SELECT signed_manifest FROM mls_manifests WHERE user_id = ? AND sequence > ? ORDER BY sequence LIMIT ?`,
		userID, afterSequence, maxMLSManifestsPerFetch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	manifests := []string{}
	for rows.Next() {
		var manifest string
		if err := rows.Scan(&manifest); err != nil {
			return nil, err
		}
		manifests = append(manifests, manifest)
	}
	return manifests, rows.Err()
}

func (m *mlsStore) acquireLease(userID, deviceID string) (int64, int, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return 0, 0, err
	}
	defer tx.Rollback()
	var active bool
	var lease int64
	err = tx.QueryRow(`SELECT active, lease FROM mls_devices WHERE user_id = ? AND device_id = ?`, userID, deviceID).Scan(&active, &lease)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !active) {
		return 0, 0, errMLSUnknownDevice
	}
	if err != nil {
		return 0, 0, err
	}
	lease++
	if _, err := tx.Exec(`UPDATE mls_devices SET lease = ? WHERE user_id = ? AND device_id = ?`, lease, userID, deviceID); err != nil {
		return 0, 0, err
	}
	available, err := countCompatibleMLSKeyPackages(tx, userID, deviceID)
	if err != nil {
		return 0, 0, err
	}
	return lease, available, tx.Commit()
}

func countCompatibleMLSKeyPackages(tx *sql.Tx, userID, deviceID string) (int, error) {
	var available int
	err := tx.QueryRow(`SELECT COUNT(*) FROM mls_keypackages k
		JOIN mls_keypackage_capabilities c ON c.kp_ref = k.kp_ref
		WHERE k.user_id = ? AND k.device_id = ? AND c.capability_version >= ?`,
		userID, deviceID, mlsKeyPackageCapabilityVersion).Scan(&available)
	return available, err
}

func (m *mlsStore) keyPackageInventory(owner mlsDeviceLease) (int, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := checkMLSLeaseTx(tx, owner); err != nil {
		return 0, err
	}
	return countCompatibleMLSKeyPackages(tx, owner.UserID, owner.DeviceID)
}

func (m *mlsStore) uploadKeyPackages(owner mlsDeviceLease, keyPackages [][]byte, capabilityVersion int64, now int64) (int, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if err := checkMLSLeaseTx(tx, owner); err != nil {
		return 0, err
	}
	for _, keyPackage := range keyPackages {
		digest := sha256.Sum256(keyPackage)
		ref := owner.UserID + "\x00" + owner.DeviceID + "\x00" + hex.EncodeToString(digest[:])
		result, err := tx.Exec(`INSERT OR IGNORE INTO mls_keypackage_refs(kp_ref) VALUES (?)`, ref)
		if err != nil {
			return 0, err
		}
		inserted, err := result.RowsAffected()
		if err != nil {
			return 0, err
		}
		if inserted == 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO mls_keypackages(kp_ref, user_id, device_id, payload, uploaded_at) VALUES (?, ?, ?, ?, ?)`,
			ref, owner.UserID, owner.DeviceID, keyPackage, now); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(`INSERT INTO mls_keypackage_capabilities(kp_ref, capability_version) VALUES (?, ?)`,
			ref, capabilityVersion); err != nil {
			return 0, err
		}
	}
	var available int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM mls_keypackages WHERE user_id = ? AND device_id = ?`, owner.UserID, owner.DeviceID).Scan(&available); err != nil {
		return 0, err
	}
	if available > maxMLSKeyPackagesPerDevice {
		return 0, errMLSKeyPackageLimit
	}
	return available, tx.Commit()
}

// A targeted claim is all-or-nothing; legacy claims retain their partial behavior.
func (m *mlsStore) claimKeyPackages(targetUserID string, minCapabilityVersion int64, targets []string) ([]mlsClaimedKeyPackage, []string, error) {
	m.store.mu.Lock()
	defer m.store.mu.Unlock()
	tx, err := m.store.db.Begin()
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback()

	rows, err := tx.Query(`SELECT device_id FROM mls_devices WHERE user_id = ? AND active = 1 ORDER BY device_id`, targetUserID)
	if err != nil {
		return nil, nil, err
	}
	deviceIDs := []string{}
	for rows.Next() {
		var deviceID string
		if err := rows.Scan(&deviceID); err != nil {
			rows.Close()
			return nil, nil, err
		}
		deviceIDs = append(deviceIDs, deviceID)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}

	claimed := []mlsClaimedKeyPackage{}
	missing := []string{}
	if targets != nil {
		active := make(map[string]bool, len(deviceIDs))
		for _, deviceID := range deviceIDs {
			active[deviceID] = true
		}
		deviceIDs = make([]string, 0, len(targets))
		for _, deviceID := range targets {
			if active[deviceID] {
				deviceIDs = append(deviceIDs, deviceID)
			} else {
				missing = append(missing, deviceID)
			}
		}
	}
	for _, deviceID := range deviceIDs {
		var ref string
		var payload []byte
		err := tx.QueryRow(`SELECT k.kp_ref, k.payload FROM mls_keypackages k
			LEFT JOIN mls_keypackage_capabilities c ON c.kp_ref = k.kp_ref
			WHERE k.user_id = ? AND k.device_id = ? AND COALESCE(c.capability_version, 1) >= ?
			ORDER BY k.uploaded_at, k.kp_ref LIMIT 1`,
			targetUserID, deviceID, minCapabilityVersion).Scan(&ref, &payload)
		if errors.Is(err, sql.ErrNoRows) {
			missing = append(missing, deviceID)
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if _, err := tx.Exec(`DELETE FROM mls_keypackages WHERE kp_ref = ?`, ref); err != nil {
			return nil, nil, err
		}
		claimed = append(claimed, mlsClaimedKeyPackage{DeviceID: deviceID, KeyPackage: payload})
	}
	if targets != nil && len(missing) > 0 {
		return []mlsClaimedKeyPackage{}, missing, nil
	}
	return claimed, missing, tx.Commit()
}
