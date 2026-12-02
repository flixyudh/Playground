package api

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func timeNow() time.Time { return time.Now().UTC() }

func relIDUnmarshal(raw string, id *uuid.UUID) error {
	parsed, err := uuid.Parse(raw)
	if err != nil {
		return err
	}
	*id = parsed
	return nil
}

// fail renders a JSON error body.
func fail(c *gin.Context, code int, msg string) {
	c.JSON(code, gin.H{"error": msg})
}

// failDB maps persistence failures to statuses without leaking SQL details.
func failDB(c *gin.Context, err error) {
	c.JSON(http.StatusInternalServerError, gin.H{"error": "internal error"})
}

// slugify reduces a name to a URL-safe slug (orgs, apps).
func slugify(name string) string {
	out := make([]rune, 0, len(name))
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			out = append(out, r)
		case r >= 'A' && r <= 'Z':
			out = append(out, r+('a'-'A'))
		case r == ' ' || r == '-' || r == '_' || r == '.':
			out = append(out, '-')
		}
	}
	s := string(out)
	// trim leading/trailing dashes
	for len(s) > 0 && s[0] == '-' {
		s = s[1:]
	}
	for len(s) > 0 && s[len(s)-1] == '-' {
		s = s[:len(s)-1]
	}
	return s
}
