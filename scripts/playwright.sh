#!/usr/bin/env bash
# Run Playwright inside a container. Browsers come from the image; the npm packages come
# from the host's node_modules via the bind mount, so the container needs no network
# access at all -- cdn.playwright.dev is blocked by the egress allowlist on this machine,
# so `npx playwright install` will always fail here.
#
# Two traps that will cost you half an hour (see AGENTS.md):
#
#   1. The image ships chromium-1228, which only matches @playwright/test 1.61.1.
#      That version is pinned exactly in package.json (no caret) on purpose. Bump the
#      image and the package together, never one alone.
#
#   2. Docker runs rootless here, so the host uid already maps to root inside the
#      container. Do NOT pass --user: it maps to an unprivileged subuid and everything
#      fails with EACCES.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="mcr.microsoft.com/playwright:v1.61.1-noble"

exec docker run --rm \
  -v "$ROOT:/work" -w /work \
  -e HOME=/work \
  -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
  "$IMAGE" \
  npx playwright test "$@"
