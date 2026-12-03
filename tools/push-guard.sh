#!/usr/bin/env bash
# tools/push-guard.sh —— 带并发防护的推送脚本
#
# 用法：bash tools/push-guard.sh [branch]
# 流程：fetch 远端 → 比较本地 HEAD 与 origin/<branch> → 不一致直接 abort → 一致才普通 push。
# 不做 rebase、不做 force、不改工作区；有并发提交时必须人工处理。
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${1:-master}"

cd "$REPO_DIR"

LOCAL_HEAD="$(git rev-parse HEAD)"
git fetch origin "$BRANCH"
REMOTE_HEAD="$(git rev-parse "origin/$BRANCH")"

if [ "$LOCAL_HEAD" != "$REMOTE_HEAD" ]; then
  echo "abort: 远端有新提交，停止推送（不自动 rebase / force）" >&2
  echo "  local  = $LOCAL_HEAD" >&2
  echo "  remote = $REMOTE_HEAD" >&2
  echo "  处理：git fetch origin && git log --oneline HEAD..origin/$BRANCH，人工确认后再决定是否推送" >&2
  exit 1
fi

echo "push guard ok: local == remote == $LOCAL_HEAD"
git push origin "$BRANCH:$BRANCH"
echo "pushed: $BRANCH -> $LOCAL_HEAD"
