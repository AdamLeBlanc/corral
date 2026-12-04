#!/bin/sh
# Starts a command inside the session's delegated cgroup scope, corral-<id>.scope.
#   corral-cgroup.sh [--join-only] [--wait] <corral-id> -- <command...>
# Create: a new scope with a 'supervisor' leaf and +memory for children; join: an existing scope's
# 'supervisor' (through a throwaway scope, since moving out of the tmux server's cgroup is refused).
# --join-only never creates (windows and splits). --wait lets a join wait up to about 3s for the scope;
# without it a join checks once.
# Any failure runs the command as is. The command runs exactly once; its exit status is ours.
join_only=0
wait_join=0
while :; do
  case ${1:-} in
    --join-only) join_only=1; shift ;;
    --wait) wait_join=1; shift ;;
    *) break ;;
  esac
done
id=${1:-}
[ $# -gt 0 ] && shift
[ "${1:-}" = "--" ] && shift
root=${CORRAL_CGROUP_ROOT:-/sys/fs/cgroup}   # test seam; passed to the inner scripts
rc=127

# record/forget set or clear @corral_cgroup_parent on the pane's tmux session; defined here and in the inner
# scripts. A grouped session (a -view-N one) shares the windows but not the options, and '-t <pane>' may
# pick it, so every session of the group gets it.
record='sessions() {
  [ -n "${TMUX_PANE:-}" ] || return 0
  g=$(tmux display-message -p -t "$TMUX_PANE" "#{session_group}" 2>/dev/null) || return 0
  if [ -z "$g" ]; then tmux display-message -p -t "$TMUX_PANE" "#{session_id}" 2>/dev/null; return 0; fi
  tmux list-sessions -F "#{session_id}	#{session_group}" 2>/dev/null |
    while IFS="	" read -r sid sg; do [ "$sg" = "$g" ] && echo "$sid"; done
  return 0
}
record() {
  for s in $(sessions); do tmux set-option -t "$s" @corral_cgroup_parent "$cg" >/dev/null 2>&1; done
  return 0
}
forget() {
  for s in $(sessions); do tmux set-option -u -t "$s" @corral_cgroup_parent >/dev/null 2>&1; done
  return 0
}'
eval "$record"
log() { [ "${CORRAL_CGROUP_DEBUG:-}" = 1 ] && echo "corral-cgroup: $*" >&2; return 0; }
# plain "reason" "$@". An agent starting without a scope forgets the recorded one, so it never names a dead
# scope; a window (join-only) leaves the agent's record alone.
plain() {
  log "$1"; shift
  unset CORRAL_CGROUP_PARENT
  [ $join_only = 0 ] && forget
  exec "$@"; exit 127
}
# dash refuses the first exit while a job is stopped ("You have stopped jobs.") and carries on with the next
# command; never let that fall through to a second start.
finish() { while :; do exit "$1"; done; }

case $id in
  '' | *[!A-Za-z0-9._-]*) plain "unsafe id '$id'" "$@" ;;
esac
[ $# -gt 0 ] || plain "no command"
command -v systemd-run >/dev/null 2>&1 || plain "no systemd-run" "$@"
marker=$(mktemp 2>/dev/null) || plain "mktemp failed" "$@"

# Inner scripts. Positional args: marker, then (create) the cgroup root or (join) the parent, then the
# command. Removing the marker tells the outer shell the command was started. systemd-run's own stderr is
# silenced (see sdrun); the inner script first restores the real stderr from fd 9. If that fails, the
# marker stays and the outer shell falls back. A join removes it only once the move succeeds; a failed
# move exits instead, so the outer shell goes on as for any failed join (an agent creates the scope again).
prelude='exec 2>&9 9>&-'
create="$prelude
"'rm -f "$1"'"
$record"'
cg=$2$(cut -d: -f3 /proc/self/cgroup)
shift 2
if { grep -qw memory "$cg/cgroup.controllers" && mkdir -p "$cg/supervisor" &&
     echo $$ > "$cg/supervisor/cgroup.procs" && echo +memory > "$cg/cgroup.subtree_control"; } 2>/dev/null; then
  export CORRAL_CGROUP_PARENT="$cg"; record
else
  unset CORRAL_CGROUP_PARENT; forget
fi
exec "$@"'
join="$prelude
$record"'
m=$1 cg=$2
shift 2
{ echo $$ > "$cg/supervisor/cgroup.procs"; } 2>/dev/null || exit 1
rm -f "$m"
export CORRAL_CGROUP_PARENT="$cg"; record
exec "$@"'

unit="corral-$id.scope"
# systemd-run with its errors off the agent's screen; fd 9 carries the real stderr. Job control (set -m)
# runs it in its own process group that owns the terminal, so the command is the pane's foreground
# process: tmux names the pane after it and Ctrl-C reaches it, not this shell. That also makes it a job
# Ctrl-Z can stop; it is resumed at once (fg), so Ctrl-Z does nothing, as for a command started directly.
# While it runs, this shell's own stderr is parked on fd 8 so job notices ("Stopped") stay off the screen.
# set +m hands the terminal back to the original process group. Without a tty both are silent no-ops.
sdrun() {
  { set -m; } 2>/dev/null
  exec 8>&2 2>/dev/null
  if [ "${CORRAL_CGROUP_DEBUG:-}" = 1 ]; then systemd-run "$@" 9>&8 2>&8 8>&-; else systemd-run "$@" 9>&8 8>&-; fi
  rc=$?
  while [ "$rc" -gt 128 ] && kill -0 %% 2>/dev/null; do fg >/dev/null; rc=$?; done
  exec 2>&8 8>&-
  { set +m; } 2>/dev/null
  return "$rc"
}
active() { systemctl --user is-active --quiet "$unit" 2>/dev/null; }
started() { [ ! -e "$marker" ]; }
nap() { sleep 0.1 2>/dev/null || { sleep 1; n=$((n + 9)); }; n=$((n + 1)); }   # counts tenths in n
# Sets cgpath when the unit is active and has a 'supervisor'. With --wait, waits up to about 3s for both:
# the setup window opens right after the agent's launch, before the creator has made them.
joinable() {
  n=0
  while :; do
    if active; then
      cgpath=$(systemctl --user show --property=ControlGroup --value "$unit" 2>/dev/null)
      [ -n "$cgpath" ] && [ -e "$root$cgpath/supervisor/cgroup.procs" ] && return 0
    fi
    [ $wait_join = 1 ] && [ $n -lt 30 ] || return 1
    nap
  done
}
# A unit that reads active but can't be joined may be on its way out (stopping, its supervisor gone): wait
# up to about 3s for it to end, so a new scope can take its name.
ended() {
  n=0
  while [ $n -lt 30 ]; do
    case $(systemctl --user is-active "$unit" 2>/dev/null) in
      active | activating | deactivating | reloading | refreshing) nap ;;
      *) return 0 ;;
    esac
  done
  return 1
}
run_join() {
  joinable || return 1
  sdrun --user --scope --quiet --collect -- sh -c "$join" corral-cgroup "$marker" "$root$cgpath" "$@"
}
# give_up "reason" "$@": a plain start, unless the command has started already.
give_up() { started && finish "$rc"; rm -f "$marker"; plain "$@"; }

if [ $join_only = 1 ]; then
  run_join "$@"; rc=$?
  started && finish "$rc"
  give_up "no $unit to join" "$@"
fi
if active; then
  run_join "$@"; rc=$?
  started && finish "$rc"
  ended || give_up "joining $unit failed" "$@"
  log "$unit ended; creating it again"
fi

sdrun --user --scope --quiet --collect -p Delegate=yes --unit="corral-$id" -- \
  sh -c "$create" corral-cgroup "$marker" "$root" "$@"
rc=$?
started && finish "$rc"
if active; then   # another launch created the unit in the meantime
  run_join "$@"; rc=$?
  started && finish "$rc"
fi
give_up "creating $unit failed" "$@"
