# vps-status.widget

An [Übersicht](https://tracesof.net/uebersicht/) desktop widget that tells you, at a glance, whether everything on your servers is up. It handles one VPS or many.
It works out what to watch by itself; there is nothing to list by hand.

- **Sites:** every domain in your nginx config, checked over HTTPS from your Mac. Shows the HTTP status, response time, and days left on the TLS certificate.
- **Projects:** folders with a `.git` or Compose file, plus every folder in `/opt` that looks like an app. Each one shows whether it's running, its branch, last commit, version, and progress.
- **Running state:** projects are matched by path to Compose services, custom systemd units and timers, live processes, listening ports, and cron jobs.
- **Health:** failed systemd services are listed, and a single header reads "All up" or "N need attention".

## How it works

```
index.jsx  ──runs every 60 s──▶  fetch.py  ──ssh──▶  probe.sh (on the server, read-only)
                                    │
                                    └──HTTPS──▶  each site (checked from your Mac)
```

- `probe.sh` is piped to the server over SSH. Nothing is installed there, and it only reads: no writes, no restarts.
- `fetch.py` turns the probe's output into JSON and checks the sites. It caches the last good result, so a network blip shows stale data instead of an empty card.
- `index.jsx` renders the result.

## Setup

1. Clone into your Übersicht widgets folder:

   ```bash
   git clone https://github.com/cinconko/vps-status.widget "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget"
   ```

2. Copy the example config, then set `host` to your server (`user@ip` or an alias from `~/.ssh/config`):

   ```bash
   cd "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget" && cp config.example.json config.json
   ```

3. Make sure key-based SSH works without a prompt. The widget uses `BatchMode`, so it never asks for a password:

   ```bash
   ssh -o BatchMode=yes user@your-server true
   ```

## Config

Put each server in `servers`. They're checked in parallel, and each gets its own section in the widget.

```json
{
  "servers": [
    { "name": "prod", "host": "user@your-server" },
    { "name": "staging", "host": "my-ssh-alias", "project_dirs": "/srv /opt" }
  ],
  "project_dirs": "/home /srv /opt /root",
  "ignore_units": ["cloud-init.service"]
}
```

| Key | Meaning |
|---|---|
| `servers[].name` | Label shown in the widget. Defaults to the host. |
| `servers[].host` | SSH target (`user@ip` or an alias from `~/.ssh/config`). |
| `project_dirs` | Where to look for projects on the server. Can be set at the top level or per server. |
| `ignore_units` | systemd units that should never count as failures (for example, one-time boot tasks). Can be set at the top level or per server. |

The older single-server format (`{"host": "..."}`) still works.

If a server can't be reached, it shows its last good data marked "stale", or "unreachable" if it has never answered. Either way, the overall header turns red.

## Statuses

| Project | Meaning |
|---|---|
| running | A unit, process, port, or all Compose services are up. |
| partial | Some of it is up, some is down. |
| stopped | An enabled long-running unit (or Compose stack) is down. |
| scheduled | Runs from a timer or cron job and isn't expected to be up all the time. |
| no process | Nothing found; normal for static sites. |

| Site | Meaning |
|---|---|
| green | 2xx or 3xx response. |
| yellow | 4xx response, or the certificate expires within 7 days. |
| red | Unreachable, or a 5xx response. |

**Progress** counts Markdown checkboxes (`- [x]` / `- [ ]`) in a project's `TODO.md`, `PLAN.md`, or `ROADMAP.md`.

## Notes

- Seeing every process's ports and working directory needs root on the server. As a normal user, you'll get partial results.
- Docker checks need the SSH user to be allowed to run `docker`.
- One refresh takes about 5 to 15 seconds, depending on SSH latency and how many sites there are. Servers are checked in parallel, so adding more servers barely changes this.
