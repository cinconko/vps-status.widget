# vps-status.widget

An [Übersicht](https://tracesof.net/uebersicht/) desktop widget that shows whether your servers and sites are up, grouped the way you work (for example, your own and your clients').

- **Servers:** probed over SSH with a read-only script. Projects are found on their own: folders with `.git` or a Compose file, plus app-like folders in `/opt`. Each one is matched by path to Compose services, systemd units and timers, processes, listening ports, and cron jobs.
- **Sites:** every domain in a server's nginx config, plus any URLs you list for sites hosted elsewhere. Each is checked over HTTPS from your Mac, including days left on its certificate.
- **Layout:** each group lists problems first, with details. Below that, everything healthy is collapsed into lines of coloured dots: one line for all of the group's sites, then one line per server. The widget's text is in Czech.

## How it works

```
index.jsx  ──every 60 s──▶  fetch.py  ──ssh──▶  probe.sh (on each server, read-only)
                               │
                               └──HTTPS──▶  each site
```

All servers and sites are checked in parallel; a refresh takes about as long as the slowest one (usually 5 to 10 s). If a server stops answering, the widget keeps its last good data and marks it as stale ("stará data").

## Setup

```bash
git clone https://github.com/cinconko/vps-status.widget "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget"
```

```bash
cd "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget" && cp config.example.json config.json
```

Then edit `config.json`. Each server needs key-based SSH that works without a prompt:

```bash
ssh -o BatchMode=yes user@your-server true
```

## Config

```json
{
  "groups": [
    {
      "name": "Mine",
      "servers": [
        { "name": "prod", "host": "user@your-server" },
        { "name": "old-box", "host": "user@retired-server", "enabled": false }
      ],
      "sites": ["my-landing-page.com"]
    },
    {
      "name": "Clients",
      "servers": [{ "name": "client-a", "host": "client-a-ssh-alias" }],
      "sites": ["client-b.com", { "name": "client-c api", "url": "https://api.client-c.com/health" }]
    }
  ],
  "project_dirs": "/home /srv /opt /root",
  "ignore_units": ["cloud-init.service"]
}
```

| Key | Meaning |
|---|---|
| `groups[].name` | Section title. |
| `groups[].servers[]` | `host` (`user@ip` or an `~/.ssh/config` alias), optional `name`, and `enabled: false` to keep a server listed without checking it. |
| `groups[].sites[]` | Sites you can't SSH into: a domain, a URL, or `{name, url}`. Sites already in a server's nginx config are found automatically and don't need listing. |
| `project_dirs` | Where the probe looks for projects. Set at the top level, per group, or per server. |
| `ignore_units` | systemd units that never count as failures, such as one-time boot tasks. Same levels as `project_dirs`. |

If `config.json` is missing or broken, the widget says so instead of checking anything.

## What the colours mean

A group's header is red when something is down, yellow when there are only warnings, and green otherwise.

| Project status | Meaning |
|---|---|
| běží | A unit, process or port is live, or every Compose service is up. |
| částečně | Some of it runs, but an enabled unit or Compose service is down. |
| stojí | An enabled long-running unit or the whole Compose stack is down. |
| plánovaný | Runs from a timer or cron job, so being idle between runs is normal. |
| bez procesu | Nothing found; normal for a static site. |

| Site dot | Meaning |
|---|---|
| green | 2xx or 3xx response. |
| yellow | 4xx response, or the certificate expires within 7 days (the dot turns yellow 14 days ahead). |
| red | No response, or a 5xx response. |

## Notes

- Matching ports and processes to projects needs root on the server; as another user you'll see less.
- Docker checks need the SSH user to be allowed to run `docker`.

## Development

```bash
./check.sh
```

`check.sh` runs the tests in `tests/`, `shellcheck` and `ruff`. A pre-commit hook runs it before every commit, and GitHub Actions runs it on every push. The tests include guards that fail on unused fields, unused code, a README that no longer matches the widget, and real IP addresses in tracked files. Rules for changes are in `CLAUDE.md`.

To turn on the hook after cloning:

```bash
git config core.hooksPath .githooks
```
