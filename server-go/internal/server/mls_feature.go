// MLS-only: process-wide gate for the experimental MLS delivery service.
package server

import (
	"os"
	"strings"
	"sync/atomic"
)

// MLS is off unless main enables it with -mls or MLS_ENABLED. When off, no
// tenant opens the MLS tables and MLS socket requests report "unavailable".
var mlsEnabled atomic.Bool

func SetMLSEnabled(enabled bool) { mlsEnabled.Store(enabled) }

func MLSEnabled() bool { return mlsEnabled.Load() }

func MLSEnabledFromEnv() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("MLS_ENABLED"))) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}
