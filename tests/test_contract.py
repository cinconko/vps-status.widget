"""Guards against slop: dead data, dead code, drifting docs, leaked hosts.

These checks read the source, so they fail as soon as someone adds a field
nobody shows, a helper nobody calls, or a status the README doesn't explain.
"""
import ast
import ipaddress
import json
import pathlib
import re
import subprocess
import tempfile
import unittest
from unittest import mock

import fetch

ROOT = fetch.HERE
JSX = (ROOT / "index.jsx").read_text()
FIXTURE = (ROOT / "tests" / "fixtures" / "probe.tsv").read_text()

# Widget variable name -> the part of fetch.py's document it holds.
ENTITIES = {"d": "document", "g": "group", "srv": "server", "s": "site", "p": "project"}
# Fields the widget adds itself before rendering, not read from fetch.py.
WIDGET_FIELDS = {"where"}


def fake_site(site):
    return {"code": 200, "ms": 12, "error": None, "certDays": 60, "state": "up"}


def fake_probe(srv):
    if srv["host"] == "down":
        raise ConnectionError("refused")
    return FIXTURE


def sample_documents():
    """fetch.py output covering every server state: fresh, stale and unreachable."""
    config = {"groups": [
        {"name": "A", "servers": [{"name": "fresh", "host": "up"}], "sites": ["only-url.test"]},
        {"name": "B", "servers": [{"name": "stale", "host": "down"}, {"name": "gone", "host": "down"}]},
    ]}
    path = pathlib.Path(tempfile.mkdtemp()) / "config.json"
    path.write_text(json.dumps(config))
    groups = fetch.load_config(path)
    with mock.patch.object(fetch, "run_probe", fake_probe), \
         mock.patch.object(fetch, "check_site", fake_site), \
         mock.patch.object(fetch, "CACHE", path.with_name("cache.json")):
        first = fetch.collect(groups, {})
        cache = {"B/stale": dict(first["groups"][0]["servers"][0], key="B/stale", name="stale")}
        return fetch.collect(fetch.load_config(path), cache), {"error": "x"}


def produced_fields():
    doc, error_doc = sample_documents()
    fields = {e: set() for e in ENTITIES.values()}
    fields["document"] |= set(doc) | set(error_doc)
    for g in doc["groups"]:
        fields["group"] |= set(g)
        for srv in g["servers"]:
            fields["server"] |= set(srv)
            fields["project"] |= {k for p in srv["projects"] for k in p}
            fields["site"] |= {k for s in srv["sites"] for k in s}
        fields["site"] |= {k for s in g["sites"] for k in s}
    return doc, fields


def read_fields():
    fields = {e: set() for e in ENTITIES.values()}
    for var, field in re.findall(r"\b(d|g|srv|s|p)\.([A-Za-z_]\w*)", JSX):
        fields[ENTITIES[var]].add(field)
    for entity in fields:
        fields[entity] -= WIDGET_FIELDS
    return fields


class ContractTest(unittest.TestCase):
    def test_widget_reads_only_fields_fetch_produces(self):
        _, produced = produced_fields()
        for entity, reads in read_fields().items():
            with self.subTest(entity=entity):
                self.assertEqual(reads - produced[entity], set(), "index.jsx reads fields fetch.py never sends")

    def test_fetch_produces_only_fields_the_widget_reads(self):
        _, produced = produced_fields()
        reads = read_fields()
        for entity in produced:
            with self.subTest(entity=entity):
                self.assertEqual(produced[entity] - reads[entity], set(), "fetch.py sends fields nothing shows")

    def test_every_server_state_has_the_same_shape(self):
        doc, _ = produced_fields()
        shapes = {frozenset(srv) for g in doc["groups"] for srv in g["servers"]}
        self.assertEqual(len(shapes), 1, "fresh, stale and unreachable servers differ in fields")
        states = {(srv["ok"], srv["stale"]) for g in doc["groups"] for srv in g["servers"]}
        self.assertEqual(states, {(True, False), (True, True), (False, False)})

    def test_probe_records_match_parser(self):
        emitted = set(re.findall(r"""(?:printf ['"]|print ")([A-Z]+)\\t""", (ROOT / "probe.sh").read_text()))
        parsed = set(re.findall(r'kind == "([A-Z]+)"', (ROOT / "fetch.py").read_text()))
        self.assertEqual(emitted, parsed)


class DeadCodeTest(unittest.TestCase):
    def test_no_unused_top_level_names_in_widget(self):
        names = re.findall(r"^const (\w+) =", JSX, re.M)
        unused = [n for n in names if len(re.findall(rf"\b{n}\b", JSX)) < 2]
        self.assertEqual(unused, [])

    def test_no_unused_top_level_names_in_fetch(self):
        source = (ROOT / "fetch.py").read_text()
        tree = ast.parse(source)
        names = [n.name for n in tree.body if isinstance(n, (ast.FunctionDef, ast.ClassDef))]
        names += [t.id for n in tree.body if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name)]
        tests = "".join(p.read_text() for p in (ROOT / "tests").glob("*.py"))
        # used inside fetch.py itself; names only the tests touch don't count
        unused = [n for n in names if n != "main" and len(re.findall(rf"\b{n}\b", source)) < 2]
        self.assertEqual(unused, [], f"defined but unused (tests mention: {[n for n in unused if n in tests]})")


class DocsTest(unittest.TestCase):
    def test_readme_explains_every_status_label(self):
        readme = (ROOT / "README.md").read_text()
        labels = re.findall(r'label: "([^"]+)"', JSX)
        self.assertTrue(labels)
        self.assertEqual([l for l in labels if f"| {l} |" not in readme], [])


class PrivacyTest(unittest.TestCase):
    def test_no_real_ip_addresses_in_tracked_files(self):
        files = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        leaks = []
        for name in files:
            text = (ROOT / name).read_text(errors="ignore")
            for candidate in re.findall(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", text):
                try:
                    ip = ipaddress.ip_address(candidate)
                except ValueError:
                    continue
                if ip.is_global:  # loopback, private and documentation ranges are fine
                    leaks.append(f"{name}: {candidate}")
        self.assertEqual(leaks, [])

    def test_personal_files_are_ignored(self):
        ignored = (ROOT / ".gitignore").read_text().split()
        for name in ("config.json", "cache.json"):
            self.assertIn(name, ignored)


if __name__ == "__main__":
    unittest.main()
