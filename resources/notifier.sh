#!/bin/sh
# Hook notifier: writes <CORRAL_STATE_DIR>/status/<CORRAL_ID>.json atomically.
#   notifier.sh claude <working|needs-attention|idle>      (hook JSON on stdin)
#   notifier.sh codex <n> [user cmd (n args)] <payload>    (payload is last arg)
[ -n "$CORRAL_ID" ] && [ -n "$CORRAL_STATE_DIR" ] || exit 0

provider=$1
status=""
payload=""
n=0
if [ "$provider" = "claude" ]; then
  status=$2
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

if [ -n "$status" ]; then
  dir=$CORRAL_STATE_DIR/status
  mkdir -p "$dir" || exit 0
  ts=$(date +%s%3N)
  case "$ts" in ''|*[!0-9]*) ts=$(( $(date +%s) * 1000 )) ;; esac
  tmp=$dir/$CORRAL_ID.json.tmp.$$
  printf '{"status":"%s","provider":"%s","ts":%s,"source":"hook"}\n' "$status" "$provider" "$ts" > "$tmp" \
    && mv -f "$tmp" "$dir/$CORRAL_ID.json"
fi

if [ "$provider" = "codex" ] && [ "$n" -gt 0 ]; then
  exec "$@"
fi
exit 0
