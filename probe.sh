#!/usr/bin/env bash
# Read-only server probe, piped over ssh by fetch.py. Writes and restarts nothing.
# Prints one tab-separated record per line:
#
#   SVC    unit  running|failed
#   PROJ   path  name  last_commit_epoch  compose_services  compose_running
#   PORT   port  cwd_of_listening_process
#   UNIT   unit  active  result  type  enabled  workdir  execstart
#   TIMER  timer  unit_it_triggers  active
#   PROC   pid  cwd  cmdline
#   SITE   server_names  ssl(0|1)  root  proxy_pass_targets
#   CRON   line
#
# PROJECT_DIRS (space-separated) says where to look for projects.

DIRS="${PROJECT_DIRS:-/home /srv /opt /root}"
COMPOSE_FILES="compose.yaml compose.yml docker-compose.yml docker-compose.yaml"

systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null \
  | awk '{print "SVC\t"$1"\trunning"}'
systemctl --failed --type=service --no-legend --plain 2>/dev/null \
  | awk '{print "SVC\t"$1"\tfailed"}'

# Projects: any folder with .git or a compose file, plus each app-like folder in /opt
# (those are often deployed by copying, without .git).
{
  # $DIRS is unquoted on purpose: it is a list.
  # shellcheck disable=SC2086
  find $DIRS -maxdepth 4 \
    \( -name .git -o -name compose.yaml -o -name compose.yml -o -name docker-compose.yml -o -name docker-compose.yaml \) \
    -not -path '*/node_modules/*' 2>/dev/null \
  | while read -r hit; do
      case "$hit" in
        */.git) echo "${hit%/.git}" ;;
        *)      dirname "$hit" ;;
      esac
    done

  find /opt -mindepth 1 -maxdepth 1 -type d -not -name '.*' 2>/dev/null | while read -r d; do
    for m in .git requirements.txt pyproject.toml package.json README.md app.py $COMPOSE_FILES; do
      [ -e "$d/$m" ] && { echo "$d"; break; }
    done
  done
} \
| sort -u \
| while read -r p; do
    last="$(git -C "$p" log -1 --format=%ct 2>/dev/null)"
    cs=0; cr=0
    for c in $COMPOSE_FILES; do
      if [ -f "$p/$c" ] && command -v docker >/dev/null 2>&1; then
        cs="$(docker compose -f "$p/$c" config --services 2>/dev/null | wc -l | tr -d ' ')"
        cr="$(docker compose -f "$p/$c" ps -q --status running 2>/dev/null | wc -l | tr -d ' ')"
        break
      fi
    done
    printf 'PROJ\t%s\t%s\t%s\t%s\t%s\n' "$p" "$(basename "$p")" "${last:-0}" "$cs" "$cr"
  done

ss -ltnpH 2>/dev/null \
| awk '{port=$4; sub(/.*:/,"",port); if (match($0,/pid=[0-9]+/)) print port"\t"substr($0,RSTART+4,RLENGTH-4)}' \
| while IFS=$'\t' read -r port pid; do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null)"
    [ -n "$cwd" ] && printf 'PORT\t%s\t%s\n' "$port" "$cwd"
  done

# Only units installed by hand; packaged ones live in /lib/systemd.
for f in /etc/systemd/system/*.service; do
  [ -f "$f" ] || continue
  u="$(basename "$f")"
  act=""; res=""; typ=""; ufs=""; wd=""; ex=""
  while IFS='=' read -r k v; do
    case "$k" in
      ActiveState)      act="$v" ;;
      Result)           res="$v" ;;
      Type)             typ="$v" ;;
      UnitFileState)    ufs="$v" ;;
      WorkingDirectory) wd="$v" ;;
      ExecStart)        ex="${v:0:300}" ;;
    esac
  done < <(systemctl show "$u" -p ActiveState,Result,Type,UnitFileState,WorkingDirectory,ExecStart 2>/dev/null)
  printf 'UNIT\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$u" "$act" "$res" "$typ" "$ufs" "$wd" "${ex//$'\t'/ }"
done

for f in /etc/systemd/system/*.timer; do
  [ -f "$f" ] || continue
  t="$(basename "$f")"
  printf 'TIMER\t%s\t%s\t%s\n' "$t" \
    "$(systemctl show -p Unit --value "$t" 2>/dev/null)" \
    "$(systemctl show -p ActiveState --value "$t" 2>/dev/null)"
done

for d in /proc/[0-9]*; do
  pid="${d#/proc/}"
  cwd="$(readlink "$d/cwd" 2>/dev/null)" || continue
  cmd="$(tr '\0\t' '  ' < "$d/cmdline" 2>/dev/null | head -c 300)"
  [ -z "$cmd" ] && continue
  for base in $DIRS; do
    case "$cwd/ $cmd" in
      *"$base"/*) printf 'PROC\t%s\t%s\t%s\n' "$pid" "$cwd" "$cmd"; break ;;
    esac
  done
done

# One SITE line per nginx server block; fetch.py merges the :80 and :443 blocks.
if command -v nginx >/dev/null 2>&1; then
  nginx -T 2>/dev/null | awk '
    { line = $0; sub(/#.*/, "", line) }
    !inserver && line ~ /^[ \t]*server[ \t]*\{/ { inserver = 1; base = depth; names = ""; root = ""; px = ""; ssl = 0 }
    inserver {
      if (line ~ /^[ \t]*server_name[ \t]/) { v = line; sub(/^[ \t]*server_name[ \t]+/, "", v); sub(/;.*/, "", v); names = names " " v }
      if (line ~ /^[ \t]*root[ \t]/)        { v = line; sub(/^[ \t]*root[ \t]+/, "", v); sub(/;.*/, "", v); root = v }
      if (line ~ /proxy_pass[ \t]/)         { v = line; sub(/.*proxy_pass[ \t]+/, "", v); sub(/;.*/, "", v); px = px " " v }
      if (line ~ /^[ \t]*listen[^;]*(443|ssl)/) ssl = 1
    }
    { o = gsub(/\{/, "{", line); c = gsub(/\}/, "}", line); depth += o - c }
    inserver && depth <= base { printf "SITE\t%s\t%d\t%s\t%s\n", names, ssl, root, px; inserver = 0 }
  '
fi

{ crontab -l 2>/dev/null; cat /var/spool/cron/crontabs/* /etc/crontab /etc/cron.d/* 2>/dev/null; } \
| grep -v '^[[:space:]]*#' | grep '/' \
| while read -r line; do
    printf 'CRON\t%s\n' "${line//$'\t'/ }"
  done
