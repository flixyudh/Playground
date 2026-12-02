package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"flota/server/internal/auth"
)

func uniqEmail(prefix string) string {
	return fmt.Sprintf("%s-%d@test.local", prefix, time.Now().UnixNano())
}

// registerAndLogin boots a user through register + login on env e.
func registerAndLogin(t *testing.T, e *testEnv, email string) {
	t.Helper()
	code, body := e.doJSON(t, "POST", "/api/v1/auth/register",
		`{"email":"`+email+`","password":"correct horse battery","name":"Test"}`)
	if code != http.StatusCreated {
		t.Fatalf("register: got %d %s", code, body)
	}
	code, body = e.doJSON(t, "POST", "/api/v1/auth/login",
		`{"email":"`+email+`","password":"correct horse battery"}`)
	if code != http.StatusOK {
		t.Fatalf("login: got %d %s", code, body)
	}
}

// createOrgAsCaller creates an org through the API (caller becomes owner).
func createOrgAsCaller(t *testing.T, e *testEnv, name, slug string) {
	t.Helper()
	code, body := e.doJSON(t, "POST", "/api/v1/orgs",
		`{"name":"`+name+`","slug":"`+slug+`"}`)
	if code != http.StatusCreated {
		t.Fatalf("create org: got %d %s", code, body)
	}
}

// TestAuthRegisterDuplicateEmail409 pins the duplicate-email contract: the
// handler's 409 branch depends on GORM TranslateError — without it the
// driver error never becomes gorm.ErrDuplicatedKey and registration
// returns 500 instead (regression guard for the seed's idempotency).
func TestAuthRegisterDuplicateEmail409(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("dup")

	registerAndLogin(t, e, email)

	code, body := e.doJSON(t, "POST", "/api/v1/auth/register",
		`{"email":"`+email+`","password":"correct horse battery","name":"Test"}`)
	if code != http.StatusConflict {
		t.Fatalf("duplicate register: got %d %s, want 409", code, body)
	}
}

// TestAuthRegisterLoginRefreshRotation covers the spec's rotation requirement:
// refresh replaces the token, the old one is dead on reuse.
func TestAuthRegisterLoginRefreshRotation(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("auth")

	registerAndLogin(t, e, email)
	oldRefresh := jarCookie(t, e, auth.RefreshCookieName)

	// Rotate: the presented refresh cookie is consumed and replaced.
	code, body := e.doJSON(t, "POST", "/api/v1/auth/refresh", "")
	if code != http.StatusOK {
		t.Fatalf("refresh: got %d %s", code, body)
	}

	// Reuse of the rotated token is rejected: replay the OLD refresh token
	// explicitly with a jar-less client.
	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "POST", "/api/v1/auth/refresh", nil,
		map[string]string{"Cookie": auth.RefreshCookieName + "=" + oldRefresh})
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("refresh reuse: want 401, got %d", resp.StatusCode)
	}
}

// jarCookie reads a cookie value out of the env client's jar.
func jarCookie(t *testing.T, e *testEnv, name string) string {
	t.Helper()
	for _, c := range e.Client.Jar.Cookies(mustURL(t, e.Srv.URL)) {
		if c.Name == name {
			return c.Value
		}
	}
	t.Fatalf("cookie %s not in jar", name)
	return ""
}

// mustURL parses a test server URL.
func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("url %s: %v", raw, err)
	}
	return u
}

// TestAuthLogoutRevokesSession: after logout the session row is revoked
// server-side and /me refuses the old access cookie.
func TestAuthLogoutRevokesSession(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("logout")

	registerAndLogin(t, e, email)

	code, body := e.doJSON(t, "GET", "/api/v1/me", "")
	if code != http.StatusOK {
		t.Fatalf("me before logout: got %d %s", code, body)
	}

	code, body = e.doJSON(t, "POST", "/api/v1/auth/logout", "")
	if code != http.StatusOK {
		t.Fatalf("logout: got %d %s", code, body)
	}

	code, body = e.doJSON(t, "GET", "/api/v1/me", "")
	if code != http.StatusUnauthorized {
		t.Fatalf("me after logout: want 401, got %d %s", code, body)
	}
}

// TestPasswordChangeRevokesSessions: changing a password kills every live
// session, old password stops working, new one logs in.
func TestPasswordChangeRevokesSessions(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("pwchange")

	registerAndLogin(t, e, email)

	code, body := e.doJSON(t, "POST", "/api/v1/auth/change-password",
		`{"current_password":"correct horse battery","new_password":"newer horse battery 2"}`)
	if code != http.StatusOK {
		t.Fatalf("change-password: got %d %s", code, body)
	}

	// The current session was revoked with the password change.
	code, _ = e.doJSON(t, "GET", "/api/v1/me", "")
	if code != http.StatusUnauthorized {
		t.Fatalf("me after password change: want 401, got %d", code)
	}

	// Old password no longer works.
	code, _ = e.doJSON(t, "POST", "/api/v1/auth/login",
		`{"email":"`+email+`","password":"correct horse battery"}`)
	if code != http.StatusUnauthorized {
		t.Fatalf("login with old password: want 401, got %d", code)
	}

	// New one does.
	code, body = e.doJSON(t, "POST", "/api/v1/auth/login",
		`{"email":"`+email+`","password":"newer horse battery 2"}`)
	if code != http.StatusOK {
		t.Fatalf("login with new password: got %d %s", code, body)
	}
}

// TestAPITokenBearerAndRevocation covers hashed storage, Bearer auth, and
// revocation taking effect on the next request.
func TestAPITokenBearerAndRevocation(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("token")
	slug := "token-org-" + fmt.Sprint(time.Now().UnixNano()%1_000_000)

	registerAndLogin(t, e, email)
	createOrgAsCaller(t, e, "Token Org", slug)

	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+slug+"/api-tokens", `{"name":"ci"}`)
	if code != http.StatusCreated {
		t.Fatalf("mint token: got %d %s", code, body)
	}
	var minted struct {
		Token string `json:"token"`
		ID    string `json:"id"`
	}
	if err := json.Unmarshal(body, &minted); err != nil || minted.Token == "" {
		t.Fatalf("mint token response: %s (%v)", body, err)
	}

	// Bearer auth works for /me, with a jar-less client.
	anon := &http.Client{Timeout: 30 * time.Second}
	resp := e.doWith(t, anon, "GET", "/api/v1/me", nil,
		map[string]string{"Authorization": "Bearer " + minted.Token})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("bearer /me: got %d", resp.StatusCode)
	}
	resp.Body.Close()

	// Revoke; the next Bearer request is 401.
	code, body = e.doJSON(t, "DELETE", "/api/v1/orgs/"+slug+"/api-tokens/"+minted.ID, "")
	if code != http.StatusOK {
		t.Fatalf("revoke token: got %d %s", code, body)
	}
	resp = e.doWith(t, anon, "GET", "/api/v1/me", nil,
		map[string]string{"Authorization": "Bearer " + minted.Token})
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bearer after revoke: want 401, got %d", resp.StatusCode)
	}
}

// TestVerifyEmailSingleUse drives the verification link out of the log
// mailer: first verify succeeds, the token is burned afterwards.
func TestVerifyEmailSingleUse(t *testing.T) {
	e := testEnvFor(t)
	email := uniqEmail("verify")

	registerAndLogin(t, e, email)

	token := extractTokenFromMail(t, e.Mail.String())
	if token == "" {
		t.Fatalf("no verification token in mail log: %s", e.Mail.String())
	}

	code, body := e.doJSON(t, "POST", "/api/v1/auth/verify-email", `{"token":"`+token+`"}`)
	if code != http.StatusOK {
		t.Fatalf("verify-email: got %d %s", code, body)
	}
	// Second use fails — single-use token.
	code, _ = e.doJSON(t, "POST", "/api/v1/auth/verify-email", `{"token":"`+token+`"}`)
	if code != http.StatusBadRequest {
		t.Fatalf("verify-email reuse: want 400, got %d", code)
	}
}

// extractTokenFromMail pulls the token query param out of the log mailer's
// verification link.
func extractTokenFromMail(t *testing.T, log string) string {
	t.Helper()
	return extractTokenAfterMarker(t, log, "/verify-email?token=")
}

// extractInvitationToken pulls the opaque token out of the log mailer's
// invitation link (/invite/<raw>).
func extractInvitationToken(t *testing.T, log string) string {
	t.Helper()
	return extractTokenAfterMarker(t, log, "/invite/")
}

func extractTokenAfterMarker(t *testing.T, log, marker string) string {
	t.Helper()
	i := strings.Index(log, marker)
	if i < 0 {
		return ""
	}
	rest := log[i+len(marker):]
	if j := strings.IndexAny(rest, "\n\\\" "); j >= 0 {
		return rest[:j]
	}
	return rest
}
