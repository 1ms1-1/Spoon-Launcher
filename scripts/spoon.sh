#!/usr/bin/env bash
# The `spoon` command on Android (Termux). scripts/install-termux.sh links it as $PREFIX/bin/spoon.
#   spoon          start Spoon Launcher (the browser opens when it is ready)
#   spoon update   get the newest version, then start
#   spoon backup   save the data folder (chats, characters, settings) to the phone's Download folder
#   spoon help     show this list
set -o pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR" || exit 1

usage() {
  printf '\n  \033[1;38;5;211m스푼 런처\033[0m 명령어\n'
  printf '  \033[1mspoon\033[0m          켜기 (준비되면 브라우저가 열려요)\n'
  printf '  \033[1mspoon update\033[0m   최신 버전으로 바꾸고 켜기\n'
  printf '  \033[1mspoon backup\033[0m   대화·캐릭터·설정을 휴대폰 다운로드 폴더에 백업\n'
  printf '  \033[1mspoon help\033[0m     이 안내 보기\n\n'
  printf '  \033[2m끄려면 화면 아래 CTRL 을 누른 채 C 를 누르거나, 알림창의 Termux에서 Exit 를 눌러요.\033[0m\n\n'
}

start() {
  # Without a wake lock Android may pause Termux as soon as the screen turns off or the browser
  # comes to the front, and the server stops answering.
  if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock
    trap 'termux-wake-unlock >/dev/null 2>&1' EXIT
  fi
  node scripts/launcher.mjs
}

update() {
  printf '\n  최신 버전을 받는 중...\n'
  if ! git pull --ff-only; then
    printf '\n  \033[38;5;210m최신 버전을 받지 못했어요.\033[0m\n'
    printf '  \033[2m인터넷 연결을 확인해 주세요. 직접 고친 파일이 있으면 받을 수 없어요 (git status 로 확인).\033[0m\n\n'
    exit 1
  fi
  start
}

backup() {
  local dest="$HOME/storage/downloads"
  if [ ! -d "$dest" ]; then
    printf '\n  휴대폰 저장공간에 쓰려면 권한이 필요해요.\n'
    printf '  곧 뜨는 창에서 \033[1m허용\033[0m 을 누른 뒤, \033[1mspoon backup\033[0m 을 다시 입력해 주세요.\n\n'
    command -v termux-setup-storage >/dev/null 2>&1 && termux-setup-storage
    exit 1
  fi
  local data="${SPOON_DATA_DIR:-$DIR/data}"
  if [ ! -d "$data" ]; then
    printf '\n  아직 백업할 데이터가 없어요. 스푼 런처를 한 번 켜서 써 본 뒤에 해 주세요.\n\n'
    exit 1
  fi
  local name
  name="spoon-backup-$(date +%Y%m%d-%H%M).tar.gz"
  if tar -czf "$dest/$name" -C "$(dirname "$data")" "$(basename "$data")"; then
    printf '\n  \033[38;5;121m백업했어요!\033[0m 다운로드 폴더의 \033[1m%s\033[0m\n' "$name"
    printf '  \033[2m· 스푼 런처를 끈 상태에서 백업하면 가장 안전해요.\033[0m\n'
    printf '  \033[2m· 이 파일엔 API 키를 여는 열쇠도 들어 있어요. 다른 사람에게 보내지 마세요.\033[0m\n\n'
  else
    printf '\n  \033[38;5;210m백업하지 못했어요.\033[0m 휴대폰 저장공간이 남아 있는지 확인해 주세요.\n\n'
    exit 1
  fi
}

case "${1:-}" in
  "" | start) start ;;
  update) update ;;
  backup) backup ;;
  help | -h | --help) usage ;;
  *)
    usage
    exit 1
    ;;
esac
