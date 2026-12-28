"""Offline regression tests. Stub only the Hermes registration surface."""
import importlib.util
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread
from types import ModuleType
from unittest import TestCase, main
from unittest.mock import Mock, patch
from urllib.error import URLError


def load_plugin():
    path = Path(__file__).resolve().parents[2] / "plugins/neurosa-memory/__init__.py"
    sdk, providers = ModuleType("hermes_sdk"), ModuleType("hermes_sdk.providers")
    sdk.Plugin, providers.MemoryProvider = Mock(), object
    spec = importlib.util.spec_from_file_location("neurosa_memory_test", path)
    module = importlib.util.module_from_spec(spec)
    with patch.dict("sys.modules", {"hermes_sdk": sdk, "hermes_sdk.providers": providers}):
        spec.loader.exec_module(module)
    return module


m = load_plugin()


class ProviderTests(TestCase):
    def setUp(self):
        env = patch.dict(os.environ, {"NEUROSA_PROJECT_ID": " alpha ", "NO_PROXY": "*",
                                     "no_proxy": "*"}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.p = m.NeurosaMemoryProvider()
        self.api = m.BrainApi("http://127.0.0.1:1", "fixture" * 4, timeout=0.15, project="alpha")
        self.p._api = lambda: self.api
        self.request = self.api._request = Mock(return_value={})
        self.session = dict(status="OPEN", sessionId="s", projectId="alpha", provider="hermes")

    def writes(self):
        return [c.args[2] for c in self.request.call_args_list if c.args[1] == "/brain/remember"]

    def recall(self, **args):
        return json.loads(self.p.handle_tool_call("neurosa_recall", {"query": "needle", **args}))

    def test_end_resume_saves_both_roles_without_reclosing(self):
        self.request.return_value = self.session
        self.p.initialize("s")
        self.p.sync_turn("first", "reply")
        self.assertEqual([w["sessionId"] for w in self.writes()], ["s", "s"])
        self.p.on_session_end([])
        self.assertEqual(self.request.call_args.args[1], "/sessions/s/complete")
        self.request.reset_mock()
        self.request.return_value = dict(self.session, status="COMPLETED")
        self.p.initialize("s")
        self.p.sync_turn("second", "answer")
        self.p.on_session_end([])
        self.assertEqual([w["content"] for w in self.writes()], ["second", "answer"])
        for w in self.writes():
            self.assertNotIn("sessionId", w)
            self.assertTrue(w["path"].startswith("agent/hermes/s/"))
            self.assertEqual(w["projectId"], "alpha")
        self.assertFalse(any(c.args[1].endswith("/complete") for c in self.request.call_args_list))

    def test_get_fallback_validates_session_identity_and_state(self):
        for delta in ({}, {"status": "COMPLETED"}, {"status": None}, {"sessionId": "t"},
                      {"projectId": "beta"}, {"provider": "other"}):
            with self.subTest(delta=delta):
                self.request.reset_mock()
                self.request.side_effect = [{}, m.BrainApiError(409, "CONFLICT", ""),
                                            dict(self.session, **delta), {}]
                self.p.initialize("s")
                self.p.sync_turn("pair", "")
                self.assertEqual(self.writes()[0].get("sessionId"), None if delta else "s")

    def test_unconfirmed_session_does_not_link_another_turn(self):
        self.request.return_value = self.session
        self.p.initialize("s")
        self.p.sync_turn("pair", "", session_id="t")
        self.assertNotIn("sessionId", self.writes()[0])

    def test_no_core_preserves_exact_hits_and_empty_list(self):
        for hits in ([{"document": {"documentId": "d", "revision": 3, "content": "żółć"},
                       "rank": 0.1}], []):
            self.request.return_value = {"memories": hits}
            out = self.recall(include_core=False)
            self.assertTrue(out["ok"])
            self.assertIs(self.request.call_args.args[2]["includeCore"], False)
            self.assertEqual(out["result"]["memories"], hits)

    def test_core_shape_truncation_and_limits(self):
        data = {"text": "needle", "references": [{"documentId": "d"}], "truncated": True}
        self.request.return_value = data
        self.assertEqual(self.recall(limit=100)["result"], {"query": "needle", **data})
        self.assertEqual(self.request.call_args.args[2]["limit"], 50)
        self.assertIn("truncated", self.p.prefetch("needle"))
        self.request.return_value = {"text": "header", "references": []}
        self.assertEqual(self.p.prefetch("needle"), "")

    def test_project_on_both_paths_and_no_retry_on_denial(self):
        for expected in ("alpha", "beta", "personal"):
            self.api.project = expected
            for call in (lambda: self.p.prefetch("needle"), self.recall,
                         lambda: self.recall(include_core=False)):
                call()
                method, route, body = self.request.call_args.args
                self.assertEqual((method, route), ("POST", "/brain/recall"))
                self.assertEqual(body["legacyProjectId"], expected)
        self.request.reset_mock()
        self.request.side_effect = m.BrainApiError(403, "BRAK_UPRAWNIEŃ", "denied")
        self.assertEqual(self.p.prefetch("needle"), "")
        self.assertEqual(self.recall()["code"], "BRAK_UPRAWNIEŃ")
        self.assertEqual(self.request.call_count, 2)

    def test_no_token_or_blank_query(self):
        self.assertEqual(self.p.prefetch(" "), "")
        self.request.assert_not_called()
        p = m.NeurosaMemoryProvider()
        self.assertEqual(p.prefetch("needle"), "")
        self.assertEqual(json.loads(p.handle_tool_call("neurosa_recall", {}))["code"], "NO_TOKEN")

    def test_transport_timeout_in_lifecycle_and_tools(self):
        del self.api._request
        with patch.object(self.api._opener, "open", side_effect=TimeoutError("timeout")):
            self.p.initialize("s")
            self.assertFalse(self.p._session_active)
            self.assertEqual(self.p.prefetch("needle"), "")
            with self.assertLogs("neurosa-memory", level="WARNING") as logs:
                self.p.sync_turn("one", "two")
            self.assertEqual(len(logs.records), 2)
            self.p._session_active = True
            self.p.on_session_end([])
            self.assertFalse(self.p._session_active)
            self.assertEqual(self.recall()["code"], "UNAVAILABLE")

    def test_wrapped_timeout(self):
        del self.api._request
        with patch.object(self.api._opener, "open", side_effect=URLError(TimeoutError())):
            self.assertEqual(self.recall()["code"], "UNAVAILABLE")

    def test_real_socket_stalled_success_and_error_bodies(self):
        release, sent = Event(), Event()

        class Slow(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(int(self.path.rsplit("/", 1)[1]))
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.flush()
                sent.set()
                release.wait(3)

            def log_message(self, *args):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), Slow) as server:
            thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                api = m.BrainApi(f"http://127.0.0.1:{server.server_port}", "fixture" * 4, timeout=0.2)
                for status in (200, 503):
                    with self.subTest(status=status):
                        sent.clear()
                        with self.assertRaises(m.BrainApiError) as err:
                            api._request("GET", f"/{status}")
                        self.assertTrue(sent.is_set())
                        self.assertEqual(err.exception.code, "UNAVAILABLE")
            finally:
                release.set()
                server.shutdown()
                thread.join(2)



class Reader(dict):
    get_profile_only = dict.get


class ProfileTests(TestCase):
    def setUp(self):
        self.cfg = dict(url="http://127.0.0.1:8644", project="alpha", token="a" * 32)
        self.reader = Reader({m.PROFILE_KEY: json.dumps(self.cfg)})
        self.p = m.NeurosaMemoryProvider(self.reader)

    def test_absent_or_invalid_profile_never_uses_process(self):
        ambient = dict(NEUROSA_MEMORY_PROFILE=json.dumps(self.cfg), NEUROSA_API_TOKEN="ambient",
                       NEUROSA_API_URL=self.cfg["url"], NEUROSA_PROJECT_ID="alpha")
        bad = [None, {}, dict(self.reader), Mock(get_profile_only=Mock(side_effect=RuntimeError("revoked")))]
        for field in self.cfg:
            bad.append(Reader({m.PROFILE_KEY: json.dumps({k:v for k,v in self.cfg.items() if k != field})}))
            for value in ("", None, [], "bad\nvalue"):
                bad.append(Reader({m.PROFILE_KEY: json.dumps(dict(self.cfg, **{field:value}))}))
        with patch.dict(os.environ, ambient), patch.object(m.BrainApi, "_request") as send:
            for reader in bad:
                p = m.NeurosaMemoryProvider(reader)
                self.assertFalse(p.is_available())
                p.initialize("s")
                p.sync_turn("a", "b")
                self.assertEqual(p.prefetch("needle"), "")
                self.assertFalse(json.loads(p.handle_tool_call("neurosa_status", {}))["ok"])
            send.assert_not_called()

    def test_rotation_revocation_and_destination_lock(self):
        self.assertTrue(self.p.is_available())
        self.reader.clear()
        self.assertIsNone(self.p._api())
        for new in (dict(project="beta"), dict(url="http://127.0.0.1:8645")):
            self.reader[m.PROFILE_KEY] = json.dumps(dict(self.cfg, **new))
            self.assertIsNone(self.p._api())
        self.reader[m.PROFILE_KEY] = json.dumps(dict(self.cfg, token="b"*32))
        self.assertEqual(self.p._api().token, "b"*32)
        self.p.shutdown()
        self.assertFalse(self.p.is_available())

    def test_reject_project_override(self):
        with patch.object(m.BrainApi, "_request") as send:
            args = dict(content="hello", project_id="beta")
            result = json.loads(self.p.handle_tool_call("neurosa_remember", args))
            self.assertEqual(result["code"], "PROJECT_DENIED")
            send.assert_not_called()

    def test_loopback_allowlist(self):
        for host in ("127.0.0.1", "[::1]"):
            for path in ("", "/", "/api/v1", "/api/v1/"):
                m.BrainApi(f"http://{host}:8644{path}", "fixture" * 4)
        for url in ("http://example.org:80", "https://example.org:443", "http://localhost:80",
                    "http://127.0.0.1:0", "http://127.0.0.1:65536", "http://127.0.0.1:80@other",
                    "http://user@127.0.0.1:80", "http://127.0.0.1:80?x", "http://127.0.0.1:80/#x",
                    "http://127.0.0.1:80/path", "http://127.0.0.1:80\n", "file:///local"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                m.BrainApi(url, "fixture" * 4)

    def test_no_forward_or_proxy_on_redirect(self):
        received, source = [], []

        class Sink(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                received.append(True)
                self.send_error(403)

            do_POST = do_GET

        class Redirect(Sink):
            def do_GET(self):
                source.append(self.headers.get("Authorization") == "Bearer " + "fixture" * 4)
                self.send_response(code)
                self.send_header("Location", target)
                self.end_headers()

            do_POST = do_GET

        with ThreadingHTTPServer(("127.0.0.1", 0), Sink) as dst, ThreadingHTTPServer(
                ("127.0.0.1", 0), Redirect) as src:
            target = f"http://127.0.0.1:{dst.server_port}/"
            for server in (dst, src):
                Thread(target=server.serve_forever, args=(.02,), daemon=True).start()
            try:
                with patch.dict(os.environ, {"http_proxy": target}, clear=True):
                    api = m.BrainApi(f"http://127.0.0.1:{src.server_port}", "fixture" * 4)
                    for code in (301, 302, 303, 307, 308):
                        for method in ("GET", "POST"):
                            with self.assertRaises(m.BrainApiError) as err:
                                api._request(method, "/probe")
                            self.assertEqual(err.exception.code, "REDIRECT")
                self.assertEqual(source, [True]*10)
                self.assertEqual(received, [])
            finally:
                src.shutdown()
                dst.shutdown()


if __name__ == "__main__":
    main()
