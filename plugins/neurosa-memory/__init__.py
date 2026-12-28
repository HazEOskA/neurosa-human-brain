"""Hermes memory backed by a profile-bound, loopback-only NeurOSA Brain API."""

from __future__ import annotations

import json
import logging
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone
from typing import Any, Protocol

from hermes_sdk import Plugin
from hermes_sdk.providers import MemoryProvider

LOG = logging.getLogger("neurosa-memory")

PROFILE_KEY = "NEUROSA_MEMORY_PROFILE"
DEFAULT_PROJECT_ID = "personal"
API_PREFIX = "/api/v1"
MAX_CONTENT = 900_000
RECALL_LIMIT = 8
RECALL_MAX_CHARS = 12_000


class ProfileReader(Protocol):
    """Proposed SDK extension. A generic reader can inherit launch credentials."""

    def get_profile_only(self, name: str) -> str | None: ...


class BrainApiError(RuntimeError):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}" if code else message)
        self.status = status
        self.code = code
        self.message = message


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class BrainApi:
    """Only numeric loopback origins. Never delegate a credential to a proxy."""

    def __init__(self, base_url: str, token: str, timeout: float = 5.0, *,
                 project: str = DEFAULT_PROJECT_ID) -> None:
        match = re.fullmatch(r"http://(127[.]0[.]0[.]1|\[::1\]):([1-9][0-9]{0,4})(?:/api/v1)?/?", base_url)
        if not match or int(match[2]) > 65535:
            raise ValueError("Expected an explicit loopback origin and port")
        if not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,127}", project):
            raise ValueError("Invalid project")
        if not re.fullmatch(r"[!-~]{24,4096}", token):
            raise ValueError("Invalid token")
        self.project = project
        self.origin = f"http://{match[1]}:{match[2]}"
        self.base_url = f"{self.origin}{API_PREFIX}/memory-profile/{project}"
        self.token = token
        self.timeout = timeout
        self._opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())

    def _request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {"accept": "application/json"}
        if data is not None:
            headers["content-type"] = "application/json"
        request = urllib.request.Request(
            self.base_url + path,
            data=data,
            headers=headers,
            method=method,
        )
        request.add_unredirected_header("Authorization", f"Bearer {self.token}")
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                body = response.read()
        except urllib.error.HTTPError as exc:
            with exc:
                if 300 <= exc.code < 400:
                    raise BrainApiError(exc.code, "REDIRECT", "Redirect refused") from None
                try:
                    exc.read()
                except (TimeoutError, OSError):
                    raise BrainApiError(0, "UNAVAILABLE", "Brain unavailable") from None
                # Never echo server-provided error text or credentials.
                code = "BRAK_UPRAWNIEŃ" if exc.code == 403 else f"HTTP_{exc.code}"
                raise BrainApiError(exc.code, code, "Brain request refused") from None
        except (urllib.error.URLError, OSError, ValueError):
            raise BrainApiError(0, "UNAVAILABLE", "Brain unavailable") from None
        if not body:
            return {}
        try:
            parsed = json.loads(body)
        except ValueError:
            raise BrainApiError(0, "BAD_RESPONSE", "Invalid JSON from Brain API") from None
        if not isinstance(parsed, dict):
            raise BrainApiError(0, "BAD_RESPONSE", "Unexpected Brain API response")
        return parsed

    def status(self) -> dict[str, Any]:
        return self._request("GET", "/brain/status")

    def recall(
        self,
        query: str,
        *,
        project_id: str = DEFAULT_PROJECT_ID,
        limit: int = RECALL_LIMIT,
        include_core: bool = True,
        max_chars: int = RECALL_MAX_CHARS,
    ) -> dict[str, Any]:
        return self._request(
            "POST",
            "/brain/recall",
            {
                "query": query,
                "legacyProjectId": project_id,
                "limit": max(1, min(limit, 50)),
                "includeCore": bool(include_core),
                "maxChars": max(512, min(max_chars, 64_000)),
            },
        )

    def remember(
        self,
        content: str,
        *,
        title: str,
        kind: str = "event",
        project_id: str = DEFAULT_PROJECT_ID,
        session_id: str = "",
        path: str | None = None,
        fact_key: str | None = None,
        pinned: bool = False,
        idempotency_key: str | None = None,
        expected_revision: int | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "title": title,
            "content": content[:MAX_CONTENT],
            "kind": kind,
            "projectId": project_id,
            "pinned": bool(pinned),
        }
        if session_id:
            payload["sessionId"] = session_id
        if path:
            payload["path"] = path
        if fact_key:
            payload["factKey"] = fact_key
        if idempotency_key:
            payload["idempotencyKey"] = idempotency_key
        if expected_revision is not None:
            payload["expectedRevision"] = expected_revision
        return self._request("POST", "/brain/remember", payload)

    def document(self, document_id: str) -> dict[str, Any]:
        quoted = urllib.parse.quote(document_id, safe="")
        return self._request("GET", f"/documents/{quoted}")

    def start_session(self, session_id: str, project_id: str) -> dict[str, Any]:
        return self._request(
            "POST",
            "/sessions",
            {"sessionId": session_id, "projectId": project_id, "provider": "hermes"},
        )

    def complete_session(self, session_id: str) -> dict[str, Any]:
        quoted = urllib.parse.quote(session_id, safe="")
        return self._request("POST", f"/sessions/{quoted}/complete", {"entries": []})

    def get_session(self, session_id: str) -> dict[str, Any]:
        quoted = urllib.parse.quote(session_id, safe="")
        return self._request("GET", f"/sessions/{quoted}")


class NeurosaMemoryProvider(MemoryProvider):
    """Memory backend backed by a local NeuronOS brain."""

    def __init__(self, reader: ProfileReader | None = None) -> None:
        self._reader = reader
        self._destination: tuple[str, str] | None = None
        self._lock = threading.Lock()
        self._session_id = ""
        self._session_active = False

    # -- lifecycle ---------------------------------------------------------

    @property
    def name(self) -> str:
        return "neurosa"

    def is_available(self) -> bool:
        return self._api() is not None

    def unavailable_reason(self) -> str:
        if self._reader is None:
            return "This Hermes build does not provide a profile-only memory reader."
        return "" if self.is_available() else "A profile-bound NeurOSA configuration is required."

    def initialize(self, session_id: str, **kwargs: Any) -> None:
        self._session_id = session_id or ""
        self._session_active = False
        api = self._api()
        if api is None:
            return
        try:
            api.status()
        except BrainApiError as exc:
            LOG.debug("NeuronOS pre-check failed: %s", exc)
        if not self._session_id:
            return
        project = api.project
        try:
            session = api.start_session(self._session_id, project)
        except BrainApiError:
            try:
                session = api.get_session(self._session_id)
            except BrainApiError as exc:
                LOG.debug("NeuronOS session unavailable (writing without session link): %s", exc)
                return
        # Starting an existing session returns its current state, even after completion.
        self._session_active = (
            session.get("status") == "OPEN"
            and session.get("sessionId") == self._session_id
            and session.get("projectId") == project
            and session.get("provider") == "hermes"
        )

    def shutdown(self) -> None:
        with self._lock:
            self._reader = None
        self._session_id = ""
        self._session_active = False

    # -- recall / sync -----------------------------------------------------

    def _api(self) -> BrainApi | None:
        # A single SDK lookup prevents mixing a rotated token with a stale URL.
        # Pin the destination, never the secret, for this provider's lifetime.
        with self._lock:
            if self._reader is None:
                return None
            try:
                raw = self._reader.get_profile_only(PROFILE_KEY)
                if not isinstance(raw, str) or len(raw) > 8192:
                    return None
                cfg = json.loads(raw)
                if not isinstance(cfg, dict) or set(cfg) != {"url", "token", "project"}:
                    return None
                if not all(isinstance(v, str) and v for v in cfg.values()):
                    return None
                api = BrainApi(cfg["url"], cfg["token"], project=cfg["project"])
            except Exception:
                # Missing, revoked, malformed or denied. No alternate source.
                return None
            destination = (api.origin, api.project)
            if self._destination is None:
                self._destination = destination
            return api if destination == self._destination else None

    def prefetch(self, query: str, *, session_id: str = "") -> str:
        if not query.strip():
            return ""
        api = self._api()
        if api is None:
            return ""
        try:
            data = api.recall(query, project_id=api.project)
        except BrainApiError as exc:
            LOG.debug("NeuronOS recall failed: %s", exc)
            return ""
        text = data.get("text")
        if not isinstance(text, str) or not text.strip():
            return ""
        if not data.get("references") and not data.get("truncated"):
            # Nothing matched: do not inject the empty-context header.
            return ""
        if data.get("truncated"):
            text += (
                "\n\n[NeuronOS: result truncated. Ask a narrower question with neurosa_recall "
                "or read a document with neurosa_document.]"
            )
        return text

    def sync_turn(
        self,
        user_content: str,
        assistant_content: str,
        *,
        session_id: str = "",
        messages: list[dict[str, Any]] | None = None,
        turn_author: dict[str, Any] | None = None,
    ) -> None:
        del messages, turn_author  # the explicit pair is enough and cheaper
        api = self._api()
        if api is None:
            return
        sid = session_id or self._session_id
        if not sid:
            return
        # Unique per write: a restarted process must not rewrite turn 1.
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        # Link writes to the Brain session only when it was opened; otherwise
        # the path still groups the turn under the session.
        link = sid if self._session_active and sid == self._session_id else ""
        for role, content in (("user", user_content), ("assistant", assistant_content)):
            text = (content or "").strip()
            if not text:
                continue
            suffix = uuid.uuid4().hex[:8]
            path = f"agent/hermes/{sid}/{stamp}-{role}-{suffix}.md"
            try:
                api.remember(
                    text,
                    title=f"Hermes {role} {stamp}",
                    kind="event",
                    project_id=api.project,
                    session_id=link,
                    path=path,
                    idempotency_key=f"hermes:{sid}:{stamp}:{role}:{suffix}",
                )
            except BrainApiError as exc:
                # A failed sync must never break the user's turn.
                LOG.warning("NeuronOS turn sync failed (%s): %s", role, exc)

    def on_session_end(self, messages: list[dict[str, Any]]) -> None:
        del messages  # turns are already written one document per turn
        if not self._session_active or not self._session_id:
            return
        api = self._api()
        if api is not None:
            try:
                api.complete_session(self._session_id)
            except BrainApiError as exc:
                LOG.debug("NeuronOS session close failed: %s", exc)
        self._session_active = False

    # -- tools -------------------------------------------------------------

    def get_tool_schemas(self) -> list[dict[str, Any]]:
        return [
            {
                "name": "neurosa_remember",
                "description": (
                    "Save a fact, decision, project note or observation to NeuronOS memory. "
                    "The write is revisioned and returns the document id and revision."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "content": {"type": "string", "description": "Text to store."},
                        "kind": {
                            "type": "string",
                            "enum": ["fact", "decision", "project", "event", "observation"],
                            "description": "Memory kind (default: event).",
                        },
                        "fact_key": {
                            "type": "string",
                            "description": "Optional stable key for idempotent upserts.",
                        },
                        "expected_revision": {
                            "type": "integer",
                            "minimum": 0,
                            "description": "Current revision of an existing fact_key; required to update it.",
                        },
                        "pinned": {"type": "boolean", "description": "Pin the document so it is always in context."},
                        "project_id": {"type": "string", "description": "Must match this profile if supplied."},
                    },
                    "required": ["content"],
                    "additionalProperties": False,
                },
            },
            {
                "name": "neurosa_recall",
                "description": (
                    "Search NeuronOS memory and return matching document revisions with excerpts. "
                    "Use this before answering from memory or when the user asks what was decided."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "Search query."},
                        "limit": {"type": "integer", "minimum": 1, "maximum": 50, "description": "Max hits (default 8)."},
                        "include_core": {
                            "type": "boolean",
                            "description": "Include pinned/core documents (default true).",
                        },
                    },
                    "required": ["query"],
                    "additionalProperties": False,
                },
            },
            {
                "name": "neurosa_document",
                "description": "Read one NeuronOS document by id, including its full current content.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "document_id": {"type": "string", "description": "Document id from a recall result."},
                    },
                    "required": ["document_id"],
                    "additionalProperties": False,
                },
            },
            {
                "name": "neurosa_status",
                "description": "Check the local NeuronOS Brain API: status, brain id, ledger validity and sizes.",
                "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
            },
        ]

    def handle_tool_call(self, tool_name: str, args: dict[str, Any], **kwargs: Any) -> str:
        del kwargs
        api = self._api()
        if api is None:
            return self._result(False, "NO_TOKEN", "Profile configuration unavailable.")
        try:
            if tool_name == "neurosa_status":
                return self._result(True, "OK", api.status())
            if tool_name == "neurosa_remember":
                content = str(args.get("content") or "").strip()
                if not content:
                    return self._result(False, "INVALID", "content must not be empty.")
                if args.get("project_id", api.project) != api.project:
                    return self._result(False, "PROJECT_DENIED", "Project is outside this profile.")
                expected = args.get("expected_revision")
                result = api.remember(
                    content,
                    title=str(args.get("title") or content[:120]),
                    kind=str(args.get("kind") or "event"),
                    project_id=api.project,
                    fact_key=(str(args["fact_key"]) if args.get("fact_key") else None),
                    pinned=bool(args.get("pinned", False)),
                    expected_revision=(int(expected) if expected not in (None, "") else None),
                )
                return self._result(True, "OK", result)
            if tool_name == "neurosa_recall":
                query = str(args.get("query") or "").strip()
                if not query:
                    return self._result(False, "INVALID", "query must not be empty.")
                data = api.recall(
                    query,
                    project_id=api.project,
                    limit=int(args.get("limit") or RECALL_LIMIT),
                    include_core=bool(args.get("include_core", True)),
                )
                return self._result(
                    True,
                    "OK",
                    {
                        "query": query,
                        "text": data.get("text", ""),
                        "references": data.get("references", []),
                        **({"memories": data["memories"]} if "memories" in data else {}),
                        "truncated": bool(data.get("truncated", False)),
                    },
                )
            if tool_name == "neurosa_document":
                document_id = str(args.get("document_id") or "").strip()
                if not document_id:
                    return self._result(False, "INVALID", "document_id is required.")
                return self._result(True, "OK", api.document(document_id))
            return self._result(False, "UNKNOWN_TOOL", f"Unknown tool: {tool_name}")
        except BrainApiError as exc:
            return self._result(False, exc.code or "ERROR", exc.message)
        except Exception:  # never leak a traceback into the model
            return self._result(False, "ERROR", "Brain operation failed")

    # -- helpers -----------------------------------------------------------

    @staticmethod
    def _result(ok: bool, code: str, payload: Any) -> str:
        return json.dumps({"ok": ok, "code": code, "result": payload}, ensure_ascii=False)


plugin = Plugin()
try:
    plugin.memory(NeurosaMemoryProvider, with_secrets=True)
except TypeError:
    # Older SDK: allow inspection, but no reader means no network activity.
    plugin.memory(NeurosaMemoryProvider)