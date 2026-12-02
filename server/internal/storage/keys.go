package storage

import (
	"errors"
	"fmt"

	awshttp "github.com/aws/aws-sdk-go-v2/aws/transport/http"
)

// isNotFound reports whether err is an S3 404 (object absent). Head probes
// use it to report absence without treating it as an error.
func isNotFound(err error) bool {
	var re *awshttp.ResponseError
	return errors.As(err, &re) && re.HTTPStatusCode() == 404
}

// isBucketMissing reports whether err is the 404 HeadBucket returns for an
// absent bucket (distinct from an unreachable endpoint or bad credentials).
func isBucketMissing(err error) bool {
	return isNotFound(err)
}

// BundleKey is the immutable object key layout:
// /org/app/version/platform/runtime/filename. Once written a key is never
// overwritten or deleted while its release is published — rollback re-points
// a channel, it never removes objects.
func BundleKey(orgSlug, appSlug, version string, platform, runtime, filename string) string {
	return fmt.Sprintf("%s/%s/%s/%s/%s/%s", orgSlug, appSlug, version, platform, runtime, filename)
}
