package domain

// BudgetWarningCode marks a release whose total artifact size strictly
// exceeded the app's size budget at publish time.
const BudgetWarningExceeded = "size_budget_exceeded"

// BudgetWarning is the warn-only publish outcome stored on the release row
// (releases.budget_warning) and surfaced in the dashboard. Publish itself
// always succeeds — the warning is a guardrail, not a gate.
type BudgetWarning struct {
	Code          string `json:"code"`
	BudgetBytes   int64  `json:"budget_bytes"`
	ActualBytes   int64  `json:"actual_bytes"`
	PreviousBytes *int64 `json:"previous_bytes"`
}

// SizeBudgetWarning builds the warning for a publish whose reported artifact
// size crossed the app's budget. Exactly-equal sums do not warn (strictly
// greater comparison); a nil budget means the app opted out of budgets
// entirely. previous is the artifact total of the release this publish
// supersedes on the channel, nil when there is none.
func SizeBudgetWarning(budget *int64, actual int64, previous *int64) *BudgetWarning {
	if budget == nil || actual <= *budget {
		return nil
	}
	return &BudgetWarning{
		Code:          BudgetWarningExceeded,
		BudgetBytes:   *budget,
		ActualBytes:   actual,
		PreviousBytes: previous,
	}
}
