#!/bin/sh
# Starts a command inside the session's delegated cgroup scope, corral-<id>.scope.
#   corral-cgroup.sh [--join-only] <corral-id> -- <command...>
# Create: a new scope with a 'supervisor' leaf and +memory for children; join: an existing scope's
# 'supervisor' (through a throwaway scope, since moving out of the tmux server's cgroup is refused).
# Any failure runs the command as is. The command runs exactly once; its exit status is ours.
join_only=0
if [ "$1" = "--join-only" ]; then join_only=1; shift; fi
id=${1:-}
[ $# -gt 0 ] && shift
[ "$1" = "--" ] && shift
root=${CORRAL_CGROUP_ROOT:-/sys/fs/cgroup}   # test seam; passed to the inner scripts
log() { [ "${CORRAL_CGROUP_DEBUG:-}" = 1 ] && echo "corral-cgroup: $*" >&2; return 0; }
plain() { log "$1"; shift; unset CORRAL_CGROUP_PARENT; exec "$@"; exit 127; }   # plain "reason" "$@"

case $id in
  '' | *[!A-Za-z0-9._-]*) plain "unsafe id '$id'" "$@" ;;
esac
[ $# -gt 0 ] || plain "no command"
command -v systemd-run >/dev/null 2>&1 || plain "no systemd-run" "$@"
marker=$(mktemp 2>/dev/null) || plain "mktemp failed" "$@"

# Inner scripts. Positional args: marker, then (create) the cgroup root or (join) the parent, then the
# command. Removing the marker tells the outer shell the command was started. systemd-run's own stderr is
# silenced (see sdrun); the inner script first restores the real stderr from fd 9. If that fails, the
# marker stays and the outer shell falls back.
prelude='exec 2>&9 9>&-
rm -f "$1"'
record='record() {
  [ -n "${TMUX_PANE:-}" ] && tmux set-option -t "$TMUX_PANE" @corral_cgroup_parent "$cg" >/dev/null 2>&1
  return 0
}'
create="$prelude
$record"'
cg=$2$(cut -d: -f3 /proc/self/cgroup)
shift 2
if { grep -qw memory "$cg/cgroup.controllers" && mkdir -p "$cg/supervisor" &&
     echo $$ > "$cg/supervisor/cgroup.procs" && echo +memory > "$cg/cgroup.subtree_control"; } 2>/dev/null; then
  export CORRAL_CGROUP_PARENT="$cg"; record
else
  unset CORRAL_CGROUP_PARENT
fi
exec "$@"'
join="$prelude
$record"'
cg=$2
shift 2
if { echo $$ > "$cg/supervisor/cgroup.procs"; } 2>/dev/null; then
  export CORRAL_CGROUP_PARENT="$cg"; record
else
  unset CORRAL_CGROUP_PARENT
fi
exec "$@"'

unit="corral-$id.scope"
# systemd-run with its errors off the agent's screen; fd 9 carries the real stderr. Job control (set -m)
# runs it in its own process group that owns the terminal, so the command is the pane's foreground
# process: tmux names the pane after it and Ctrl-C reaches it, not this shell. set +m hands the terminal
# back to the original process group. Without a tty both are silent no-ops.
sdrun() {
  { set -m; } 2>/dev/null
  if [ "${CORRAL_CGROUP_DEBUG:-}" = 1 ]; then systemd-run "$@" 9>&2; else systemd-run "$@" 9>&2 2>/dev/null; fi
  set -- $?
  { set +m; } 2>/dev/null
  return "$1"
}
active() { systemctl --user is-active --quiet "$unit" 2>/dev/null; }
started() { [ ! -e "$marker" ]; }
# A join can arrive before the creator has made the unit or 'supervisor' (the setup window opens right after
# the agent's launch): wait up to about 3s for both. Sets cgpath.
joinable() {
  n=0
  while [ $n -lt 30 ]; do
    if active; then
      cgpath=$(systemctl --user show -P ControlGroup "$unit" 2>/dev/null)
      [ -n "$cgpath" ] && [ -e "$root$cgpath/supervisor/cgroup.procs" ] && return 0
    fi
    sleep 0.1 2>/dev/null || { sleep 1; n=$((n + 9)); }
    n=$((n + 1))
  done
  return 1
}
run_join() {
  joinable || return 1
  sdrun --user --scope --quiet --collect -- sh -c "$join" corral-cgroup "$marker" "$root$cgpath" "$@"
}
give_up() { rm -f "$marker"; plain "$@"; }   # give_up "reason" "$@"

if [ $join_only = 1 ]; then
  run_join "$@"; rc=$?
  started && exit $rc
  give_up "no $unit to join" "$@"
fi
if active; then
  run_join "$@"; rc=$?
  started && exit $rc
  give_up "joining $unit failed" "$@"
fi

sdrun --user --scope --quiet --collect -p Delegate=yes --unit="corral-$id" -- \
  sh -c "$create" corral-cgroup "$marker" "$root" "$@"
rc=$?
started && exit $rc
if active; then   # another launch created the unit in the meantime
  run_join "$@"; rc=$?
  started && exit $rc
fi
give_up "creating $unit failed" "$@"
