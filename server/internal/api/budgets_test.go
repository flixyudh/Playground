package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// budgetRelease mirrors the create-release response for the fields budget
// tests assert on.
type budgetRelease struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	// BudgetWarning is the warn-only publish outcome, present on the release
	// row both in the publish response and in the get-release round-trip.
	BudgetWarning *struct {
		Code          string `json:"code"`
		BudgetBytes   int64  `json:"budget_bytes"`
		ActualBytes   int64  `json:"actual_bytes"`
		PreviousBytes *int64 `json:"previous_bytes"`
	} `json:"budget_warning"`
}

// createSizedRelease creates a draft whose artifacts carry explicit
// client-declared size_bytes and uploads bytes through the presigned PUTs.
func createSizedRelease(t *testing.T, e *testEnv, orgSlug, appSlug, version, channel string, sizes ...int64) budgetRelease {
	t.Helper()
	arts := make([]string, 0, len(sizes))
	for i, size := range sizes {
		kind := "container"
		if i == 0 {
			kind = "manifest"
		}
		arts = append(arts, fmt.Sprintf(`{"filename":"file-%d","kind":"%s","sha256":"s%d","size_bytes":%d}`, i, kind, i, size))
	}
	payload := `{"version":"` + version + `","platform":"ios","runtime":"hermes","channel":"` + channel + `","artifacts":[` + strings.Join(arts, ",") + `]}`
	code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug+"/releases", payload)
	if code != http.StatusCreated {
		t.Fatalf("create release: got %d %s", code, body)
	}
	var rel struct {
		ID        string `json:"id"`
		Status    string `json:"status"`
		Artifacts []struct {
			UploadURL string `json:"upload_url"`
		} `json:"artifacts"`
	}
	if err := json.Unmarshal(body, &rel); err != nil {
		t.Fatalf("release response: %v", err)
	}
	if rel.Status != "draft" {
		t.Fatalf("release status: want draft, got %s", rel.Status)
	}
	for _, art := range rel.Artifacts {
		resp, err := http.DefaultClient.Do(mustRequest(t, art.UploadURL))
		if err != nil {
			t.Fatalf("presigned upload: %v", err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("presigned upload: status %d", resp.StatusCode)
		}
	}
	return budgetRelease{ID: rel.ID, Status: rel.Status}
}

func mustRequest(t *testing.T, url string) *http.Request {
	t.Helper()
	req, err := http.NewRequest(http.MethodPut, url, strings.NewReader("bundle-bytes"))
	if err != nil {
		t.Fatalf("presigned upload request: %v", err)
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	return req
}

func setBudget(t *testing.T, e *testEnv, orgSlug, appSlug, budget string) (int, []byte) {
	t.Helper()
	return e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug, `{"size_budget_bytes":`+budget+`}`)
}

// TestPublishSizeBudget covers the warn-only guardrail: publish always
// succeeds; the warning appears only when the reported artifact sum is
// strictly above the app's budget.
func TestPublishSizeBudget(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "budget")

	if code, body := setBudget(t, e, orgSlug, appSlug, "1000"); code != http.StatusOK {
		t.Fatalf("set budget: got %d %s", code, body)
	}

	t.Run("no budget means no behavior change", func(t *testing.T) {
		// Fresh app without a budget: publish a huge release, expect silence.
		code, body := e.doJSON(t, "POST", "/api/v1/orgs/"+orgSlug+"/apps",
			`{"name":"budgetfree-app","kind":"host","min_host_version":"5.4.0"}`)
		if code != http.StatusCreated {
			t.Fatalf("create app: got %d %s", code, body)
		}
		rel := createSizedRelease(t, e, orgSlug, "budgetfree-app", "9.0.0", "production", 5_000_000)
		code, body = e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
		if code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
		var got budgetRelease
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("publish response: %v", err)
		}
		if got.BudgetWarning != nil {
			t.Fatalf("no budget set: want no warning, got %+v", got.BudgetWarning)
		}
	})

	t.Run("sum under budget publishes without warning", func(t *testing.T) {
		rel := createSizedRelease(t, e, orgSlug, appSlug, "1.0.0", "production", 400, 500)
		code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
		if code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
		var got budgetRelease
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("publish response: %v", err)
		}
		if got.BudgetWarning != nil {
			t.Fatalf("sum 900 < budget 1000: want no warning, got %+v", got.BudgetWarning)
		}
	})

	t.Run("exactly equal sum does not warn", func(t *testing.T) {
		rel := createSizedRelease(t, e, orgSlug, appSlug, "1.1.0", "staging", 600, 400)
		code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
		if code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
		var got budgetRelease
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("publish response: %v", err)
		}
		if got.BudgetWarning != nil {
			t.Fatalf("sum 1000 == budget 1000: want no warning, got %+v", got.BudgetWarning)
		}
	})

	t.Run("sum strictly above budget warns but publish still succeeds", func(t *testing.T) {
		// production's target is 1.0.0 (900 bytes): publishing 2.0.0 over the
		// budget supersedes it, so previous_bytes must be 900.
		rel := createSizedRelease(t, e, orgSlug, appSlug, "2.0.0", "production", 700, 400)
		code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
		if code != http.StatusOK {
			t.Fatalf("publish must still succeed: got %d %s", code, body)
		}
		var got budgetRelease
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("publish response: %v", err)
		}
		w := got.BudgetWarning
		if w == nil {
			t.Fatal("sum 1100 > budget 1000: want warning, got none")
		}
		if w.Code != "size_budget_exceeded" || w.BudgetBytes != 1000 || w.ActualBytes != 1100 {
			t.Fatalf("warning shape: got %+v", w)
		}
		if w.PreviousBytes == nil || *w.PreviousBytes != 900 {
			t.Fatalf("previous bytes: want 900, got %+v", w.PreviousBytes)
		}

		// The warning is persisted on the release row and round-trips
		// through release get.
		code, body = e.doJSON(t, "GET", "/api/v1/releases/"+rel.ID, "")
		if code != http.StatusOK {
			t.Fatalf("get release: got %d %s", code, body)
		}
		var detail struct {
			Release budgetRelease `json:"release"`
		}
		if err := json.Unmarshal(body, &detail); err != nil {
			t.Fatalf("get response: %v", err)
		}
		persisted := detail.Release.BudgetWarning
		if persisted == nil || persisted.Code != "size_budget_exceeded" ||
			persisted.BudgetBytes != 1000 || persisted.ActualBytes != 1100 ||
			persisted.PreviousBytes == nil || *persisted.PreviousBytes != 900 {
			t.Fatalf("warning round-trip: got %+v", persisted)
		}
	})

	t.Run("first publish on an empty channel warns with no previous bytes", func(t *testing.T) {
		rel := createSizedRelease(t, e, orgSlug, appSlug, "3.0.0", "beta", 2000)
		code, body := e.doJSON(t, "POST", "/api/v1/releases/"+rel.ID+"/publish", "")
		if code != http.StatusOK {
			t.Fatalf("publish: got %d %s", code, body)
		}
		var got budgetRelease
		if err := json.Unmarshal(body, &got); err != nil {
			t.Fatalf("publish response: %v", err)
		}
		if got.BudgetWarning == nil {
			t.Fatal("sum 2000 > budget 1000: want warning, got none")
		}
		if got.BudgetWarning.PreviousBytes != nil {
			t.Fatalf("no prior target on beta: want null previous_bytes, got %+v", got.BudgetWarning.PreviousBytes)
		}
	})
}

// TestAppSizeBudgetUpdate proves the PATCH semantics: a number sets the
// budget, null clears it, absence leaves it untouched, negatives are
// refused.
func TestAppSizeBudgetUpdate(t *testing.T) {
	e := testEnvFor(t)
	orgSlug, appSlug, _ := setupReleaseApp(t, e, "budgetset")

	code, body := setBudget(t, e, orgSlug, appSlug, "2097152")
	if code != http.StatusOK {
		t.Fatalf("set budget: got %d %s", code, body)
	}
	code, body = e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug, "")
	if code != http.StatusOK {
		t.Fatalf("get app: got %d %s", code, body)
	}
	var app struct {
		SizeBudgetBytes *int64 `json:"size_budget_bytes"`
	}
	if err := json.Unmarshal(body, &app); err != nil {
		t.Fatalf("app response: %v", err)
	}
	if app.SizeBudgetBytes == nil || *app.SizeBudgetBytes != 2097152 {
		t.Fatalf("budget: want 2097152, got %+v", app.SizeBudgetBytes)
	}

	// Absent field leaves the stored budget untouched.
	code, body = e.doJSON(t, "PATCH", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug, `{"name":"renamed"}`)
	if code != http.StatusOK {
		t.Fatalf("rename: got %d %s", code, body)
	}
	code, body = e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug, "")
	json.Unmarshal(body, &app)
	if app.SizeBudgetBytes == nil || *app.SizeBudgetBytes != 2097152 {
		t.Fatalf("absent size_budget_bytes changed the budget: got %+v", app.SizeBudgetBytes)
	}

	// Null clears it.
	code, body = setBudget(t, e, orgSlug, appSlug, "null")
	if code != http.StatusOK {
		t.Fatalf("clear budget: got %d %s", code, body)
	}
	code, body = e.doJSON(t, "GET", "/api/v1/orgs/"+orgSlug+"/apps/"+appSlug, "")
	if err := json.Unmarshal(body, &app); err != nil {
		t.Fatalf("app response: %v", err)
	}
	if app.SizeBudgetBytes != nil {
		t.Fatalf("null size_budget_bytes: want cleared, got %+v", app.SizeBudgetBytes)
	}

	// Negative budgets are refused.
	if code, _ := setBudget(t, e, orgSlug, appSlug, "-1"); code != http.StatusBadRequest {
		t.Fatalf("negative budget: want 400, got %d", code)
	}
}

// TestMigrationAppBudgets proves migration 000005: both nullable budget
// columns appear on up and leave without a trace on down; pre-existing rows
// survive with NULL budgets and no warning.
func TestMigrationAppBudgets(t *testing.T) {
	env := newMigrationEnv(t)
	columnExists := func(table, column string) bool {
		t.Helper()
		q := `SELECT count(*) FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`
		var n int
		if err := env.db.QueryRow(q, table, column).Scan(&n); err != nil {
			t.Fatalf("column check: %v", err)
		}
		return n == 1
	}

	env.migrateTo(4)
	if columnExists("apps", "size_budget_bytes") || columnExists("releases", "budget_warning") {
		t.Fatal("budget columns exist before migration 000005")
	}

	_, appID, releaseID := env.seedPreMigrationApp()
	env.migrateTo(5)
	if !columnExists("apps", "size_budget_bytes") || !columnExists("releases", "budget_warning") {
		t.Fatal("budget columns missing after migration 000005")
	}
	// Nullable: the pre-migration rows read back untouched, budget and
	// warning both NULL.
	if got := env.scalar(t, `SELECT COALESCE(size_budget_bytes::text, '') FROM apps WHERE id = '`+appID+`'`); got != "" {
		t.Errorf("pre-migration app gained a budget: %s", got)
	}
	if got := env.scalar(t, `SELECT COALESCE(budget_warning::text, '') FROM releases WHERE id = '`+releaseID+`'`); got != "" {
		t.Errorf("pre-migration release gained a budget warning: %s", got)
	}

	env.migrateTo(4)
	if columnExists("apps", "size_budget_bytes") || columnExists("releases", "budget_warning") {
		t.Fatal("down-migration left budget columns behind")
	}
}
