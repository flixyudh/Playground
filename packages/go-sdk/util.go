package flota

import (
	"crypto/sha256"
	"encoding/hex"
)

// sha256Hex digests raw bytes to lowercase hex, the format the server's
// integrity.sha256 field uses.
func sha256Hex(raw []byte) string {
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}
