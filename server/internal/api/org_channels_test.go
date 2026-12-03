package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"
)

// setupOrgChannels builds an org with two apps, each carrying channels, and
// returns the org slug plus the app slugs. Apps are born with the three
// environment channels (staging/beta/production); one custom channel is
// added to the first app so the listing spans both reserved and custom names.
func setupOrgChannels(t *testing.T, e *testEnv, base string) (string, string, string) {
	t.Helper()
	orgSlug := base + "-org"
	app1, app2 := base+"-app-a", base+"-app-b"

	registerAndLogin(t, e, uniqEmail("ch"))
	createOrgAsCaller(t, e, "Channels Org", orgSlug)

	for _, app := range []string{app1, app2} {
		code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps",
			`{"name":"`+app+`","kind":"host"}`)
		if code != http.StatusCreated {
			t.Fatalf("create app %s: got %d %s", app, code, body)
		}
	}
	// Custom channel on the first app.
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+app1+"/channels",
		`{"name":"canary"}`)
	if code != http.StatusCreated {
		t.Fatalf("create channel: got %d %s", code, body)
	}
	return orgSlug, app1, app2
}

type orgChannelsRow struct {
	ID    string `json:"id"`
	AppID string `json:"app_id"`
	App   struct {
		Slug string `json:"slug"`
		Name string `json:"name"`
	} `json:"app"`
	Name              string  `json:"name"`
	TargetReleaseID   *string `json:"target_release_id"`
	RolloutPercentage int     `json:"rollout_percentage"`
}

// TestOrgChannelsHappyPath: the org-wide listing returns every channel of
// every app in the org, each row carrying its owning app's slug and name.
func TestOrgChannelsHappyPath(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, app1, app2 := setupOrgChannels(t, e, fmt.Sprint(time.Now().UnixNano()%1_000_000))

	code, body := e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/channels", "")
	if code != http.StatusOK {
		t.Fatalf("list org channels: got %d %s", code, body)
	}
	var rows []orgChannelsRow
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatalf("decode rows: %v (%s)", err, body)
	}

	// 3 environment channels per app + 1 custom on app1 = 7.
	if len(rows) != 7 {
		t.Fatalf("want 7 channels across two apps, got %d: %s", len(rows), body)
	}

	byAppChannel := map[string]orgChannelsRow{}
	for _, r := range rows {
		byAppChannel[r.App.Slug+"/"+r.Name] = r
	}
	for _, want := range []struct{ app, name string }{
		{app1, "staging"}, {app1, "beta"}, {app1, "production"}, {app1, "canary"},
		{app2, "staging"}, {app2, "beta"}, {app2, "production"},
	} {
		row, ok := byAppChannel[want.app+"/"+want.name]
		if !ok {
			t.Fatalf("missing row for %s/%s in %s", want.app, want.name, body)
		}
		if row.App.Name == "" {
			t.Fatalf("row %s/%s missing owning app name: %s", want.app, want.name, body)
		}
		if row.AppID == "" || row.ID == "" {
			t.Fatalf("row %s/%s missing ids: %s", want.app, want.name, body)
		}
		// Fresh channels default to 100% rollout and no target.
		if row.RolloutPercentage != 100 || row.TargetReleaseID != nil {
			t.Fatalf("row %s/%s unexpected defaults: %+v", want.app, want.name, row)
		}
	}
}

// TestOrgChannelsNonMemberIs404: a user who is not a member of the org gets
// 404 — never 403 — matching the cross-org convention of sibling org routes.
func TestOrgChannelsNonMemberIs404(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, _, _ := setupOrgChannels(t, e, fmt.Sprint(time.Now().UnixNano()%1_000_000))

	outsider := &testEnv{Srv: e.Srv, Mail: e.Mail, DB: e.DB, Store: e.Store, Client: jarClient(t)}
	registerAndLogin(t, outsider, uniqEmail("intruder"))

	code, body := outsider.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/channels", "")
	if code != http.StatusNotFound {
		t.Fatalf("non-member org channels: want 404, got %d %s", code, body)
	}
}

// TestOrgChannelsEmptyOrgIsEmptyArray: a member org with no apps (and so no
// channels) returns an empty JSON array, not null.
func TestOrgChannelsEmptyOrgIsEmptyArray(t *testing.T) {
	e := testEnvFor(t)
	orgSlug := "empty-ch-" + fmt.Sprint(time.Now().UnixNano()%1_000_000)

	registerAndLogin(t, e, uniqEmail("empty"))
	createOrgAsCaller(t, e, "Empty Org", orgSlug)

	code, body := e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/channels", "")
	if code != http.StatusOK {
		t.Fatalf("empty org channels: got %d %s", code, body)
	}
	if string(body) != "[]" {
		t.Fatalf("empty org must return [], got %s", body)
	}
}
