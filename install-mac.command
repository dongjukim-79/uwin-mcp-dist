#!/bin/bash
# UWIN MCP 설치 (macOS) — 더블클릭 또는 터미널에서 bash install-mac.command
# Node.js 20 이상인지 확인하고 scripts/install.mjs(설치 본체 — 윈도우·맥·리눅스 공용)를 부른다.
# 설치 위치를 바꾸려면: UWIN_MCP_INSTALL_DIR=/원하는/경로 bash install-mac.command
SRC="$(cd "$(dirname "$0")" && pwd)" || exit 1
pause() { [ -t 0 ] && read -p "Enter를 누르면 닫힙니다..." _; }
if [ ! -f "$SRC/package.json" ]; then
  echo "압축을 먼저 풀고, 풀린 UWIN-MCP 폴더 안의 설치 파일을 실행하세요."
  pause; exit 1
fi
if ! command -v node >/dev/null 2>&1 || [ "$(node -p "parseInt(process.versions.node)" 2>/dev/null || echo 0)" -lt 20 ]; then
  echo "Node.js 20 이상(LTS)이 필요합니다. 설치한 뒤 이 파일을 다시 실행하세요 — https://nodejs.org/ko"
  open "https://nodejs.org/ko" 2>/dev/null
  pause; exit 1
fi
node "$SRC/scripts/install.mjs"
RC=$?
pause
exit $RC
