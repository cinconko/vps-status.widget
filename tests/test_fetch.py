"""Behaviour of fetch.py on a fixed probe output (tests/fixtures/probe.tsv). No network."""
import json
import pathlib
import subprocess
import tempfile
import unittest
from unittest import mock

import fetch

FIXTURE = (pathlib.Path(__file__).parent / "fixtures" / "probe.tsv").read_text()
IGNORED = ["cloud-init.service"]


def write_config(data):
    path = pathlib.Path(tempfile.mkdtemp()) / "config.json"
    path.write_text(data if isinstance(data, str) else json.dumps(data))
    return path


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.view = fetch.build(fetch.parse(FIXTURE), IGNORED)
        self.projects = {p["name"]: p for p in self.view["projects"]}

    def test_project_statuses(self):
        self.assertEqual(
            {name: p["status"] for name, p in self.projects.items()},
            {"web": "running", "bot": "stopped", "job": "scheduled", "stack": "partial", "static": "idle"},
        )

    def test_backup_folders_are_not_projects(self):
        self.assertNotIn("web.prev-20261205-003206", self.projects)
        self.assertNotIn("bot.bak", self.projects)

    def test_broken_projects_come_first(self):
        self.assertEqual([p["name"] for p in self.view["projects"]][:2], ["bot", "stack"])

    def test_problems_name_the_unit(self):
        self.assertEqual(self.projects["bot"]["problems"], ["bot.service"])
        self.assertEqual(self.projects["web"]["problems"], [])

    def test_detection_sources(self):
        self.assertEqual(self.projects["web"]["detected"], ["web", "1 proc"])
        self.assertEqual(self.projects["job"]["detected"], ["job ⏱", "cron"])
        self.assertEqual(self.projects["web"]["ports"], [8600])

    def test_ignored_units_are_not_failures(self):
        self.assertEqual(self.view["failed"], ["broken.service"])
        self.assertEqual(self.view["runningServices"], 2)

    def test_sites_merged_and_linked(self):
        sites = {s["domain"]: s for s in self.view["sites"]}
        # :80 and :443 blocks fold together, www. is dropped, IP and "_" blocks are not sites
        self.assertEqual(sorted(sites), ["example.test", "static.example.test"])
        self.assertEqual(sites["example.test"]["url"], "https://example.test/")
        self.assertEqual(sites["example.test"]["projects"], ["web"])
        self.assertEqual(sites["static.example.test"]["projects"], ["static"])


class ConfigTest(unittest.TestCase):
    def test_missing_invalid_and_shapeless_configs_fail_loudly(self):
        for path in (pathlib.Path("/nonexistent/config.json"), write_config("{nope"),
                     write_config({"servers": []}), write_config({"groups": [{"servers": [{"name": "x"}]}]})):
            with self.subTest(path=path), self.assertRaises(fetch.ConfigError):
                fetch.load_config(path)

    def test_inheritance_disabled_servers_and_sites(self):
        groups = fetch.load_config(write_config({
            "project_dirs": "/srv",
            "ignore_units": ["a.service"],
            "groups": [{
                "name": "G",
                "project_dirs": "/opt",
                "servers": [{"host": "root@host-a"}, {"host": "b", "enabled": False}],
                "sites": ["one.test", {"name": "api", "url": "https://two.test/health"}],
            }],
        }))
        [srv] = groups[0]["servers"]
        self.assertEqual((srv["name"], srv["key"], srv["project_dirs"], srv["ignore_units"]),
                         ("host-a", "G/host-a", "/opt", ["a.service"]))
        self.assertEqual([(s["domain"], s["host"], s["url"]) for s in groups[0]["sites"]],
                         [("one.test", "one.test", "https://one.test/"), ("api", "two.test", "https://two.test/health")])

    def test_example_config_loads(self):
        groups = fetch.load_config(fetch.HERE / "config.example.json")
        self.assertTrue(all(g["name"] for g in groups))


class ProbeTest(unittest.TestCase):
    SRV = {"host": "h", "project_dirs": "/opt /it's"}

    def run_with(self, returncode, stdout=b"", stderr=b""):
        done = subprocess.CompletedProcess([], returncode, stdout, stderr)
        with mock.patch("subprocess.run", return_value=done) as run:
            return fetch.run_probe(self.SRV), run.call_args.args[0]

    def test_project_dirs_are_shell_quoted(self):
        _, argv = self.run_with(0)
        self.assertEqual(argv[-1], "PROJECT_DIRS='/opt /it'\"'\"'s' bash -s")

    def test_probe_exit_code_is_not_an_ssh_failure(self):
        text, _ = self.run_with(1, b"SVC\ta\trunning\n")
        self.assertIn("SVC", text)

    def test_ssh_failure_raises(self):
        with self.assertRaises(ConnectionError):
            self.run_with(255, stderr=b"Connection refused")


class ServerFallbackTest(unittest.TestCase):
    SRV = {"key": "G/s", "name": "s", "host": "h", "project_dirs": "/opt", "ignore_units": []}

    def test_unreachable_without_cache(self):
        with mock.patch.object(fetch, "run_probe", side_effect=ConnectionError("refused")):
            view = fetch.check_server(self.SRV, {})
        self.assertEqual((view["ok"], view["stale"], view["error"]), (False, False, "refused"))

    def test_unreachable_with_cache_is_stale(self):
        cached = {"key": "G/s", "ok": True, "stale": False, "error": None, "projects": []}
        with mock.patch.object(fetch, "run_probe", side_effect=subprocess.TimeoutExpired("ssh", 30)):
            view = fetch.check_server(self.SRV, {"G/s": cached})
        self.assertEqual((view["ok"], view["stale"]), (True, True))

    def test_code_bugs_are_not_reported_as_outages(self):
        with mock.patch.object(fetch, "run_probe", return_value=FIXTURE), \
             mock.patch.object(fetch, "parse", side_effect=KeyError("bug")), \
             self.assertRaises(KeyError):
            fetch.check_server(self.SRV, {})


if __name__ == "__main__":
    unittest.main()
