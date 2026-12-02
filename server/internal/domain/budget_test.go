package domain

import "testing"

func TestSizeBudgetWarning(t *testing.T) {
	budget := int64(100)
	previous := int64(40)

	t.Run("no budget means no warning", func(t *testing.T) {
		if got := SizeBudgetWarning(nil, 1000, &previous); got != nil {
			t.Fatalf("want nil warning, got %+v", got)
		}
	})

	t.Run("sum strictly above budget warns", func(t *testing.T) {
		got := SizeBudgetWarning(&budget, 101, &previous)
		if got == nil {
			t.Fatal("want warning, got nil")
		}
		if got.Code != BudgetWarningExceeded {
			t.Errorf("code: want %s, got %s", BudgetWarningExceeded, got.Code)
		}
		if got.BudgetBytes != 100 || got.ActualBytes != 101 {
			t.Errorf("bytes: got %+v", got)
		}
		if got.PreviousBytes == nil || *got.PreviousBytes != 40 {
			t.Errorf("previous bytes: got %+v", got.PreviousBytes)
		}
	})

	t.Run("exactly equal sum does not warn", func(t *testing.T) {
		if got := SizeBudgetWarning(&budget, 100, &previous); got != nil {
			t.Fatalf("want nil warning at boundary, got %+v", got)
		}
	})

	t.Run("sum under budget does not warn", func(t *testing.T) {
		if got := SizeBudgetWarning(&budget, 99, nil); got != nil {
			t.Fatalf("want nil warning, got %+v", got)
		}
	})
}
