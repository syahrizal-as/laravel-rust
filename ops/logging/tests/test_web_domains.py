#!/usr/bin/env python3
"""Offline tests: python3 -I ops/logging/tests/test_web_domains.py"""
import importlib.machinery
import importlib.util
import json
import os
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "sentinel-web-domains")
UA = "Mozilla/5.0 (X11; Linux x86_64)"


def load_helper(root):
    loader = importlib.machinery.SourceFileLoader("sentinel_web_domains", SCRIPT)
    helper = importlib.util.module_from_spec(importlib.util.spec_from_loader("sentinel_web_domains", loader))
    loader.exec_module(helper)
    helper.ALLOWLIST_DIRS = {name: os.path.join(root, name) for name in ("nginx", "caddy", "apache")}
    helper.STATE_DIR = os.path.join(root, "state")
    helper.STATE_FILE = os.path.join(helper.STATE_DIR, "web-offsets.json")
    for path in helper.ALLOWLIST_DIRS.values():
        os.makedirs(path)
    return helper


def access_line(path="/", status=200, ip="203.0.113.9", second=0, method="GET", ua=UA):
    return (
        f"{ip} - - [26/Dec/2026:23:{second // 60:02d}:{second % 60:02d} +0700] "
        f'"{method} {path} HTTP/1.1" {status} 412 "-" "{ua}" 0.184\n'
    )


class RecentRequestsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.helper = load_helper(self.tmp.name)
        self.state = {}

    def log(self, source, name, text):
        path = os.path.join(self.helper.ALLOWLIST_DIRS[source], name)
        if path not in self.state:
            open(path, "a").close()
            self.state[path] = {"inode": os.stat(path).st_ino, "offset": 0}
        with open(path, "a", encoding="utf-8") as f:
            f.write(text)

    def run_helper(self, use_state=True):
        return {e["domain"]: e for e in self.helper.summarize(self.state, use_state)}

    def test_reports_nginx_and_apache_requests_once(self):
        self.log("nginx", "a.test.access.log", access_line("/login?email=x@y.z", 302, method="POST"))
        self.log("apache", "b.test.access.log", access_line("/", 403))
        found = self.run_helper()

        self.assertEqual(
            found["a.test"]["recent_requests"],
            [{"ip": "203.0.113.9", "path": "/login", "method": "POST", "status": 302, "user_agent": UA, "ts": 1798300800}],
        )
        self.assertEqual(found["b.test"]["recent_requests"][0]["status"], 403)
        self.assertNotIn("recent_requests", self.run_helper()["a.test"])

    def test_caddy_prefers_the_verified_client_ip(self):
        rec = {
            "ts": 1798300800.7,
            "status": 200,
            "request": {
                "remote_ip": "172.64.0.1",
                "client_ip": "203.0.113.9",
                "method": "GET",
                "uri": "/blog?token=s3cret",
                "headers": {"User-Agent": [UA]},
            },
        }
        self.log("caddy", "c.test.log", json.dumps(rec) + "\n")
        sample = self.run_helper()["c.test"]["recent_requests"][0]

        self.assertEqual((sample["ip"], sample["path"], sample["ts"]), ("203.0.113.9", "/blog", 1798300800))

    def test_redacts_token_segments_but_keeps_long_slugs(self):
        slug = "/blog/10-tips-memilih-hewan-aqiqah-terbaik-2026"
        self.log("nginx", "a.test.access.log", access_line("/reset-password/" + "a1B2" * 16) + access_line(slug))
        paths = {r["path"] for r in self.run_helper()["a.test"]["recent_requests"]}

        self.assertEqual(paths, {"/reset-password/[redacted]", slug})

    def test_keeps_the_newest_rows_across_domains(self):
        for domain, start in (("old.test", 0), ("new.test", 1000)):
            self.log("nginx", f"{domain}.access.log", "".join(access_line(second=start + n) for n in range(150)))
        found = self.run_helper()

        self.assertEqual(len(found["new.test"]["recent_requests"]), 150)
        self.assertEqual(len(found["old.test"]["recent_requests"]), 50)
        self.assertEqual(found["old.test"]["requests"], 150)

    def test_stays_within_the_byte_cap(self):
        self.log("nginx", "a.test.access.log", access_line("/" + "é/" * 150, ua="é" * 300) * 300)
        rows = self.run_helper()["a.test"]["recent_requests"]

        self.assertGreater(len(rows), 0)
        self.assertLessEqual(len(json.dumps(rows)), self.helper.MAX_RECENT_BYTES)

    def test_unreadable_time_keeps_the_summary(self):
        self.log("nginx", "a.test.access.log", access_line().replace("26/Dec/2026", "bad"))
        entry = self.run_helper()["a.test"]

        self.assertEqual(entry["requests"], 1)
        self.assertNotIn("recent_requests", entry)

    def test_sends_nothing_without_saved_offsets(self):
        self.log("nginx", "a.test.access.log", access_line())

        self.assertNotIn("recent_requests", self.run_helper(use_state=False)["a.test"])


if __name__ == "__main__":
    unittest.main()
