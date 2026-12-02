// Package storage talks to RustFS (S3 API, path-style) for bundle bytes:
// presigned PUTs for uploads, presigned GETs for device delivery, and
// immutable /org/app/version/platform/runtime/ key layout.
package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

// Config for the S3/RustFS endpoint.
type Config struct {
	Endpoint   string // e.g. http://localhost:9000
	Region     string // any region; RustFS accepts us-east-1
	AccessKey  string
	SecretKey  string
	Bucket     string
	PresignTTL time.Duration
}

// Client wraps the S3 API client plus its presigner.
type Client struct {
	api     *s3.Client
	presign *s3.PresignClient
	cfg     Config
	http    *http.Client
}

// New builds a client against a path-style endpoint (RustFS semantics).
func New(cfg Config) *Client {
	if cfg.Region == "" {
		cfg.Region = "us-east-1"
	}
	if cfg.PresignTTL == 0 {
		cfg.PresignTTL = 15 * time.Minute
	}
	api := s3.NewFromConfig(aws.Config{
		Region: cfg.Region,
		Credentials: aws.CredentialsProviderFunc(func(ctx context.Context) (aws.Credentials, error) {
			return aws.Credentials{AccessKeyID: cfg.AccessKey, SecretAccessKey: cfg.SecretKey}, nil
		}),
		BaseEndpoint: &cfg.Endpoint,
	}, func(o *s3.Options) { o.UsePathStyle = true })
	presign := s3.NewPresignClient(api)
	return &Client{api: api, presign: presign, cfg: cfg, http: &http.Client{Timeout: 60 * time.Second}}
}

// Bucket returns the configured S3 bucket name.
func (c *Client) Bucket() string { return c.cfg.Bucket }

// EnsureBucket is the boot-time readiness probe: it verifies the S3 endpoint
// answers and the configured bucket exists, creating the bucket when missing.
// Idempotent — an existing bucket owned by us is a no-op. A dead endpoint or
// rejected credentials fails here so the server never boots half-ready.
func (c *Client) EnsureBucket(ctx context.Context) error {
	_, err := c.api.HeadBucket(ctx, &s3.HeadBucketInput{Bucket: aws.String(c.cfg.Bucket)})
	if err == nil {
		return nil
	}
	if !isBucketMissing(err) {
		return fmt.Errorf("storage endpoint %s unreachable: %w", c.cfg.Endpoint, err)
	}
	_, err = c.api.CreateBucket(ctx, &s3.CreateBucketInput{
		Bucket: aws.String(c.cfg.Bucket),
	})
	if err == nil {
		return nil
	}
	// Concurrent creation (or a re-run against an existing bucket) is fine.
	var ae *types.BucketAlreadyExists
	var ao *types.BucketAlreadyOwnedByYou
	if errors.As(err, &ae) || errors.As(err, &ao) {
		return nil
	}
	return fmt.Errorf("storage endpoint %s create bucket %s: %w", c.cfg.Endpoint, c.cfg.Bucket, err)
}

// PresignPut mints a short-lived upload URL the CLI/dashboard uses to push
// bundle bytes straight to RustFS.
func (c *Client) PresignPut(ctx context.Context, key, contentType string) (string, error) {
	req, err := c.presign.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(c.cfg.Bucket),
		Key:         aws.String(key),
		ContentType: aws.String(contentType),
	}, s3.WithPresignExpires(c.cfg.PresignTTL))
	if err != nil {
		return "", fmt.Errorf("presign put %s: %w", key, err)
	}
	return req.URL, nil
}

// PresignGet mints a short-lived download URL for the resolve contract.
func (c *Client) PresignGet(ctx context.Context, key string) (string, error) {
	req, err := c.presign.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(c.cfg.Bucket),
		Key:    aws.String(key),
	}, s3.WithPresignExpires(c.cfg.PresignTTL))
	if err != nil {
		return "", fmt.Errorf("presign get %s: %w", key, err)
	}
	return req.URL, nil
}

// Head probes object existence and size (complete-upload verification).
func (c *Client) Head(ctx context.Context, key string) (int64, bool, error) {
	out, err := c.api.HeadObject(ctx, &s3.HeadObjectInput{
		Bucket: aws.String(c.cfg.Bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		if isNotFound(err) {
			return 0, false, nil
		}
		return 0, false, fmt.Errorf("head %s: %w", key, err)
	}
	if out.ContentLength != nil {
		return *out.ContentLength, true, nil
	}
	return 0, true, nil
}

// Get streams object bytes — the bundle fetch route pipes these to devices.
func (c *Client) Get(ctx context.Context, key string) (io.ReadCloser, string, error) {
	out, err := c.api.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(c.cfg.Bucket),
		Key:    aws.String(key),
	})
	if err != nil {
		return nil, "", fmt.Errorf("get %s: %w", key, err)
	}
	contentType := "application/octet-stream"
	if out.ContentType != nil {
		contentType = *out.ContentType
	}
	return out.Body, contentType, nil
}

// Delete removes an object. Only reachable for draft deletion — published
// artifacts are immutable and are never removed (rollback re-points).
func (c *Client) Delete(ctx context.Context, key string) error {
	_, err := c.api.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(c.cfg.Bucket),
		Key:    aws.String(key),
	})
	return err
}
