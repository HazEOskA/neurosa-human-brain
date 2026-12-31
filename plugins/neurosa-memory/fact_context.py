"""Read-only, project-scoped evidence for Hermes planning."""
import json
import os
import sys
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def actionable(query, token, *, limit=8, include_core=True, max_chars=12000, subject=None):
    project = os.environ["NEUROSA_PROJECT_ID"].strip()
    brain = os.environ["NEUROSA_BRAIN_ID"].strip()
    scope = os.environ["NEUROSA_ACTION_SCOPE"].strip()
    base = os.environ.get("NEUROSA_API_URL", "http://127.0.0.1:8644").rstrip("/")
    url = urllib.parse.urlsplit(base)
    if (url.scheme != "http" or url.hostname not in {"127.0.0.1", "::1", "localhost"}
            or url.username is not None or url.query or url.fragment or url.path not in ("", "/api/v1")):
        raise ValueError("Local Brain API required")
    if not token or not brain or project in ("", ".", "..", "*") or not query.strip():
        raise ValueError("Incomplete fact context")
    if scope not in {"EMAIL", "CALL", "FOLLOW_UP", "TASK_CREATION"}:
        raise ValueError("Concrete scope required")
    if not url.path:
        base += "/api/v1"
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def request(path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(base + path, data=data, headers={
            "Authorization": "Bearer " + token, "Content-Type": "application/json",
            "X-Neurosa-Brain-Id": brain,
        })
        with client.open(req, timeout=4) as response:
            return json.load(response)

    def epoch():
        state = request("/projects/" + urllib.parse.quote(project, safe="") + "/state")
        if state.get("halted") is not False or type(state.get("epoch")) is not int:
            raise ValueError("Project stopped or state unavailable")
        return state["epoch"]

    before = epoch()
    policy = {"mode": "ACTIONABLE", "projectId": project, "scope": scope}
    payload = dict(policy, query=query, limit=max(1, min(limit, 50)),
                   includeCore=include_core, maxChars=max_chars)
    if subject:
        payload["subjectId"] = subject
    result = request("/brain/recall", payload)
    if (result.get("brainId") != brain or result.get("ledgerValid") is not True
            or result.get("legacy") or any(result.get(k) != v for k, v in policy.items())):
        raise ValueError("Recall policy mismatch")
    refs = result["references"]
    if not isinstance(refs, list) or not refs:
        raise ValueError("Missing evidence")
    for ref in refs:
        if ((subject and ref.get("subjectId") != subject) or ref.get("mode") != "ACTIONABLE" or ref.get("actionable") is not True
                or ref.get("status") != "OPEN" or ref.get("eligibility") != "ELIGIBLE"
                or ref.get("sourceCurrent") is not True or not ref.get("factId")):
            raise ValueError("Ineligible evidence")
    if epoch() != before:
        raise ValueError("Project state changed")
    return result


if __name__ == "__main__":
    try:
        # Hydra sends only a reviewed task identifier as the search term.
        task = sys.stdin.read().strip()
        context = actionable(task, os.environ["NEUROSA_API_TOKEN"], max_chars=1200,
                             subject="task:" + task)
        print(json.dumps({"eligible_revisions": [r["revision"] for r in context["references"]]}))
    except Exception:
        sys.exit("Fact context unavailable")
