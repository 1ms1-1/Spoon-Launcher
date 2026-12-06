#!/usr/bin/env bash
# Spoon Launcher installer for Android phones (the Termux app).
# Paste this one line into Termux:
#   curl -fsSL https://raw.githubusercontent.com/1ms1-1/Spoon-Launcher/main/scripts/install-termux.sh | bash
#
# It brings Termux up to date, installs Node.js / git / pnpm, downloads Spoon Launcher to
# ~/spoon-launcher, gets its parts ready, adds the `spoon` command and a home-screen shortcut
# (for the Termux:Widget app), then starts it. Running it again updates an existing copy.
#
# Optional settings (environment variables):
#   SPOON_REPO      where to download from (default: the GitHub repository)
#   SPOON_DIR       where to put it (default: ~/spoon-launcher)
#   SPOON_NO_START  1 = install only, don't start
set -eo pipefail

REPO="${SPOON_REPO:-https://github.com/1ms1-1/Spoon-Launcher.git}"
DIR="${SPOON_DIR:-$HOME/spoon-launcher}"
NAME="스푼런처"

step() { printf '\n\033[1;38;5;211m[%s]\033[0m \033[1m%s\033[0m\n' "$1" "$2"; }
ok() { printf '      \033[38;5;121mOK\033[0m %s\n' "$1"; }
die() {
  printf '\n  \033[38;5;210m%s\033[0m\n' "$1"
  shift
  for line in "$@"; do printf '  \033[2m%s\033[0m\n' "$line"; done
  printf '\n'
  exit 1
}
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

printf '\n  \033[1;38;5;211m스푼 런처\033[0m \033[38;5;230mSPOON LAUNCHER\033[0m  휴대폰 설치\n'

if [ -z "${PREFIX:-}" ] || ! command -v pkg >/dev/null 2>&1; then
  die "이 설치 파일은 안드로이드의 Termux 앱 전용이에요." \
    "PC에서는 start-spoon.bat(윈도우)이나  node scripts/launcher.mjs  로 켜 주세요."
fi

# 1. Termux tools. An out-of-date Termux is the most common reason Node.js fails to start.
step "1/4" "Termux 도구를 최신으로 맞출게요 (처음엔 몇 분 걸려요)"
pkg upgrade -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold \
  || die "Termux 도구를 업데이트하지 못했어요." "인터넷 연결을 확인하고 다시 붙여넣어 주세요." \
    "계속 안 되면  termux-change-repo  로 다른 서버를 고른 뒤 다시 해 보세요."
command -v git >/dev/null 2>&1 || pkg install -y git || die "git을 설치하지 못했어요."
command -v node >/dev/null 2>&1 || pkg install -y nodejs-lts || true
if [ "$(node_major)" -lt 24 ]; then
  # The long-term-support build can lag behind; the current build is always new enough.
  pkg install -y nodejs || true
fi
[ "$(node_major)" -ge 24 ] || die "Node.js 24 이상을 설치하지 못했어요." "pkg install nodejs  를 입력한 뒤 다시 붙여넣어 주세요."
node -e 'require("node:sqlite")' >/dev/null 2>&1 \
  || die "이 Node.js에는 대화 저장에 쓰는 SQLite가 들어 있지 않아요." "pkg install nodejs  로 최신 Node.js를 설치한 뒤 다시 붙여넣어 주세요."
# pnpm-workspace.yaml uses pnpm 11 settings (allowBuilds).
if [ "$(pnpm --version 2>/dev/null | cut -d. -f1)" != "11" ]; then
  npm install -g pnpm@11 || die "pnpm을 설치하지 못했어요." "인터넷 연결을 확인하고 다시 붙여넣어 주세요."
fi
ok "Node.js v$(node -p 'process.versions.node') · git · pnpm"

# 2. Download, or update a copy that is already here.
if [ -d "$DIR/.git" ]; then
  step "2/4" "이미 설치되어 있어서 최신 버전으로 바꿀게요"
  git -C "$DIR" pull --ff-only \
    || die "최신 버전을 받지 못했어요." "직접 고친 파일이 있으면 받을 수 없어요.  git -C $DIR status  로 확인해 주세요."
elif [ -e "$DIR" ]; then
  die "$DIR 폴더가 이미 있는데 스푼 런처가 아니에요." "그 폴더의 이름을 바꾸거나 지운 뒤 다시 붙여넣어 주세요."
else
  step "2/4" "스푼 런처를 받을게요"
  git clone --depth 1 "$REPO" "$DIR" || die "스푼 런처를 받지 못했어요." "인터넷 연결을 확인하고 다시 붙여넣어 주세요."
fi
ok "$DIR"

# 3. Parts and screen files. The launcher does the same checks on every start, so this only
# moves the slow first-time work into the installer.
step "3/4" "부품을 설치하고 화면 파일을 만들게요 (처음엔 몇 분 걸려요)"
(cd "$DIR" && node scripts/launcher.mjs --prepare) || die "준비하다가 멈췄어요. 위쪽의 오류 내용을 확인해 주세요."

# 4. The `spoon` command and the home-screen shortcut.
step "4/4" "spoon 명령어와 홈 화면 바로가기를 만들게요"
shebang="#!/usr/bin/env bash"
[ -x "$PREFIX/bin/bash" ] && shebang="#!$PREFIX/bin/bash"
mkdir -p "$PREFIX/bin" "$HOME/.shortcuts"
printf '%s\nexec bash "%s/scripts/spoon.sh" "$@"\n' "$shebang" "$DIR" > "$PREFIX/bin/spoon"
printf '%s\nexec bash "%s/scripts/spoon.sh"\n' "$shebang" "$DIR" > "$HOME/.shortcuts/$NAME"
chmod 700 "$PREFIX/bin/spoon" "$HOME/.shortcuts/$NAME"
ok "spoon 명령어"
ok "홈 화면 바로가기 (Termux:Widget 앱에서 '$NAME')"

printf '\n  \033[1;38;5;121m설치 완료!\033[0m\n'
printf '  \033[2m·\033[0m 다음부터는 Termux에서 \033[1mspoon\033[0m 만 입력하면 켜져요.\n'
printf '  \033[2m·\033[0m 업데이트 \033[1mspoon update\033[0m · 백업 \033[1mspoon backup\033[0m · 도움말 \033[1mspoon help\033[0m\n'
printf '  \033[2m·\033[0m Termux:Widget 앱을 깔면 홈 화면 위젯에서 \033[1m%s\033[0m 를 눌러 바로 켤 수 있어요.\n\n' "$NAME"

if [ "${SPOON_NO_START:-}" = "1" ]; then
  exit 0
fi
# `curl ... | bash` feeds this script through stdin; give the server the keyboard back.
if { true </dev/tty; } 2>/dev/null; then
  exec bash "$DIR/scripts/spoon.sh" </dev/tty
fi
exec bash "$DIR/scripts/spoon.sh"
