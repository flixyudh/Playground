#!/usr/bin/env bash
# Content-contract guard for the docs site (OD-4 spec, art_QmhcBEgo).
#
# The Stitch REST API design shows example endpoints (`/v1/manifest/...`,
# `bundleUrl`) that contradict the shipped resolve contract. The real contract
# (`/device/v1/resolve`) must stay verbatim; the design's presentation is
# adopted, never its content. This grep fails CI if a design-fiction path
# leaks into the docs.
set -euo pipefail
cd "$(dirname "$0")/.."

# Forbidden: design-fiction endpoint fragments that do not exist in the API.
forbidden_patterns=(
  '/v1/manifest/'
  'bundleUrl'
)

failed=0
for pattern in "${forbidden_patterns[@]}"; do
  if grep -rn --include='*.mdx' --include='*.md' -e "$pattern" docs/; then
    echo "ERROR: forbidden design-fiction endpoint fragment '$pattern' found in docs content" >&2
    failed=1
  fi
done

# Required: the shipped device resolve contract stays referenced verbatim.
if ! grep -rq --include='*.mdx' --include='*.md' -e '/device/v1/resolve' docs/; then
  echo "ERROR: shipped resolve contract (/device/v1/resolve) missing from docs content" >&2
  failed=1
fi

if [ "$failed" -ne 0 ]; then
  exit 1
fi

echo "docs content contract OK: no /v1/manifest/ or bundleUrl paths; /device/v1/resolve present"
