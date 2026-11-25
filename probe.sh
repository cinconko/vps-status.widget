#!/usr/bin/env bash
# Read-only VPS probe for the Übersicht widget. Runs on the server via ssh (stdin).
# Writes nothing, restarts nothing. Emits tab-separated lines:
#   SVC   <unit>  <running|failed>
#   PROJ  <path> <name> <branch> <last_commit_epoch> <dirty_files> <done> <todo> <compose_services> <compose_running> <version>
#   PORT  <port>  <cwd of listening process>

DIRS="${PROJECT_DIRS:-/home /srv /opt /root}"

# --- systemd services ---------------------------------------------------
systemctl list-units --type=service --state=running --no-legend --plain 2>/dev/null \
  | awk '{print "SVC\t"$1"\trunning"}'
systemctl --failed --type=service --no-legend --plain 2>/dev/null \
  | awk '{print "SVC\t"$1"\tfailed"}'

# --- project discovery: any dir with a .git or a compose file ----------
{
  find $DIRS -maxdepth 4 \
    \( -name .git -o -name compose.yaml -o -name compose.yml -o -name docker-compose.yml -o -name docker-compose.yaml \) \
    -not -path '*/node_modules/*' 2>/dev/null \
  | while read -r hit; do
      case "$hit" in
        */.git) echo "${hit%/.git}" ;;
        *)      dirname "$hit" ;;
      esac
    done

  # /opt: each top-level folder is a project if it has any marker file (git not required)
  find /opt -mindepth 1 -maxdepth 1 -type d -not -name '.*' 2>/dev/null | while read -r d; do
    for m in .git requirements.txt pyproject.toml package.json README.md app.py compose.yaml compose.yml docker-compose.yml docker-compose.yaml; do
      [ -e "$d/$m" ] && { echo "$d"; break; }
    done
  done
} \
| sort -u \
| while read -r p; do
    name="$(basename "$p")"
    branch="$(git -C "$p" rev-parse --abbrev-ref HEAD 2>/dev/null)"
    last="$(git -C "$p" log -1 --format=%ct 2>/dev/null)"
    dirty="$(git -C "$p" status --porcelain 2>/dev/null | wc -l | tr -d ' ')"

    # progress = checkboxes in the usual planning files
    boxes="$(cat "$p"/TODO.md "$p"/PLAN.md "$p"/ROADMAP.md 2>/dev/null)"
    done_n="$(printf '%s\n' "$boxes" | grep -ciE '^[[:space:]]*[-*] \[[xX]\]')"
    todo_n="$(printf '%s\n' "$boxes" | grep -cE '^[[:space:]]*[-*] \[ \]')"

    # compose: how many services are defined vs running
    cf=""
    for c in compose.yaml compose.yml docker-compose.yml docker-compose.yaml; do
      [ -f "$p/$c" ] && cf="$p/$c" && break
    done
    cs=0; cr=0
    if [ -n "$cf" ] && command -v docker >/dev/null 2>&1; then
      cs="$(docker compose -f "$cf" config --services 2>/dev/null | wc -l | tr -d ' ')"
      cr="$(docker compose -f "$cf" ps -q --status running 2>/dev/null | wc -l | tr -d ' ')"
    fi

    version="$(head -c 40 "$p/VERSION" 2>/dev/null | tr -d '\r\n')"

    printf 'PROJ\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
      "$p" "$name" "${branch:-?}" "${last:-0}" "${dirty:-0}" "${done_n:-0}" "${todo_n:-0}" "${cs:-0}" "${cr:-0}" "${version:-}"
  done

# --- listening ports and the working directory of each owner -----------
ss -ltnpH 2>/dev/null \
| awk '{port=$4; sub(/.*:/,"",port); if (match($0,/pid=[0-9]+/)) print port"\t"substr($0,RSTART+4,RLENGTH-4)}' \
| while IFS=$'\t' read -r port pid; do
    cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null)"
    [ -n "$cwd" ] && printf 'PORT\t%s\t%s\n' "$port" "$cwd"
  done

# --- auto-detect: custom systemd units (the ones installed by hand) ------
#   UNIT  <unit> <active> <sub> <result> <type> <enabled> <workdir> <execstart>
for f in /etc/systemd/system/*.service; do
  [ -f "$f" ] || continue
  u="$(basename "$f")"
  act=""; sub=""; res=""; typ=""; ufs=""; wd=""; ex=""
  while IFS='=' read -r k v; do
    case "$k" in
      ActiveState) act="$v" ;;
      SubState) sub="$v" ;;
      Result) res="$v" ;;
      Type) typ="$v" ;;
      UnitFileState) ufs="$v" ;;
      WorkingDirectory) wd="$v" ;;
      ExecStart) ex="${v:0:300}" ;;
    esac
  done < <(systemctl show "$u" -p ActiveState,SubState,Result,Type,UnitFileState,WorkingDirectory,ExecStart 2>/dev/null)
  printf 'UNIT\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$u" "$act" "$sub" "$res" "$typ" "$ufs" "$wd" "$(printf '%s' "$ex" | tr '\t' ' ')"
done

#   TIMER <timer> <unit it triggers> <active>
for f in /etc/systemd/system/*.timer; do
  [ -f "$f" ] || continue
  t="$(basename "$f")"
  printf 'TIMER\t%s\t%s\t%s\n' "$t" \
    "$(systemctl show -p Unit --value "$t" 2>/dev/null)" \
    "$(systemctl show -p ActiveState --value "$t" 2>/dev/null)"
done

# --- auto-detect: processes whose cwd or command line sits under DIRS ----
#   PROC  <pid> <cwd> <cmdline>
for d in /proc/[0-9]*; do
  pid="${d#/proc/}"
  [ "$pid" = "$$" ] && continue
  cwd="$(readlink "$d/cwd" 2>/dev/null)" || continue
  cmd="$(tr '\0\t' '  ' < "$d/cmdline" 2>/dev/null | head -c 300)"
  [ -z "$cmd" ] && continue
  for base in $DIRS; do
    case "$cwd/ $cmd" in
      *"$base"/*) printf 'PROC\t%s\t%s\t%s\n' "$pid" "$cwd" "$cmd"; break ;;
    esac
  done
done

# --- auto-detect: nginx sites (one line per server block) ----------------
#   SITE  <server_names> <ssl 0|1> <root> <proxy_pass targets>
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

# --- auto-detect: cron entries that reference a path ---------------------
#   CRON  <line>
{ crontab -l 2>/dev/null; cat /var/spool/cron/crontabs/* /etc/crontab /etc/cron.d/* 2>/dev/null; } \
| grep -v '^[[:space:]]*#' | grep '/' \
| while read -r line; do
    printf 'CRON\t%s\n' "$(printf '%s' "$line" | tr '\t' ' ' | head -c 300)"
  done
