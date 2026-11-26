#!/usr/bin/env python3
"""Fetch VPS status over SSH for the Übersicht widget. Read-only.

Runs probe.sh on the server (piped over stdin), turns the TSV output into JSON,
and caches the last good result so the widget keeps showing data if the VPS blips.

Running state is auto-detected per project by path: Compose services, custom
systemd units (WorkingDirectory / ExecStart), timers, live processes (cwd or
command line), listening ports, and cron entries.
"""
import json
import pathlib
import re
import socket
import ssl
import subprocess
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

HERE = pathlib.Path(__file__).resolve().parent
CONFIG = HERE / "config.json"
CACHE = HERE / "cache.json"
PROBE = HERE / "probe.sh"

STATUS_ORDER = {"stopped": 0, "partial": 1, "running": 2, "scheduled": 3, "idle": 4}
LIVE_STATES = {"active", "activating", "reloading"}


def load_config():
    """Returns a list of servers. Accepts {"servers": [...]} or the older single {"host": ...}.

    Top-level project_dirs / ignore_units are defaults that each server can override.
    """
    try:
        raw = json.loads(CONFIG.read_text())
    except Exception:
        raw = {}
    defaults = {
        "project_dirs": raw.get("project_dirs", "/home /srv /opt /root"),
        "ignore_units": raw.get("ignore_units", []),
    }
    servers = raw.get("servers") or [{"host": raw.get("host", "vps")}]
    out = []
    for srv in servers:
        srv = {**defaults, **srv}
        srv.setdefault("name", srv["host"].split("@")[-1])
        out.append(srv)
    return out


def run_probe(cfg):
    remote_cmd = f"PROJECT_DIRS='{cfg['project_dirs']}' bash -s"
    r = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", cfg["host"], remote_cmd],
        input=PROBE.read_bytes(),
        capture_output=True,
        timeout=30,
    )
    if r.returncode != 0 and not r.stdout:
        raise RuntimeError(r.stderr.decode(errors="replace").strip() or f"ssh exit {r.returncode}")
    return r.stdout.decode(errors="replace")


def parse(text):
    out = {"services": [], "projects": [], "ports": [], "units": [], "timers": [], "procs": [], "cron": [], "sites": []}
    for line in text.splitlines():
        f = line.split("\t")
        kind = f[0]
        if kind == "SVC" and len(f) >= 3:
            out["services"].append({"name": f[1], "state": f[2]})
        elif kind == "PROJ" and len(f) >= 10:
            out["projects"].append({
                "path": f[1], "name": f[2], "branch": f[3],
                "lastCommit": int(f[4] or 0), "dirty": int(f[5] or 0),
                "done": int(f[6] or 0), "todo": int(f[7] or 0),
                "composeServices": int(f[8] or 0), "composeRunning": int(f[9] or 0),
                "version": f[10] if len(f) >= 11 else "",
            })
        elif kind == "PORT" and len(f) >= 3 and f[1].isdigit():
            out["ports"].append((int(f[1]), f[2]))
        elif kind == "UNIT" and len(f) >= 9:
            out["units"].append({
                "name": f[1], "active": f[2], "sub": f[3], "result": f[4],
                "type": f[5], "enabled": f[6], "workdir": f[7].lstrip("-!+@:~"), "exec": f[8],
            })
        elif kind == "TIMER" and len(f) >= 4:
            out["timers"].append({"name": f[1], "unit": f[2], "active": f[3]})
        elif kind == "PROC" and len(f) >= 4:
            out["procs"].append({"pid": f[1], "cwd": f[2], "cmd": f[3]})
        elif kind == "CRON" and len(f) >= 2:
            out["cron"].append(f[1])
        elif kind == "SITE" and len(f) >= 5:
            out["sites"].append({"names": f[1].split(), "ssl": f[2] == "1",
                                 "root": f[3].strip(), "proxies": f[4].split()})
    return out


# ---------- sites: merge nginx blocks per domain, then check from outside ----------

def merge_sites(blocks):
    """nginx usually has an :80 redirect block and a :443 block per domain; fold them together."""
    sites = {}
    for b in blocks:
        for name in b["names"]:
            if name == "_" or "*" in name or name.startswith("~"):
                continue
            s = sites.setdefault(name, {"domain": name, "ssl": False, "root": "", "proxies": set()})
            s["ssl"] |= b["ssl"]
            s["root"] = s["root"] or b["root"]
            s["proxies"].update(b["proxies"])
    # www.x next to x is the same site: keep the bare domain only
    for name in list(sites):
        if name.startswith("www.") and name[4:] in sites:
            del sites[name]
    return list(sites.values())


def cert_days_left(domain, timeout=6):
    try:
        ctx = ssl.create_default_context()
        with socket.create_connection((domain, 443), timeout=timeout) as sock:
            with ctx.wrap_socket(sock, server_hostname=domain) as tls:
                not_after = tls.getpeercert()["notAfter"]
        return int((ssl.cert_time_to_seconds(not_after) - time.time()) // 86400)
    except Exception:
        return None


def check_site(site, timeout=8):
    url = f"{'https' if site['ssl'] else 'http'}://{site['domain']}/"
    req = urllib.request.Request(url, headers={"User-Agent": "vps-status-widget"})
    t0 = time.time()
    code, error = None, None
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            code = r.status
    except urllib.error.HTTPError as e:
        code = e.code  # server answered, just not with 2xx
    except Exception as e:
        error = (getattr(e, "reason", None) or e).__str__()[:80]
    ms = int((time.time() - t0) * 1000)
    days = cert_days_left(site["domain"]) if site["ssl"] else None

    if code is None or code >= 500:
        state = "down"
    elif code >= 400 or (days is not None and days < 7):
        state = "warn"
    else:
        state = "up"
    return {"url": url, "code": code, "ms": ms, "error": error, "certDays": days, "state": state}


def check_sites(sites):
    if not sites:
        return []
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(check_site, sites))
    for s, r in zip(sites, results):
        s.update(r)
    return sites


def under(path, root):
    return path == root or path.startswith(root + "/")


def mentions(text, root):
    return (root + "/") in text or text.rstrip().endswith(root) or (root + " ") in text


def owner(path_or_text, projects, test):
    """Most specific project (longest path) that matches, so /opt/a/b beats /opt/a."""
    hits = [p for p in projects if test(path_or_text, p["path"])]
    return max(hits, key=lambda p: len(p["path"])) if hits else None


def build(d, ignore_units=()):
    projects = d["projects"]
    services = [s for s in d["services"] if s["name"] not in ignore_units]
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
        p = owner(u["workdir"], projects, under) if u["workdir"] else None
        p = p or owner(u["exec"], projects, mentions)
        if p:
            t = timer_for.get(u["name"])
            p["units"].append({**u, "timer": t["name"] if t else None,
                               "timerActive": bool(t and t["active"] == "active")})

    for pr in d["procs"]:
        p = owner(pr["cwd"], projects, under) or owner(pr["cmd"], projects, mentions)
        if p:
            p["procs"] += 1

    for line in d["cron"]:
        p = owner(line, projects, mentions)
        if p:
            p["cron"] += 1

    for p in projects:
        units = p["units"]
        failed = [u for u in units if u["active"] == "failed" or u["result"] not in ("", "success")]
        # long-running units that are enabled but not up (timer-driven oneshots are expected to be idle)
        missing = [u for u in units if not u["timer"] and u["enabled"] == "enabled"
                   and u["type"] != "oneshot" and u["active"] not in LIVE_STATES]
        live = any(u["active"] in LIVE_STATES for u in units) or p["procs"] or p["ports"]
        scheduled = any(u["timerActive"] for u in units) or p["cron"]

        if p["composeServices"]:
            if p["composeRunning"] >= p["composeServices"]:
                status = "running"
            elif p["composeRunning"] > 0:
                status = "partial"
            else:
                status = "stopped"
        elif failed or missing:
            status = "partial" if live else "stopped"
        elif live:
            status = "running"
        elif scheduled:
            status = "scheduled"
        else:
            status = "idle"
        p["status"] = status

        detected = [u["name"].removesuffix(".service") + (" ⏱" if u["timer"] else "") for u in units]
        if p["procs"]:
            detected.append(f"{p['procs']} proc")
        if p["cron"]:
            detected.append("cron")
        p["detected"] = detected
        p["problems"] = list(dict.fromkeys(u["name"] for u in failed + missing))
        p["ports"] = sorted(p["ports"])
        del p["units"]

        total = p["done"] + p["todo"]
        p["progress"] = round(100 * p["done"] / total) if total else None

    projects.sort(key=lambda p: (STATUS_ORDER[p["status"]], p["name"].lower()))

    # sites: link each domain to the projects behind it (proxied port or web root)
    sites = check_sites(merge_sites(d["sites"]))
    for s in sites:
        ports = {int(m) for px in s.pop("proxies") for m in re.findall(r":(\d+)", px)}
        linked = [p["name"] for p in projects if ports & set(p["ports"])]
        root_owner = owner(s.pop("root"), projects, under) if s.get("root") else None
        if root_owner and root_owner["name"] not in linked:
            linked.append(root_owner["name"])
        s["projects"] = linked
    sites.sort(key=lambda s: ({"down": 0, "warn": 1, "up": 2}[s["state"]], s["domain"]))

    down = [p["name"] for p in projects if p["status"] in ("stopped", "partial")]
    down += [s["domain"] for s in sites if s["state"] == "down"]
    failed = [s["name"] for s in services if s["state"] == "failed"]
    return {
        "allGood": not down and not failed,
        "down": down,
        "failed": failed,
        "sites": sites,
        "runningServices": sum(1 for s in services if s["state"] == "running"),
        "projects": projects,
        "checkedAt": int(time.time()),
    }


def load_cache():
    try:
        cache = json.loads(CACHE.read_text())
        return cache if isinstance(cache.get("servers"), dict) else {"servers": {}}
    except Exception:
        return {"servers": {}}


def check_server(srv, cache):
    """Probe one server; on failure fall back to its last good result."""
    base = {"name": srv["name"], "host": srv["host"]}
    try:
        data = build(parse(run_probe(srv)), ignore_units=srv["ignore_units"])
        data.update(base, ok=True, stale=False)
    except Exception as e:  # unreachable, timeout, bad config, ...
        prev = cache["servers"].get(srv["name"])
        if prev:
            data = {**prev, **base, "stale": True, "error": str(e)}
        else:
            data = {**base, "ok": False, "error": str(e), "allGood": False,
                    "down": [], "failed": [], "sites": [], "projects": []}
    return data


def main():
    servers = load_config()
    cache = load_cache()
    with ThreadPoolExecutor(max_workers=max(1, len(servers))) as pool:
        results = list(pool.map(lambda srv: check_server(srv, cache), servers))

    good = {r["name"]: r for r in results if r.get("ok") and not r.get("stale")}
    names = {srv["name"] for srv in servers}
    # keep only servers still in config.json, so renamed or removed ones don't linger
    cache["servers"] = {k: v for k, v in {**cache["servers"], **good}.items() if k in names}
    CACHE.write_text(json.dumps(cache))

    print(json.dumps({
        "ok": True,
        "allGood": all(r.get("ok") and r.get("allGood") and not r.get("stale") for r in results),
        "servers": results,
        "checkedAt": int(time.time()),
    }))


if __name__ == "__main__":
    main()
