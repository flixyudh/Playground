package ratelimit

import (
	"sync"
	"testing"
	"time"
)

func TestNewPerMinutePanicsOnZero(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("expected panic on perMinute=0")
		}
	}()
	NewPerMinute(0)
}

func TestAllowAdmitsBurstThenRejects(t *testing.T) {
	l := NewPerMinute(5)
	for i := 0; i < 5; i++ {
		if ok, _ := l.Allow("k"); !ok {
			t.Fatalf("request %d rejected within burst", i+1)
		}
	}
	if ok, retry := l.Allow("k"); ok || retry <= 0 {
		t.Fatalf("want rejection with positive retry, got ok=%v retry=%v", ok, retry)
	}
}

func TestAllowRefillsOverTime(t *testing.T) {
	// 60/min = 1 token per second: after the burst, one token recovers
	// within roughly a second.
	l := NewPerMinute(60)
	for i := 0; i < 60; i++ {
		l.Allow("k")
	}
	if ok, _ := l.Allow("k"); ok {
		t.Fatal("expected rejection right after burst")
	}
	time.Sleep(1100 * time.Millisecond)
	if ok, _ := l.Allow("k"); !ok {
		t.Fatal("expected admission after refill")
	}
}

func TestKeysAreIsolated(t *testing.T) {
	l := NewPerMinute(1)
	if ok, _ := l.Allow("a"); !ok {
		t.Fatal("key a first request rejected")
	}
	if ok, _ := l.Allow("b"); !ok {
		t.Fatal("key b rejected by key a's spend — not isolated")
	}
	if ok, _ := l.Allow("a"); ok {
		t.Fatal("key a second request admitted — budget not enforced")
	}
}

func TestConcurrentUse(t *testing.T) {
	l := NewPerMinute(1000)
	var wg sync.WaitGroup
	admitted := make([]bool, 2000)
	for i := 0; i < 2000; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			ok, _ := l.Allow("shared")
			admitted[i] = ok
		}(i)
	}
	wg.Wait()
	count := 0
	for _, ok := range admitted {
		if ok {
			count++
		}
	}
	// Burst 1000 admits exactly 1000; the refill rate could admit a few
	// more over the window, but never more than the burst + elapsed refill.
	if count < 1000 || count > 1100 {
		t.Fatalf("admitted %d of 2000 concurrent requests on a 1000 burst", count)
	}
}
