// Package flota is the Go SDK for the FLOTA platform (Re.Pack pure-runtime
// SaaS). It covers the device surface: release resolution, bundle fetch with
// integrity verification, and idempotent analytics reporting.
//
// Server-side callers authenticate with an API token (Bearer); devices
// authenticate with a per-app device key sent as X-FloTA-App-Key.
package flota

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

// Version is the SDK release identifier reported in the User-Agent.
const Version = "0.1.0"

// APIKeyHeader is the header device endpoints authenticate with. It mirrors
// server/internal/auth.APIKeyHeader — the wire contract is pinned there.
const APIKeyHeader = "X-FloTA-App-Key"

// DefaultBaseURL is used when ClientOptions.BaseURL is empty.
const DefaultBaseURL = "http://localhost:8080"

// DefaultMaxRetries bounds retries for 5xx responses and transport errors.
const DefaultMaxRetries = 3

// DefaultRetryBase is the first backoff step; each retry doubles it.
const DefaultRetryBase = 250 * time.Millisecond

// Client talks to a FLOTA server. It is safe for concurrent use.
type Client struct {
	http       *http.Client
	baseURL    string
	apiToken   string // Bearer, server-side automation
	deviceKey  string // X-FloTA-App-Key, per-app device identity
	maxRetries int
	retryBase  time.Duration
	resolveTTL time.Duration // negative disables resolve caching
	userAgent  string
	cache      *resolveCache
}

// ClientOptions configures a Client. Zero values fall back to defaults.
type ClientOptions struct {
	// BaseURL of the FLOTA server, e.g. https://flota.example.com.
	// Empty defaults to DefaultBaseURL.
	BaseURL string
	// APIToken authenticates server-side calls as a Bearer token.
	APIToken string
	// DeviceKey authenticates device calls (resolve, events, bundles).
	DeviceKey string
	// HTTPClient is pluggable for tests and custom transports.
	// Nil uses a default client with sane timeouts.
	HTTPClient *http.Client
	// MaxRetries on 5xx and transport errors. 0 means DefaultMaxRetries;
	// negative disables retrying.
	MaxRetries int
	// RetryBase is the first backoff duration. 0 means DefaultRetryBase.
	RetryBase time.Duration
	// ResolveTTL bounds how long Resolve serves a cached response before
	// refetching. 0 means DefaultResolveTTL; a negative value disables
	// resolve caching.
	ResolveTTL time.Duration
}

// NewClient builds a Client. Both auth kinds may be set when a process acts
// as server and device; each call uses whichever its endpoint requires.
func NewClient(opts ClientOptions) (*Client, error) {
	base := opts.BaseURL
	if base == "" {
		base = DefaultBaseURL
	}
	u, err := url.Parse(base)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return nil, fmt.Errorf("flota: invalid base URL %q", base)
	}
	hc := opts.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 30 * time.Second}
	}
	retries := opts.MaxRetries
	if retries == 0 {
		retries = DefaultMaxRetries
	}
	base_ := opts.RetryBase
	if base_ == 0 {
		base_ = DefaultRetryBase
	}
	return &Client{
		http:       hc,
		baseURL:    base,
		apiToken:   opts.APIToken,
		deviceKey:  opts.DeviceKey,
		maxRetries: retries,
		retryBase:  base_,
		resolveTTL: opts.ResolveTTL,
		userAgent:  "flota-sdk-go/" + Version,
		cache:      newResolveCache(opts.ResolveTTL),
	}, nil
}

// APIError is a structured non-2xx response. The server renders errors as
// {"error": "..."} and constraint rejections additionally carry "constraint".
type APIError struct {
	StatusCode int
	Message    string
	Constraint string // non-empty on 409 incompatible-release rejections
}

func (e *APIError) Error() string {
	msg := e.Message
	if msg == "" {
		msg = http.StatusText(e.StatusCode)
	}
	if e.Constraint != "" {
		return fmt.Sprintf("flota: %d %s (constraint: %s)", e.StatusCode, msg, e.Constraint)
	}
	return fmt.Sprintf("flota: %d %s", e.StatusCode, msg)
}

// errBody is the wire shape of every error response the server emits.
type errBody struct {
	Error      string `json:"error"`
	Constraint string `json:"constraint"`
}

// do performs one request against the server with retries on 5xx and
// transport failures. body may be nil; when set it is sent as JSON and the
// same bytes are replayed on every attempt (idempotent by construction).
func (c *Client) do(ctx context.Context, method, path string, query url.Values, body []byte, out any) error {
	var lastErr error
	for attempt := 0; attempt <= c.maxRetries; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(c.retryBase << uint(attempt-1)):
			}
		}
		lastErr = c.attempt(ctx, method, path, query, body, out)
		if lastErr == nil {
			return nil
		}
		var apiErr *APIError
		if errors.As(lastErr, &apiErr) && apiErr.StatusCode < 500 {
			return apiErr // 4xx is a caller problem; retrying cannot fix it
		}
	}
	return lastErr
}

// attempt issues a single HTTP exchange and decodes the response.
func (c *Client) attempt(ctx context.Context, method, path string, query url.Values, body []byte, out any) error {
	u := c.baseURL + path
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	var rdr io.Reader
	if body != nil {
		rdr = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, u, rdr)
	if err != nil {
		return fmt.Errorf("flota: build request: %w", err)
	}
	req.Header.Set("User-Agent", c.userAgent)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	switch {
	case c.deviceKey != "":
		req.Header.Set(APIKeyHeader, c.deviceKey)
	case c.apiToken != "":
		req.Header.Set("Authorization", "Bearer "+c.apiToken)
	}

	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("flota: %s %s: %w", method, path, err) // transport: retryable
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("flota: read response: %w", err)
	}

	if resp.StatusCode >= 400 {
		var eb errBody
		_ = json.Unmarshal(raw, &eb) // a non-JSON error body still reports below
		return &APIError{StatusCode: resp.StatusCode, Message: eb.Error, Constraint: eb.Constraint}
	}
	if out == nil || len(bytes.TrimSpace(raw)) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("flota: decode %s %s: %w", method, path, err)
	}
	return nil
}

// ResolveOptions selects the release a device should load. Channel defaults
// to "production" server-side when empty.
type ResolveOptions struct {
	App         string
	Channel     string
	Platform    string // "ios" | "android"
	Runtime     string // "jsc" | "hermes"
	HostVersion string
}

// Resolve fetches the pinned release contract for a device: the presigned
// manifest entry URL, the expected bundle integrity hash, and cache policy.
// 404 (no published release) surfaces as *APIError, not as a miss sentinel —
// the reporter records resolve_miss from the caller side.
//
// Caching mirrors the TS DeviceClient with a TTL on top: a successful
// response is cached per resolve-options key and served fresh within TTL;
// a network-level failure (after the retry budget) falls back to the last
// cached response for that key regardless of age, or an *OfflineError when
// none exists; API errors (401 unknown key, 404 resolve miss, 409
// constraint) always propagate as *APIError.
func (c *Client) Resolve(ctx context.Context, opts ResolveOptions) (*ResolveResponse, error) {
	if opts.App == "" {
		return nil, errors.New("flota: ResolveOptions.App is required")
	}
	key := resolveCacheKey(opts)
	if c.resolveTTL >= 0 {
		if res, ok := c.cache.fresh(key); ok {
			out := res // a copy: callers must not mutate shared cache state
			return &out, nil
		}
	}
	q := url.Values{}
	q.Set("app", opts.App)
	setIfNotEmpty(q, "channel", opts.Channel)
	setIfNotEmpty(q, "platform", opts.Platform)
	setIfNotEmpty(q, "runtime", opts.Runtime)
	setIfNotEmpty(q, "hostVersion", opts.HostVersion)
	out := ResolveResponse{}
	err := c.do(ctx, http.MethodGet, "/device/v1/resolve", q, nil, &out)
	if err == nil {
		c.cache.put(key, out)
		return &out, nil
	}
	var apiErr *APIError
	if errors.As(err, &apiErr) {
		return nil, apiErr // server answered: never mask its verdict with a cache hit
	}
	if res, ok := c.cache.lastGood(key); ok {
		fallback := res
		return &fallback, nil
	}
	return nil, &OfflineError{Key: key, Err: err}
}

// OfflineError reports a resolve that failed at the network level (after the
// retry budget) with no last-good cached response to fall back on. It
// mirrors the TS SDK's OfflineError. API errors (the server answered) are
// *APIError, never OfflineError.
type OfflineError struct {
	Key string // the resolve-options cache key that missed
	Err error  // the underlying transport error
}

func (e *OfflineError) Error() string {
	return fmt.Sprintf("flota: network unavailable and no cached resolve for %q: %v", e.Key, e.Err)
}

func (e *OfflineError) Unwrap() error { return e.Err }

// ResolveResponse is the wire contract every device depends on — a valid
// MF-2 remote definition the host feeds into the federation runtime. Field
// names mirror server/internal/api.ResolveResponse; the JSON shape is pinned
// by contract tests on both sides.
type ResolveResponse struct {
	App       string           `json:"app"`
	Release   string           `json:"release"`
	Channel   string           `json:"channel"`
	Entry     string           `json:"entry"`
	Integrity ResolveIntegrity `json:"integrity"`
	Cache     ResolveCache     `json:"cache"`
	// Rollout is present only while a staged rollout is active on the
	// channel (< 100%). Read-only: the server buckets devices — this SDK
	// never decides cohorts client-side.
	Rollout *ResolveRollout `json:"rollout,omitempty"`
}

// ResolveRollout surfaces the channel's staged-rollout state: the enforced
// percentage and whether this device resolved the target (in cohort) or the
// previous servable release (fallback).
type ResolveRollout struct {
	Percentage int  `json:"percentage"`
	InCohort   bool `json:"in_cohort"`
}

// ResolveIntegrity carries the expected digest of the bundle artifacts.
type ResolveIntegrity struct {
	SHA256 string `json:"sha256"`
}

// ResolveCache carries the device-side cache policy.
type ResolveCache struct {
	MaxAgeSec int `json:"maxAgeSec"`
}

// FetchBundle downloads a bundle (or any stored object) by key and verifies
// its SHA-256 when wantSHA is non-empty. The digest is hex-encoded, matching
// the server's integrity.sha256 format. Verification failure aborts with
// *IntegrityError before any byte reaches the caller.
func (c *Client) FetchBundle(ctx context.Context, url, wantSHA string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("flota: build bundle request: %w", err)
	}
	req.Header.Set("User-Agent", c.userAgent)
	if c.deviceKey != "" && isDeviceBundleURL(url, c.baseURL) {
		req.Header.Set(APIKeyHeader, c.deviceKey)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("flota: fetch bundle: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, &APIError{StatusCode: resp.StatusCode, Message: http.StatusText(resp.StatusCode)}
	}
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("flota: read bundle: %w", err)
	}
	if wantSHA != "" {
		got := sha256Hex(raw)
		if got != wantSHA {
			return nil, &IntegrityError{Want: wantSHA, Got: got}
		}
	}
	return raw, nil
}

// IntegrityError reports a bundle whose bytes do not match the digest the
// resolve contract promised. The bundle must not be installed.
type IntegrityError struct {
	Want string // expected hex sha256 from resolve
	Got  string // actual hex sha256 of the bytes
}

func (e *IntegrityError) Error() string {
	return fmt.Sprintf("flota: bundle integrity mismatch: want sha256 %s, got %s", e.Want, e.Got)
}

// isDeviceBundleURL reports whether url points at this client's own server,
// where bundle routes require the app-key header. Presigned URLs point at
// object storage and must not carry it.
func isDeviceBundleURL(raw, base string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	b, err := url.Parse(base)
	if err != nil {
		return false
	}
	return u.Host == b.Host
}

func setIfNotEmpty(q url.Values, key, val string) {
	if val != "" {
		q.Set(key, val)
	}
}
