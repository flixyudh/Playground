package auth

import (
	"net/http"
	"time"
)

// Cookie names. Tokens stay http-only — the SPA never reads them.
const (
	AccessCookieName  = "flota_access"
	RefreshCookieName = "flota_refresh"
	APIKeyHeader      = "X-FloTA-App-Key" // device keys, not user auth
)

// CookieOpts control cookie attributes (Secure flips on behind TLS).
type CookieOpts struct {
	Secure    bool
	Domain    string
	AccessTTL time.Duration
	// RefreshTTL matches the session row lifetime.
	RefreshTTL time.Duration
}

func setCookie(w http.ResponseWriter, name, value string, maxAge time.Duration, opts CookieOpts) {
	http.SetCookie(w, &http.Cookie{
		Name:     name,
		Value:    value,
		Path:     "/",
		Domain:   opts.Domain,
		MaxAge:   int(maxAge.Seconds()),
		HttpOnly: true,
		Secure:   opts.Secure,
		SameSite: http.SameSiteLaxMode,
	})
}

// SetSessionCookies writes the access JWT and refresh token cookies.
func SetSessionCookies(w http.ResponseWriter, accessToken, refreshToken string, opts CookieOpts) {
	setCookie(w, AccessCookieName, accessToken, opts.AccessTTL, opts)
	setCookie(w, RefreshCookieName, refreshToken, opts.RefreshTTL, opts)
}

// ClearSessionCookies expires both session cookies.
func ClearSessionCookies(w http.ResponseWriter, opts CookieOpts) {
	setCookie(w, AccessCookieName, "", -1, opts)
	setCookie(w, RefreshCookieName, "", -1, opts)
}
