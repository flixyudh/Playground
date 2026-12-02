package api

import (
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"testing"
	"time"

	"flota/server/internal/domain"
)

// TestRoleMatrixPure pins the open-permissions matrix at the domain layer:
// every org role passes every permission; membership is the boundary.
func TestRoleMatrixPure(t *testing.T) {
	perms := []string{
		domain.PermReadOrg,
		domain.PermUploadDraft,
		domain.PermManageApps,
		domain.PermPublishRelease,
		domain.PermMintAPIToken,
		domain.PermManageMembers,
		domain.PermManageOrg,
	}
	for _, role := range []domain.Role{domain.RoleMember, domain.RoleAdmin, domain.RoleOwner} {
		for _, perm := range perms {
			if err := domain.CanPerform(role, perm); err != nil {
				t.Errorf("%s should %s: %v", role, perm, err)
			}
		}
	}
	// Unknown roles and permissions are still rejected.
	if err := domain.CanPerform(domain.Role("intruder"), domain.PermReadOrg); err == nil {
		t.Error("unknown role should NOT pass")
	}
	if err := domain.CanPerform(domain.RoleMember, "no.such.perm"); err == nil {
		t.Error("unknown permission should NOT pass")
	}
}

// TestRoleEscalationGuards pins the CanSetRole/CanRemoveMember rules.
func TestRoleEscalationGuards(t *testing.T) {
	if err := domain.CanSetRole(domain.RoleAdmin, domain.RoleOwner, domain.RoleAdmin); err == nil {
		t.Error("admin must not touch an owner")
	}
	if err := domain.CanSetRole(domain.RoleAdmin, domain.RoleMember, domain.RoleOwner); err == nil {
		t.Error("admin must not grant owner")
	}
	if err := domain.CanSetRole(domain.RoleOwner, domain.RoleAdmin, domain.RoleOwner); err != nil {
		t.Errorf("owner grants owner: %v", err)
	}
	if err := domain.CanRemoveMember(domain.RoleAdmin, domain.RoleOwner); err == nil {
		t.Error("admin must not remove an owner")
	}
	if err := domain.CanRemoveMember(domain.RoleAdmin, domain.RoleMember); err != nil {
		t.Errorf("admin removes member: %v", err)
	}
}

// TestCrossOrgIs404: a user who is not a member sees 404 — never 403 — for
// organizations they cannot access (existence is not disclosed).
func TestCrossOrgIs404(t *testing.T) {
	e := testEnvFor(t)
	slug := "victim-" + fmt.Sprint(time.Now().UnixNano()%1_000_000)

	// Owner registers, logs in, creates the victim org.
	registerAndLogin(t, e, uniqEmail("owner"))
	createOrgAsCaller(t, e, "Victim Org", slug)

	// A second user in a different org probes it.
	outsider := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, outsider, uniqEmail("intruder"))

	code, body := outsider.doJSON(t, "GET", "/api/v1/orgs/"+slug, "")
	if code != http.StatusNotFound {
		t.Fatalf("cross-org GET: want 404, got %d %s", code, body)
	}
	code, body = outsider.doJSON(t, "PATCH", "/api/v1/orgs/"+slug, `{"name":"hacked"}`)
	if code != http.StatusNotFound {
		t.Fatalf("cross-org PATCH: want 404, got %d %s", code, body)
	}
	code, _ = outsider.doJSON(t, "GET", "/api/v1/orgs/"+slug+"/apps", "")
	if code != http.StatusNotFound {
		t.Fatalf("cross-org apps list: want 404, got %d", code)
	}
	code, _ = outsider.doJSON(t, "GET", "/api/v1/orgs/"+slug+"/members", "")
	if code != http.StatusNotFound {
		t.Fatalf("cross-org members list: want 404, got %d", code)
	}
}

// TestMemberCanActInsideOrg: open permissions (OD-2) — a member can create
// apps and act inside their own org; only the role-escalation guard still
// refuses a member inviting an admin.
func TestMemberCanActInsideOrg(t *testing.T) {
	e := testEnvFor(t)
	slug := "pub-org-" + fmt.Sprint(time.Now().UnixNano()%1_000_000)

	registerAndLogin(t, e, uniqEmail("boss"))
	createOrgAsCaller(t, e, "Pub Org", slug)

	// Create the app as owner.
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+slug+"/apps",
		`{"name":"Host App","kind":"host"}`)
	if code != http.StatusCreated {
		t.Fatalf("create app as owner: got %d %s", code, body)
	}

	// Invite a member by email and accept the invitation (owner-side create).
	code, body = e.doJSON(t, "POST", "/api/v1/orgs/"+slug+"/invitations",
		`{"email":"`+uniqEmail("member")+`","role":"member"}`)
	if code != http.StatusCreated {
		t.Fatalf("invite member: got %d %s", code, body)
	}
	invToken := extractInvitationToken(t, e.Mail.String())

	// The member registers and accepts the invitation.
	member := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	memberEmail := uniqEmail("member")
	registerAndLogin(t, member, memberEmail)
	code, body = member.doJSON(t, "POST", "/api/v1/invitations/accept", `{"token":"`+invToken+`"}`)
	if code != http.StatusOK {
		t.Fatalf("accept invitation: got %d %s", code, body)
	}

	// Member reads the org fine.
	code, _ = member.doJSON(t, "GET", "/api/v1/orgs/"+slug, "")
	if code != http.StatusOK {
		t.Fatalf("member read org: got %d", code)
	}

	// Member can create an app — open permissions, 201 inside their own org.
	code, _ = member.doJSON(t, "POST", "/api/v1/orgs/"+slug+"/apps", `{"name":"Nope","kind":"host"}`)
	if code != http.StatusCreated {
		t.Fatalf("member create app: want 201, got %d", code)
	}
	// The role-escalation guard is unchanged: a member cannot invite an admin.
	code, _ = member.doJSON(t, "POST", "/api/v1/orgs/"+slug+"/members", `{"email":"x@y.z","role":"admin"}`)
	if code != http.StatusForbidden {
		t.Fatalf("member add member: want 403, got %d", code)
	}
}

// jarClient builds a fresh cookie-jar HTTP client.
func jarClient(t *testing.T) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatalf("cookie jar: %v", err)
	}
	return &http.Client{Jar: jar, Timeout: 30 * time.Second}
}
