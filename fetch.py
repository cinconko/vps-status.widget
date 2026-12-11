#!/usr/bin/env python3
"""Collect server and site status for the Übersicht widget. Read-only.

For each server in config.json, pipes probe.sh over SSH and turns its records
into JSON. Sites without SSH access are checked over HTTPS from this Mac.
Prints one JSON document for index.jsx; its shape is described in CLAUDE.md
and enforced by tests/test_contract.py.
"""
import json
import pathlib
import re
import shlex
import socket
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = pathlib.Path(__file__).resolve().parent
CONFIG = HERE / "config.json"
CACHE = HERE / "cache.json"
PROBE = HERE / "probe.sh"

DEFAULT_PROJECT_DIRS = "/home /srv /opt /root"
SSH_TIMEOUT = 30
SITE_TIMEOUT = 8
CERT_WARN_DAYS = 7
STATUS_ORDER = {"stopped": 0, "partial": 1, "running": 2, "scheduled": 3, "idle": 4}
BROKEN_PROJECT = {"stopped", "partial"}
LIVE_UNIT_STATES = {"active", "activating", "reloading"}
# deploy scripts leave copies like app.prev-20261205-1030 next to the live folder
BACKUP_FOLDER = re.compile(r"\.(prev|bak|old|orig)\b|backup", re.IGNORECASE)


class ConfigError(Exception):
    pass


# ── config ───────────────────────────────────────────────────────────

def load_config(path=CONFIG):
    """Returns [{"name", "servers": [...], "sites": [...]}] or raises ConfigError."""
    try:
        raw = json.loads(path.read_text())
    except FileNotFoundError:
        raise ConfigError("config.json is missing; copy config.example.json") from None
    except json.JSONDecodeError as e:
        raise ConfigError(f"config.json: {e}") from None
    if not isinstance(raw.get("groups"), list):
        raise ConfigError('config.json needs a "groups" list')

    defaults = {
        "project_dirs": raw.get("project_dirs", DEFAULT_PROJECT_DIRS),
        "ignore_units": raw.get("ignore_units", []),
    }
    groups = []
    for g in raw["groups"]:
        inherited = {**defaults, **{k: g[k] for k in defaults if k in g}}
        servers = []
        for srv in g.get("servers", []):
            if "host" not in srv:
                raise ConfigError(f"server without a host in group {g.get('name')!r}")
            if srv.get("enabled", True) is False:
                continue
            srv = {**inherited, **srv}
            srv.setdefault("name", srv["host"].split("@")[-1])
            srv["key"] = f"{g.get('name', '')}/{srv['name']}"
            servers.append(srv)
        sites = [url_site(entry) for entry in g.get("sites", [])]
        groups.append({"name": g.get("name", ""), "servers": servers, "sites": sites})
    return groups


def url_site(entry):
    """A site from config: "example.com", "https://example.com/health" or {"name", "url"}."""
    url, label = (entry["url"], entry.get("name")) if isinstance(entry, dict) else (entry, None)
    if "://" not in url:
        url = f"https://{url}/"
    host = urllib.parse.urlsplit(url).hostname or url
    return {"domain": label or host, "host": host, "url": url, "ssl": url.startswith("https"), "projects": []}


# ── server probe ─────────────────────────────────────────────────────

def run_probe(srv):
    remote = f"PROJECT_DIRS={shlex.quote(srv['project_dirs'])} bash -s"
    r = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", srv["host"], remote],
        input=PROBE.read_bytes(), capture_output=True, timeout=SSH_TIMEOUT,
    )
    # ssh itself exits 255; any other code is the probe's last command (often a grep with no match).
    if r.returncode == 255:
        raise ConnectionError(r.stderr.decode(errors="replace").strip() or "ssh failed")
    return r.stdout.decode(errors="replace")


def parse(text):
    d = {k: [] for k in ("services", "projects", "ports", "units", "timers", "procs", "cron", "sites")}
    for line in text.splitlines():
        f = line.split("\t")
        kind, n = f[0], len(f)
        if kind == "SVC" and n >= 3:
            d["services"].append({"name": f[1], "state": f[2]})
        elif kind == "PROJ" and n >= 6 and not BACKUP_FOLDER.search(f[2]):
            d["projects"].append({"path": f[1], "name": f[2], "lastCommit": int(f[3] or 0),
                                  "composeServices": int(f[4] or 0), "composeRunning": int(f[5] or 0)})
        elif kind == "PORT" and n >= 3 and f[1].isdigit():
            d["ports"].append((int(f[1]), f[2]))
        elif kind == "UNIT" and n >= 8:
            d["units"].append({"name": f[1], "active": f[2], "result": f[3], "type": f[4],
                               "enabled": f[5], "workdir": f[6].lstrip("-!+@:~"), "exec": f[7]})
        elif kind == "TIMER" and n >= 4:
            d["timers"].append({"name": f[1], "unit": f[2], "active": f[3]})
        elif kind == "PROC" and n >= 4:
            d["procs"].append({"cwd": f[2], "cmd": f[3]})
        elif kind == "CRON" and n >= 2:
            d["cron"].append(f[1])
        elif kind == "SITE" and n >= 5:
            d["sites"].append({"names": f[1].split(), "ssl": f[2] == "1",
                               "root": f[3].strip(), "proxies": f[4].split()})
    return d


def merge_sites(blocks):
    """Folds nginx's :80 and :443 blocks (and www.) into one site per domain."""
    sites = {}
    for b in blocks:
        for name in b["names"]:
            if name in ("_", "localhost") or "*" in name or name.startswith("~"):
                continue
            # a block named by IP is a catch-all, and HTTPS on a bare IP always fails the cert check
            if re.fullmatch(r"[0-9.]+|\[?[0-9a-fA-F:]+\]?", name):
                continue
            s = sites.setdefault(name, {"domain": name, "host": name, "ssl": False, "root": "", "proxies": set()})
            s["ssl"] |= b["ssl"]
            s["root"] = s["root"] or b["root"]
            s["proxies"].update(b["proxies"])
    for name in list(sites):
        if name.startswith("www.") and name[4:] in sites:
            del sites[name]
    for s in sites.values():
        s["url"] = f"{'https' if s['ssl'] else 'http'}://{s['domain']}/"
    return list(sites.values())


# ── matching records to projects ─────────────────────────────────────

def under(path, root):
    return path == root or path.startswith(root + "/")


def mentions(text, root):
    return (root + "/") in text or (root + " ") in text or text.rstrip().endswith(root)


def owner(text, projects, test):
    """The most specific matching project, so /opt/a/b wins over /opt/a."""
    hits = [p for p in projects if test(text, p["path"])]
    return max(hits, key=lambda p: len(p["path"])) if hits else None


def project_status(p):
    units = p["units"]
    failed = [u for u in units if u["active"] == "failed" or u["result"] not in ("", "success")]
    # timer-driven and oneshot units are idle between runs; that's not "down"
    missing = [u for u in units if not u["timer"] and u["enabled"] == "enabled"
               and u["type"] != "oneshot" and u["active"] not in LIVE_UNIT_STATES]
    live = any(u["active"] in LIVE_UNIT_STATES for u in units) or p["procs"] or p["ports"]
    scheduled = any(u["timerActive"] for u in units) or p["cron"]
    problems = list(dict.fromkeys(u["name"] for u in failed + missing))

    if p["composeServices"]:
        up = p["composeRunning"]
        status = "running" if up >= p["composeServices"] else "partial" if up else "stopped"
    elif problems:
        status = "partial" if live else "stopped"
    elif live:
        status = "running"
    elif scheduled:
        status = "scheduled"
    else:
        status = "idle"
    return status, problems


def build(d, ignore_units):
    """Server-side part of a server's view: projects, nginx sites, failed units."""
    projects = d["projects"]
    timer_for = {t["unit"]: t for t in d["timers"]}
    for p in projects:
        p.update(ports=set(), units=[], procs=0, cron=0)

    for port, cwd in d["ports"]:
        p = owner(cwd, projects, under)
        if p:
            p["ports"].add(port)
    for u in d["units"]:
        if u["name"] in ignore_units:
            continue
        p = (owner(u["workdir"], projects, under) if u["workdir"] else None) or owner(u["exec"], projects, mentions)
        if p:
            t = timer_for.get(u["name"])
            p["units"].append({**u, "timer": t["name"] if t else None, "timerActive": bool(t and t["active"] == "active")})
    for proc in d["procs"]:
        p = owner(proc["cwd"], projects, under) or owner(proc["cmd"], projects, mentions)
        if p:
            p["procs"] += 1
    for line in d["cron"]:
        p = owner(line, projects, mentions)
        if p:
            p["cron"] += 1

    project_views = []
    for p in sorted(projects, key=lambda p: p["name"].lower()):
        status, problems = project_status(p)
        detected = [u["name"].removesuffix(".service") + (" ⏱" if u["timer"] else "") for u in p["units"]]
        detected += [f"{p['procs']} proc"] if p["procs"] else []
        detected += ["cron"] if p["cron"] else []
        project_views.append({"path": p["path"], "name": p["name"], "lastCommit": p["lastCommit"],
                              "status": status, "problems": problems, "detected": detected,
                              "ports": sorted(p["ports"])})
    project_views.sort(key=lambda p: STATUS_ORDER[p["status"]])

    sites = []
    for s in merge_sites(d["sites"]):
        ports = {int(m) for px in s["proxies"] for m in re.findall(r":(\d+)", px)}
        linked = [p["name"] for p in project_views if ports & set(p["ports"])]
        root_owner = owner(s["root"], projects, under) if s["root"] else None
        if root_owner and root_owner["name"] not in linked:
            linked.append(root_owner["name"])
        sites.append({**s, "projects": linked})

    services = [s for s in d["services"] if s["name"] not in ignore_units]
    return {
        "failed": [s["name"] for s in services if s["state"] == "failed"],
        "runningServices": sum(1 for s in services if s["state"] == "running"),
        "projects": project_views,
        "sites": sites,
    }


# ── sites, checked from this Mac ─────────────────────────────────────

def cert_days_left(host):
    try:
        with socket.create_connection((host, 443), timeout=SITE_TIMEOUT) as sock, \
             ssl.create_default_context().wrap_socket(sock, server_hostname=host) as tls:
            not_after = tls.getpeercert()["notAfter"]
        return int((ssl.cert_time_to_seconds(not_after) - time.time()) // 86400)
    except (OSError, ssl.SSLError, KeyError):
        return None


def check_site(site):
    req = urllib.request.Request(site["url"], headers={"User-Agent": "vps-status-widget"})
    start = time.time()
    code, error = None, None
    try:
        with urllib.request.urlopen(req, timeout=SITE_TIMEOUT) as r:
            code = r.status
    except urllib.error.HTTPError as e:
        code = e.code
    except (urllib.error.URLError, OSError) as e:
        error = str(getattr(e, "reason", e))[:80]
    ms = int((time.time() - start) * 1000)
    days = cert_days_left(site["host"]) if site["ssl"] else None

    if code is None or code >= 500:
        state = "down"
    elif code >= 400 or (days is not None and days < CERT_WARN_DAYS):
        state = "warn"
    else:
        state = "up"
    return {"code": code, "ms": ms, "error": error, "certDays": days, "state": state}


def site_view(s):
    return {k: s[k] for k in ("domain", "url", "code", "ms", "error", "certDays", "state", "projects")}


# ── putting it together ──────────────────────────────────────────────

def check_server(srv, cache):
    """A server's view. If ssh fails, its last good view marked stale, or an unreachable stub."""
    try:
        data = build(parse(run_probe(srv)), srv["ignore_units"])
    except (ConnectionError, subprocess.TimeoutExpired) as e:
        prev = cache.get(srv["key"])
        if prev:
            return {**prev, "stale": True, "error": str(e)}
        return {"key": srv["key"], "name": srv["name"], "ok": False, "stale": False, "error": str(e),
                "failed": [], "runningServices": 0, "projects": [], "sites": []}
    for s in data["sites"]:
        s.update(check_site(s))
    return {"key": srv["key"], "name": srv["name"], "ok": True, "stale": False, "error": None,
            **data, "sites": [site_view(s) for s in data["sites"]]}


def server_healthy(view):
    return (view["ok"] and not view["stale"] and not view["failed"]
            and all(p["status"] not in BROKEN_PROJECT for p in view["projects"])
            and all(s["state"] != "down" for s in view["sites"]))


def collect(groups, cache):
    """Checks every server and config site in parallel; returns the widget's document."""
    servers = [srv for g in groups for srv in g["servers"]]
    config_sites = [s for g in groups for s in g["sites"]]
    with ThreadPoolExecutor(max_workers=max(1, len(servers) + len(config_sites))) as pool:
        server_futs = {srv["key"]: pool.submit(check_server, srv, cache) for srv in servers}
        site_futs = [(s, pool.submit(check_site, s)) for s in config_sites]
        views = {key: fut.result() for key, fut in server_futs.items()}
        for s, fut in site_futs:
            s.update(fut.result())

    # a config site that a server's nginx already serves is shown under that server only
    on_servers = {s["domain"] for v in views.values() for s in v["sites"]}
    out = []
    for g in groups:
        g_servers = [views[srv["key"]] for srv in g["servers"]]
        g_sites = [site_view(s) for s in g["sites"] if s["host"] not in on_servers]
        out.append({
            "name": g["name"],
            "servers": g_servers,
            "sites": g_sites,
            "allGood": all(map(server_healthy, g_servers)) and all(s["state"] != "down" for s in g_sites),
        })

    fresh = {k: v for k, v in views.items() if v["ok"] and not v["stale"]}
    CACHE.write_text(json.dumps({k: v for k, v in {**cache, **fresh}.items() if k in views}))
    return {"allGood": all(g["allGood"] for g in out), "groups": out}


def load_cache():
    try:
        return json.loads(CACHE.read_text())
    except (OSError, ValueError):
        return {}


def main():
    try:
        groups = load_config()
    except ConfigError as e:
        print(json.dumps({"error": str(e)}))
        return
    print(json.dumps(collect(groups, load_cache())))


if __name__ == "__main__":
    main()
