#!/bin/sh
# Hook notifier: writes <CORRAL_STATE_DIR>/status/<CORRAL_ID>.json atomically.
#   notifier.sh claude <working|needs-attention|idle|session-start>  (hook JSON on stdin)
# Claude hooks also write <CORRAL_STATE_DIR>/inbox/<CORRAL_ID>.json (0600) naming the live messaging
# socket and token; session-start writes only that, no status.
#   notifier.sh codex <n> [user cmd (n args)] <payload>    (payload is last arg)
[ -n "$CORRAL_ID" ] && [ -n "$CORRAL_STATE_DIR" ] || exit 0

provider=$1
status=""
payload=""
n=0
if [ "$provider" = "claude" ]; then
  status=$2
  [ "$status" = "session-start" ] && status=""
  payload=$(cat)
  if [ "$status" = "needs-attention" ]; then
    case "$payload" in *'"idle_prompt"'*) exit 0 ;; esac
  fi
elif [ "$provider" = "codex" ]; then
  n=$2
  case "$n" in ''|*[!0-9]*) n=0 ;; esac
  if [ $# -ge 2 ]; then shift 2; else shift $#; fi
  for last in "$@"; do payload=$last; done
  case "$payload" in *'"agent-turn-complete"'*) status=idle ;; esac
else
  exit 0
fi

ts=$(date +%s%3N)
case "$ts" in ''|*[!0-9]*) ts=$(( $(date +%s) * 1000 )) ;; esac

if [ "$provider" = "claude" ] && [ -n "$CLAUDE_CODE_MESSAGING_SOCKET" ]; then
  case "$CLAUDE_CODE_MESSAGING_SOCKET$CLAUDE_CODE_MESSAGING_TOKEN" in
    *'"'*|*'\'*) ;;
    *)
      (
        umask 077
        idir=$CORRAL_STATE_DIR/inbox
        mkdir -p "$idir" || exit 0
        itmp=$idir/$CORRAL_ID.json.tmp.$$
        printf '{"socket":"%s","token":"%s","ts":%s}\n' "$CLAUDE_CODE_MESSAGING_SOCKET" "$CLAUDE_CODE_MESSAGING_TOKEN" "$ts" > "$itmp" \
          && mv -f "$itmp" "$idir/$CORRAL_ID.json"
      )
      ;;
  esac
fi

if [ -n "$status" ]; then
  dir=$CORRAL_STATE_DIR/status
  mkdir -p "$dir" || exit 0
  tmp=$dir/$CORRAL_ID.json.tmp.$$
  printf '{"status":"%s","provider":"%s","ts":%s,"source":"hook"}\n' "$status" "$provider" "$ts" > "$tmp" \
    && mv -f "$tmp" "$dir/$CORRAL_ID.json"
fi

if [ "$provider" = "codex" ] && [ "$n" -gt 0 ]; then
  exec "$@"
fi
exit 0
