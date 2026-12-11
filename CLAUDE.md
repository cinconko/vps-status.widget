# Rules for changing this widget

These apply to every change, by a person or an agent. `./check.sh` enforces the ones it can, and the pre-commit hook and CI run it. Run it before you say a change is done, and fix what it reports instead of loosening the check.

## Keep it small

- **Nothing unused.** No field the widget doesn't show, no helper nobody calls, no config option nobody sets, no "might be useful later". If a feature stops being shown, delete it all the way back to `probe.sh`.
- **No compatibility shims.** There is one config format and one output shape. Change both sides in the same commit instead of keeping the old shape alive.
- **No defensive checks for things the code guarantees.** `fetch.py` always sends every field (see below), so the widget writes `srv.projects.map(...)`, not `(srv.projects || []).map(...)`.
- **Catch only the errors you expect.** SSH and network failures are expected and become "nedostupný" or "stará data". A bug in parsing must crash loudly (the widget shows the traceback), never pass as an outage.
- **Comments say why, not what.** No comments that restate the code, no change logs in comments.

## Keep it honest

- **Verify, don't assume.** Run `./check.sh`, then run `fetch.py` against the real servers, and look at the rendered widget before calling a UI change done.
- **README matches the widget.** Change the README in the same commit as the behaviour. The tests check that every status label is explained there.
- **Widget text is Czech; code, comments, README and commits are English.**

## Keep it private

- `config.json` and `cache.json` hold real hosts and never get committed (`.gitignore`).
- Tracked files use placeholders: `example.test`, `user@your-server`, and documentation IPs such as `192.0.2.x`. The tests fail on any real public IP.
- `probe.sh` must stay read-only on the servers: no writes, no restarts, no installs.

## Data contract

`probe.sh` prints tab-separated records (listed at its top) → `fetch.py` parses them and prints one JSON document → `index.jsx` renders it. Every field below is always present. The tests compare this list with what `fetch.py` produces and what `index.jsx` reads, in both directions.

```
document  { allGood, groups[] }            or { error } when config.json is broken
group     { name, allGood, servers[], sites[] }        sites = config URLs not on a server
server    { key, name, ok, stale, error, failed[], runningServices, projects[], sites[] }
project   { path, name, status, problems[], detected[], ports[], lastCommit }
site      { domain, url, state, code, ms, error, certDays, projects[] }
```

- `server.ok` is false when it never answered. `stale` is true when it has stopped answering and its last good data is shown.
- `project.status` is one of running, partial, stopped, scheduled, idle.
- `site.state` is up, warn (4xx or certificate under 7 days) or down (no answer or 5xx).

Adding a field means adding it here, in `fetch.py`, and where `index.jsx` shows it, in one commit.
