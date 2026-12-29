"""Ghost Memory Lab backend of the Hermes plugin against a local HTTP stub."""

import importlib.util
import json
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DASHBOARD = ROOT / "plugins/neurosa-memory/dashboard"
spec = importlib.util.spec_from_file_location("ghost_plugin", DASHBOARD / "plugin_api.py")
ghost = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ghost)


class Stub(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.seen.append((self.command, self.path, self.headers["authorization"]))
        status, body = self.server.routes.get(self.path.removeprefix("/api/v1/"), (404, {}))
        self.send_response(status)
        if status == 302:
            self.send_header("location", body)
            body = {}
        self.end_headers()
        self.wfile.write(body if isinstance(body, bytes) else json.dumps(body).encode())

    def log_message(self, *args):
        pass


def summary(name, **extra):
    return {"documentId": name, "updatedAt": name, "archived": False, "deletedAt": None, **extra}


class GhostPluginTest(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
        self.server.seen = []
        self.server.routes = {
            "projects/ghost-isolation-probe/state": (403, {}),
            "projects/p/state": (200, {"halted": False}),
            "brain/status": (200, {"brainId": "B"}),
            "documents": (200, {"documents": [
                summary("d1"), summary("d2"),
                summary("old", archived=True), summary("gone", deletedAt="x"),
            ]}),
            "documents/d1": (200, {"title": "T", "content": "x" * 30_000, "tags": ["a", 1],
                                   "links": [{"resolvedDocumentId": "d2"}, {"resolvedDocumentId": None}]}),
            "documents/d2": (200, {"title": "U"}),
        }
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def read(self, project="p"):
        return ghost.read_snapshot(ghost.client(self.url, "synthetic-token"), project)

    def failure(self, project="p"):
        with self.assertRaises(ghost.ReadFailure) as caught:
            self.read(project)
        return caught.exception.state, caught.exception.code

    def test_snapshot(self):
        result = self.read()
        self.assertEqual((result["total"], [d["documentId"] for d in result["documents"]]), (2, ["d2", "d1"]))
        first = result["documents"][1]
        self.assertEqual((first["links"], first["tags"], len(first["content"])), (["d2"], ["a"], 20_001))
        self.assertNotIn("synthetic-token", json.dumps(result))
        self.assertEqual({seen[0] for seen in self.server.seen}, {"GET"})

    def test_blocked_and_offline(self):
        self.assertEqual(self.failure("foreign/../p"), ("offline", "HTTP_404"))
        self.server.routes["projects/other/state"] = (403, {})
        self.assertEqual(self.failure("other"), ("blocked", "HTTP_403"))
        self.server.routes["documents"] = (200, b"<html>")
        self.assertEqual(self.failure(), ("offline", "BAD_RESPONSE"))
        self.server.routes["projects/ghost-isolation-probe/state"] = (200, {})
        self.assertEqual(self.failure(), ("blocked", "UNSCOPED_TOKEN"))
        self.server.routes["projects/ghost-isolation-probe/state"] = (401, {})
        self.assertEqual(self.failure(), ("blocked", "HTTP_401"))
        self.url = "http://127.0.0.1:1"
        self.assertEqual(self.failure(), ("offline", "UNAVAILABLE"))
        self.url = "not a url"
        self.assertEqual(self.failure(), ("offline", "UNAVAILABLE"))

    def test_probe_needs_the_same_access_as_the_snapshot(self):
        get = ghost.client(self.url, "synthetic-token")
        self.assertEqual(ghost.read_probe(get, "p"), {"documentIds": ["d1", "d2"]})
        for path in ("projects/p/state", "documents"):
            allowed = self.server.routes[path]
            self.server.routes[path] = (403, {})
            with self.assertRaises(ghost.ReadFailure) as caught:
                ghost.read_probe(get, "p")
            self.assertEqual((caught.exception.state, caught.exception.code), ("blocked", "HTTP_403"))
            self.server.routes[path] = allowed

    def test_redirect_does_not_forward_the_token(self):
        self.server.routes["projects/ghost-isolation-probe/state"] = (302, self.url + "/stolen")
        self.assertEqual(self.failure(), ("offline", "HTTP_302"))
        self.assertEqual(len(self.server.seen), 1)

    def test_committed_bundle_matches_the_shared_component(self):
        with tempfile.TemporaryDirectory() as out:
            subprocess.run(
                ["npm", "--prefix", "ui", "run", "build:plugin"],
                cwd=ROOT, check=True, capture_output=True, shell=False,
                env={**__import__("os").environ, "GHOST_PLUGIN_OUT": out},
            )
            self.assertEqual(
                (Path(out) / "index.js").read_text("utf-8"), (DASHBOARD / "index.js").read_text("utf-8")
            )


if __name__ == "__main__":
    unittest.main()
