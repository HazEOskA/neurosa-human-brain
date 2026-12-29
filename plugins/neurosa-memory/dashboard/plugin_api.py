"""Read-only dashboard backend of the Ghost Memory Lab.

The browser never receives the Brain API token. Both routes send GET requests only and
work for the profile of the current dashboard request. The snapshot has the same schema
and checks as ``readBrainMemory`` in ``packages/neurosa-ghost-ui/src/read.ts``.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

SCHEMA = "neurosa.ghost-read.v1"
MAX_DOCUMENTS = 200
MAX_CONTENT = 20_000
MAX_BYTES = 16 * 1024 * 1024
TIMEOUT = 5.0
DEFAULT_API_URL = "http://127.0.0.1:8644"
DEFAULT_PROJECT_ID = "personal"
# Reserved name: a credential that may read it is not limited to the user's own project.
PROBE_PROJECT = "ghost-isolation-probe"
DENIED = {400, 401, 403, 409, 423, 429}

Get = Callable[[str], dict[str, Any]]


class ReadFailure(Exception):
    def __init__(self, state: str, code: str) -> None:
        super().__init__(code)
        self.state = state
        self.code = code


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect must never carry the token to another address."""

    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirect, urllib.request.ProxyHandler({}))


def client(base_url: str, token: str) -> Get:
    base = base_url.rstrip("/")
    if not base.endswith("/api/v1"):
        base += "/api/v1"

    def get(path: str) -> dict[str, Any]:
        try:
            request = urllib.request.Request(
                f"{base}/{path}",
                headers={"accept": "application/json", "authorization": f"Bearer {token}"},
            )
            with _OPENER.open(request, timeout=TIMEOUT) as response:
                body = response.read(MAX_BYTES + 1)
        except urllib.error.HTTPError as exc:
            state = "blocked" if exc.code in DENIED else "offline"
            raise ReadFailure(state, f"HTTP_{exc.code}") from None
        except (OSError, ValueError):
            raise ReadFailure("offline", "UNAVAILABLE") from None
        try:
            parsed = json.loads(body) if len(body) <= MAX_BYTES else None
        except ValueError:
            parsed = None
        if not isinstance(parsed, dict):
            raise ReadFailure("offline", "BAD_RESPONSE")
        return parsed

    return get


def _state_path(project_id: str) -> str:
    return f"projects/{urllib.parse.quote(project_id, safe='')}/state"


def _document(get: Get, document_id: str) -> dict[str, Any]:
    doc = get("documents/" + urllib.parse.quote(document_id, safe=""))
    links = [link.get("resolvedDocumentId") for link in doc.get("links") or []]
    return {
        "documentId": document_id,
        "title": str(doc.get("title") or "")[:500],
        "content": str(doc.get("content") or "")[: MAX_CONTENT + 1],
        "tags": [tag for tag in doc.get("tags") or [] if isinstance(tag, str)],
        "path": str(doc.get("path") or "")[:500],
        "sourceType": str(doc.get("sourceType") or "")[:60],
        "revision": doc.get("revision") or 0,
        "updatedAt": str(doc.get("updatedAt") or ""),
        "links": [link for link in links if isinstance(link, str)],
    }


def _active(get: Get) -> list[dict[str, Any]]:
    listed = get("documents").get("documents")
    if not isinstance(listed, list):
        raise ReadFailure("offline", "BAD_RESPONSE")
    return [
        doc
        for doc in listed
        if not doc.get("archived")
        and doc.get("deletedAt") is None
        and isinstance(doc.get("documentId"), str)
    ]


def read_probe(get: Get, project_id: str) -> dict[str, Any]:
    """Check the same access as the snapshot and return what may still be displayed."""
    get(_state_path(project_id))
    return {"documentIds": [doc["documentId"] for doc in _active(get)]}


def read_snapshot(get: Get, project_id: str) -> dict[str, Any]:
    """Read one project. Fails closed when the token is not limited to granted projects."""
    try:
        get(_state_path(PROBE_PROJECT))
    except ReadFailure as exc:
        if exc.code != "HTTP_403":
            raise
    else:
        raise ReadFailure("blocked", "UNSCOPED_TOKEN")
    get(_state_path(project_id))

    brain_id = get("brain/status").get("brainId")
    if not isinstance(brain_id, str):
        raise ReadFailure("offline", "BAD_RESPONSE")
    active = _active(get)
    active.sort(key=lambda doc: str(doc.get("updatedAt") or ""), reverse=True)
    ids = [doc["documentId"] for doc in active[:MAX_DOCUMENTS]]
    with ThreadPoolExecutor(max_workers=6) as pool:
        documents = list(pool.map(lambda document_id: _document(get, document_id), ids))
    return {
        "schema": SCHEMA,
        "brainId": brain_id,
        "projectId": project_id,
        "total": len(active),
        "documents": documents,
    }


class GhostBackend:
    def build_router(self, services: Any) -> Any:
        from fastapi import APIRouter

        routes = APIRouter()

        def attempt(read: Callable[[Get, str], dict[str, Any]]) -> dict[str, Any]:
            try:
                secrets = services.services.secrets
                token = (secrets.get("NEUROSA_API_TOKEN") or "").strip()
                url = (secrets.get("NEUROSA_API_URL") or "").strip() or DEFAULT_API_URL
                project = (secrets.get("NEUROSA_PROJECT_ID") or "").strip() or DEFAULT_PROJECT_ID
            except RuntimeError:
                return {"failure": {"state": "blocked", "code": "PLUGIN_INACTIVE"}}
            if not token:
                return {"failure": {"state": "blocked", "code": "NO_TOKEN"}}
            try:
                return read(client(url, token), project)
            except ReadFailure as exc:
                return {"failure": {"state": exc.state, "code": exc.code}}

        @routes.get("/snapshot")
        def snapshot() -> dict[str, Any]:
            return attempt(read_snapshot)

        @routes.get("/probe")
        def probe() -> dict[str, Any]:
            return attempt(read_probe)

        return routes


dashboard_backend = GhostBackend()
