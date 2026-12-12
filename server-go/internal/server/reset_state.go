package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

type resetTarget struct {
	path string
	info os.FileInfo
}

// ResetServerState removes only validated server-state files after confirming
// that no process has them open. The caller must also check the server port.
func ResetServerState(dataDir string, resetIdentity bool) error {
	return resetServerState(dataDir, resetIdentity, checkResetTargetsUnused)
}

func resetServerState(dataDir string, resetIdentity bool, checkUnused func([]string) error) error {
	targets, err := planServerStateReset(dataDir, resetIdentity)
	if err != nil {
		return err
	}
	paths := make([]string, 0, len(targets))
	for _, target := range targets {
		paths = append(paths, target.path)
		fmt.Printf("Reset target: %s\n", target.path)
	}
	if err := checkUnused(paths); err != nil {
		return err
	}
	for _, target := range targets {
		current, err := os.Lstat(target.path)
		if err != nil || !os.SameFile(target.info, current) {
			return fmt.Errorf("reset target changed after validation: %s", target.path)
		}
		if err := os.Remove(target.path); err != nil {
			return fmt.Errorf("remove reset target %s: %w", target.path, err)
		}
		fmt.Printf("Removed: %s\n", target.path)
	}
	return nil
}

func planServerStateReset(dataDir string, resetIdentity bool) ([]resetTarget, error) {
	if strings.TrimSpace(dataDir) == "" {
		return nil, errors.New("server data directory is empty")
	}
	inputRoot, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, fmt.Errorf("resolve server data directory: %w", err)
	}
	root, err := resolveResetDataRoot(inputRoot)
	if err != nil {
		return nil, err
	}
	if root != inputRoot {
		fmt.Printf("Resolved server data directory: %s\n", root)
	}
	registryPath := filepath.Join(root, "servers_index.json")
	registryTarget, err := inspectResetTarget(registryPath)
	if err != nil {
		return nil, err
	}
	databases := []string{DefaultStorePath(root)}
	if registryTarget != nil {
		data, err := os.ReadFile(registryPath)
		if err != nil {
			return nil, fmt.Errorf("read server registry: %w", err)
		}
		current, err := os.Lstat(registryPath)
		if err != nil || !os.SameFile(registryTarget.info, current) ||
			current.Size() != registryTarget.info.Size() || !current.ModTime().Equal(registryTarget.info.ModTime()) {
			return nil, fmt.Errorf("server registry changed during reset planning: %s", registryPath)
		}
		var registry serverRegistryFile
		if err := json.Unmarshal(data, &registry); err != nil || registry.Servers == nil {
			return nil, fmt.Errorf("invalid server registry %s", registryPath)
		}
		for _, entry := range registry.Servers {
			if strings.TrimSpace(entry.ID) == "" || strings.TrimSpace(entry.DBPath) == "" {
				return nil, fmt.Errorf("invalid database entry in server registry %s", registryPath)
			}
			database, err := filepath.Abs(entry.DBPath)
			if err != nil {
				return nil, fmt.Errorf("resolve registry database %q: %w", entry.DBPath, err)
			}
			relative, err := filepath.Rel(inputRoot, database)
			if err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) && !filepath.IsAbs(relative) {
				database = filepath.Join(root, relative)
			}
			databases = append(databases, database)
		}
	}

	var targets []resetTarget
	seen := make(map[string]bool)
	add := func(path string) error {
		absolute, err := filepath.Abs(path)
		if err != nil {
			return fmt.Errorf("resolve reset target %q: %w", path, err)
		}
		if seen[absolute] {
			return nil
		}
		seen[absolute] = true
		target, err := inspectResetTarget(absolute)
		if err != nil {
			return err
		}
		if target != nil {
			targets = append(targets, *target)
		} else {
			fmt.Printf("Reset target not present: %s\n", absolute)
		}
		return nil
	}
	for _, database := range databases {
		if !strings.HasSuffix(database, ".sqlite3") {
			return nil, fmt.Errorf("invalid SQLite database path: %q", database)
		}
		for _, suffix := range []string{"", "-wal", "-shm", "-journal"} {
			if err := add(database + suffix); err != nil {
				return nil, err
			}
		}
		if resetIdentity {
			keyPrefix := strings.TrimSuffix(filepath.Base(database), ".sqlite3")
			if filepath.Base(database) == filepath.Base(DefaultStorePath(root)) {
				keyPrefix = ""
			} else {
				keyPrefix += "."
			}
			for _, suffix := range []string{"server-gpg-key.asc", "server-gpg-private-key.asc"} {
				if err := add(filepath.Join(filepath.Dir(database), keyPrefix+suffix)); err != nil {
					return nil, err
				}
			}
		}
	}
	if err := add(registryPath + ".tmp"); err != nil {
		return nil, err
	}
	if err := add(registryPath); err != nil {
		return nil, err
	}
	return targets, nil
}

func resolveResetDataRoot(path string) (string, error) {
	var missing []string
	for {
		resolved, err := filepath.EvalSymlinks(path)
		if err == nil {
			for i := len(missing) - 1; i >= 0; i-- {
				resolved = filepath.Join(resolved, missing[i])
			}
			return resolved, nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("resolve server data directory %s: %w", path, err)
		}
		if info, statErr := os.Lstat(path); statErr == nil && info.Mode()&os.ModeSymlink != 0 {
			return "", fmt.Errorf("server data directory contains a dangling symbolic link: %s", path)
		} else if statErr != nil && !errors.Is(statErr, os.ErrNotExist) {
			return "", fmt.Errorf("inspect server data directory %s: %w", path, statErr)
		}
		parent := filepath.Dir(path)
		if parent == path {
			return "", fmt.Errorf("resolve server data directory %s: %w", path, err)
		}
		missing = append(missing, filepath.Base(path))
		path = parent
	}
}

func inspectResetTarget(path string) (*resetTarget, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("inspect reset target %s: %w", path, err)
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("reset target is not a regular file: %s", path)
	}
	for parent := filepath.Dir(path); ; parent = filepath.Dir(parent) {
		parentInfo, err := os.Lstat(parent)
		if err != nil {
			return nil, fmt.Errorf("inspect reset target parent %s: %w", parent, err)
		}
		if parentInfo.Mode()&os.ModeSymlink != 0 {
			return nil, fmt.Errorf("reset target traverses a symbolic link: %s", path)
		}
		if filepath.Dir(parent) == parent {
			break
		}
	}
	return &resetTarget{path: path, info: info}, nil
}

func checkResetTargetsUnused(paths []string) error {
	tool := "lsof"
	if _, err := exec.LookPath(tool); err != nil {
		tool = "fuser"
		if _, err := exec.LookPath(tool); err != nil {
			return errors.New("lsof or fuser is required to safely check reset targets")
		}
	}
	for _, path := range paths {
		args := []string{"-t", "--", path}
		if tool == "fuser" {
			args = []string{path}
		}
		output, err := exec.Command(tool, args...).CombinedOutput()
		if err == nil {
			return fmt.Errorf("reset target is in use: %s", path)
		}
		var exitErr *exec.ExitError
		if !errors.As(err, &exitErr) || exitErr.ExitCode() != 1 || len(output) != 0 {
			return fmt.Errorf("cannot safely check reset target %s: %w: %s", path, err, strings.TrimSpace(string(output)))
		}
	}
	return nil
}
