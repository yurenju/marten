#!/usr/bin/env bash
# 在容器裡跑 Playwright。瀏覽器用 image 內建的，套件用 host 裝好的 node_modules 掛進去，
# 所以容器完全不需要對外網路——cdn.playwright.dev 在這台被出口白名單擋住，
# `npx playwright install` 一定會失敗。
#
# 兩個會浪費你半小時的坑（詳見 AGENTS.md）：
#
#   1. image 內的瀏覽器是 chromium-1228，只對得上 @playwright/test 1.61.1。
#      package.json 裡那個版本是刻意釘死的（沒有 caret），升級時 image 要一起換。
#
#   2. 這台的 docker 是 rootless 模式，host 的 uid 已經映射成容器內的 root。
#      不要加 --user，加了會映射到沒有權限的 subuid 然後 EACCES。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="mcr.microsoft.com/playwright:v1.61.1-noble"

exec docker run --rm \
  -v "$ROOT:/work" -w /work \
  -e HOME=/work \
  -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
  "$IMAGE" \
  npx playwright test "$@"
