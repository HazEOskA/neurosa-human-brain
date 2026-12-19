#!/usr/bin/env python3
"""Import the prepared legacy context ZIP as untrusted HISTORY observations.

Default: offline preflight only. --apply requires an explicit project and private
ENV file. No archive program is executed or extracted. No model is called.
Receipts contain hashes/IDs, never context text or credentials.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath

POLICY = 'n8-history-redaction-v2'
SCHEMA = 'neurosa.archive-import.v2'
MAX_ARCHIVE_BYTES = 512 * 1024 * 1024
MAX_SELECTED_BYTES = 1024 * 1024 * 1024
MAX_DOCUMENT_BYTES = 128 * 1024
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_RECORDS = 100000
MAX_REPORT_BYTES = 64 * 1024 * 1024
MIN_REQUEST_INTERVAL = 0.55  # Less than the server's 120/minute, per route.
MAX_RATE_RETRIES = 3
RATE_RETRY_SECONDS = 61


class ImportProblem(Exception):
    """Fixed-label error suitable for logs without upstream/private content."""


def sha256(data: bytes | str) -> str:
    try:
        return hashlib.sha256(data.encode('utf-8') if isinstance(data, str) else data).hexdigest()
    except UnicodeError as error:
        raise ImportProblem('INVALID_TEXT_ENCODING') from error


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ImportProblem('DUPLICATE_JSON_KEY')
        result[key] = value
    return result


def parse_json(raw):
    try:
        return json.loads(raw, object_pairs_hook=unique_object)
    except (ValueError, UnicodeError) as error:
        raise ImportProblem('INVALID_JSON_OR_UTF8') from error


SECRET_PATTERNS = (
    ('private_key', re.compile(r'-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]{1,32768}?-----END (?:[A-Z]+ )?PRIVATE KEY-----')),
    ('provider_key', re.compile(r'\b(?:sk-(?:proj-|ant-|or-v1-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|hf_[A-Za-z0-9]{20,}|AIza[A-Za-z0-9_-]{30,})\b')),
    ('bearer', re.compile(r'\bBearer[ \t]+[A-Za-z0-9._~+/-]{16,}={0,2}', re.I)),
    ('jwt', re.compile(r'\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b')),
    ('secret_assignment', re.compile(r'(\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)[ \t]*[\x22\x27]?[ \t]*[:=][ \t]*[\x22\x27]?)[A-Za-z0-9._~+/-]{16,}', re.I)),
    ('signed_query', re.compile(r'([?&](?:access_token|api_key|key|token|X-Amz-Signature|sig)=)[^&\s#]{8,}', re.I)),
    ('url_password', re.compile(r'\bhttps?://[^/\s:@]+:[^/\s@]{1,256}@', re.I)),
)


def redact(text: str):
    counts = Counter()
    for label, pattern in SECRET_PATTERNS:
        replacement = (lambda match: match.group(1) + '[REDACTED_SECRET]') if label in ('signed_query', 'secret_assignment') else '[REDACTED_SECRET]'
        text, count = pattern.subn(replacement, text)
        if count:
            counts[label] += count
    return text, counts


def safe_member(name):
    if not isinstance(name, str) or not name or '\\' in name:
        raise ImportProblem('UNSAFE_ARCHIVE_MEMBER')
    path = PurePosixPath(name)
    if path.is_absolute() or '..' in path.parts or ':' in name:
        raise ImportProblem('UNSAFE_ARCHIVE_MEMBER')
    return name


def selected_members(archive: zipfile.ZipFile):
    names = archive.namelist()
    if len(names) != len(set(names)):
        raise ImportProblem('DUPLICATE_ZIP_MEMBER')
    if 'manifest.json' not in names or archive.getinfo('manifest.json').file_size > 4 * 1024 * 1024:
        raise ImportProblem('MANIFEST_MISSING_OR_TOO_LARGE')
    manifest = parse_json(archive.read('manifest.json'))
    if not isinstance(manifest, dict) or not isinstance(manifest.get('batch_files'), list) or not isinstance(manifest.get('statistics'), dict):
        raise ImportProblem('INVALID_MANIFEST')
    members = ['pamiec-podstawowa.jsonl']
    selected_bytes = archive.getinfo(members[0]).file_size
    if selected_bytes > MAX_SELECTED_BYTES:
        raise ImportProblem('SELECTED_ARCHIVE_TOO_LARGE')
    for item in manifest['batch_files']:
        if not isinstance(item, dict):
            raise ImportProblem('INVALID_BATCH_MANIFEST')
        name = safe_member(item.get('path'))
        if not name.endswith('.jsonl') or name in members:
            raise ImportProblem('INVALID_OR_DUPLICATE_BATCH')
        info = archive.getinfo(name)
        if info.file_size != item.get('bytes'):
            raise ImportProblem('BATCH_SIZE_MISMATCH')
        selected_bytes += info.file_size
        if selected_bytes > MAX_SELECTED_BYTES:
            raise ImportProblem('SELECTED_ARCHIVE_TOO_LARGE')
        digest = hashlib.sha256()
        with archive.open(name) as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b''):
                digest.update(block)
        if digest.hexdigest() != item.get('sha256'):
            raise ImportProblem('BATCH_HASH_MISMATCH')
        members.append(name)
    return manifest, members


def records(archive, members):
    index = 0
    for name in members:
        with archive.open(name) as stream:
            line_number = 0
            while True:
                raw = stream.readline(MAX_DOCUMENT_BYTES * 8 + 1)
                if not raw:
                    break
                line_number += 1
                if len(raw) > MAX_DOCUMENT_BYTES * 8:
                    raise ImportProblem('RECORD_ENVELOPE_TOO_LARGE')
                if not raw.strip():
                    continue
                index += 1
                if index > MAX_RECORDS:
                    raise ImportProblem('TOO_MANY_RECORDS')
                item = parse_json(raw)
                if not isinstance(item, dict) or not isinstance(item.get('content'), str) or not item['content']:
                    raise ImportProblem('INVALID_RECORD_CONTENT')
                if len(item['content'].encode('utf-8')) > MAX_DOCUMENT_BYTES:
                    raise ImportProblem('DOCUMENT_TOO_LARGE_REQUIRES_REVIEW')
                if not isinstance(item.get('title'), str) or not item['title'].strip() or len(item['title'].strip().encode('utf-16-le')) // 2 > 500:
                    raise ImportProblem('INVALID_RECORD_TITLE')
                if item.get('kind') != 'observation':
                    raise ImportProblem('ONLY_HISTORY_OBSERVATIONS_ALLOWED')
                source = item.get('source')
                if not isinstance(source, dict) or source.get('type') != 'CHAT_EXPORT' or not isinstance(source.get('id'), str) or not source['id']:
                    raise ImportProblem('INVALID_RECORD_PROVENANCE')
                yield index, name, line_number, item


def prepared_record(item, archive_hash, project, index):
    content, content_redactions = redact(item['content'])
    title, title_redactions = redact(item['title'].strip())
    content_hash = sha256(content)
    identity = sha256('\0'.join([archive_hash, project, str(index), item['source']['id'], POLICY]))
    payload = {
        'title': title, 'content': content, 'kind': 'observation',
        'projectId': project, 'expectedRevision': 0, 'expectedSourceDocumentId': None,
        'idempotencyKey': 'n8-archive:' + identity + ':' + content_hash,
        'source': {'type': 'CHAT_EXPORT', 'id': 'n8-archive:' + identity, 'version': content_hash},
        'pinned': item.get('pinned') is True,
    }
    # Original timestamps/identifiers remain in the original ZIP and record
    # mapping. Do not repair or invent an invalid source timestamp silently.
    return payload, content_redactions + title_redactions


def archive_snapshot(path: Path):
    if not path.is_file():
        raise ImportProblem('ARCHIVE_MISSING_OR_TOO_LARGE')
    with path.open('rb') as stream:
        snapshot = stream.read(MAX_ARCHIVE_BYTES + 1)
    if len(snapshot) > MAX_ARCHIVE_BYTES:
        raise ImportProblem('ARCHIVE_MISSING_OR_TOO_LARGE')
    return snapshot  # Immutable bytes, shared by validation and write iteration.


def previous_redactions(manifest):
    value = manifest.get('redactions', {})
    labels = {label for label, _ in SECRET_PATTERNS}
    if not isinstance(value, dict) or any(label not in labels or type(count) is not int or count < 0 or count > 1000000000 for label, count in value.items()):
        raise ImportProblem('INVALID_REDACTION_METADATA')
    return dict(value)


def preflight_snapshot(snapshot):
    archive_hash = sha256(snapshot)
    summary = {'schema': SCHEMA, 'policy': POLICY, 'archive_sha256': archive_hash,
               'status': 'PREFLIGHT', 'documents': 0, 'content_bytes': 0, 'max_document_bytes': 0,
               'additional_redactions': {}, 'source_original_unchanged': True,
               'writes': 0, 'model_calls': 0, 'semantic_approval': False}
    redactions = Counter()
    titles_by_content = {}
    duplicate_sources = 0
    with zipfile.ZipFile(io.BytesIO(snapshot)) as archive:
        manifest, members = selected_members(archive)
        declared_redactions = previous_redactions(manifest)
        core_count = 0
        for index, name, _, item in records(archive, members):
            if name == 'pamiec-podstawowa.jsonl':
                core_count += 1
                if manifest.get('core_content_sha256') != sha256(item['content']):
                    raise ImportProblem('CORE_CONTENT_HASH_MISMATCH')
            payload, additions = prepared_record(item, archive_hash, 'preflight-only', index)
            content_hash = sha256(payload['content'])
            title_and_pin = (sha256(payload['title']), payload['pinned'])
            if content_hash in titles_by_content:
                duplicate_sources += 1
                if titles_by_content[content_hash] != title_and_pin:
                    # The backend intentionally deduplicates content across sources.
                    # Do not silently discard a distinct source title/pin, or discover
                    # the mismatch halfway through an otherwise valid archive.
                    raise ImportProblem('AMBIGUOUS_DUPLICATE_SOURCE_METADATA')
            titles_by_content[content_hash] = title_and_pin
            redactions.update(additions)
            count = len(item['content'].encode('utf-8'))
            summary['documents'] += 1
            summary['content_bytes'] += count
            summary['max_document_bytes'] = max(summary['max_document_bytes'], count)
        expected = manifest.get('statistics', {}).get('documents')
        if type(expected) is not int or type(manifest.get('core_documents')) is not int or core_count != manifest.get('core_documents') or summary['documents'] != expected + core_count:
            raise ImportProblem('DOCUMENT_COUNT_MISMATCH')
        summary['batch_files'] = len(manifest['batch_files'])
        summary['core_documents'] = core_count
        summary['additional_redactions'] = dict(redactions)
        summary['declared_previous_redactions'] = declared_redactions
        summary['identical_source_duplicates'] = duplicate_sources
    summary['status'] = 'PREFLIGHT_PASS_NOT_IMPORTED'
    return summary


def preflight(path: Path):
    return preflight_snapshot(archive_snapshot(path))


def private_environment(path: Path):
    values = {}
    for raw in path.read_text(encoding='utf-8-sig').splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if '=' not in line:
            raise ImportProblem('INVALID_PRIVATE_ENV')
        key, value = line.split('=', 1)
        key, value = key.strip(), value.strip()
        if key in values:
            raise ImportProblem('DUPLICATE_PRIVATE_ENV_KEY')
        if value.startswith('"'):
            value = parse_json(value)
        elif value.startswith("'") and value.endswith("'"):
            value = value[1:-1]
        if not isinstance(value, str) or '\r' in value or '\n' in value:
            raise ImportProblem('INVALID_PRIVATE_ENV_VALUE')
        values[key] = value
    return values


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class BrainClient:
    def __init__(self, env, project):
        self.base = env.get('NEUROSA_API_URL', '').rstrip('/')
        parsed = urllib.parse.urlsplit(self.base)
        if parsed.scheme != 'http' or parsed.hostname not in ('127.0.0.1', 'localhost', '::1') or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/api/v1'):
            raise ImportProblem('LOCAL_LOOPBACK_API_REQUIRED')
        if self.base.endswith('/api/v1'):
            self.base = self.base[:-7]
        self.token, self.brain = env.get('NEUROSA_API_TOKEN', ''), env.get('NEUROSA_BRAIN_ID', '')
        if not self.token or not self.brain or env.get('NEUROSA_PROJECT_ID') != project:
            raise ImportProblem('EXPLICIT_MATCHING_PROJECT_CREDENTIAL_REQUIRED')
        if any(c in self.token + self.brain for c in '\r\n'):
            raise ImportProblem('INVALID_CREDENTIAL_HEADER')
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        self.last_requests = {}
        self.rate_retries = 0

    def wait(self, seconds, reason):
        deadline = time.monotonic() + seconds
        next_notice = time.monotonic()
        while time.monotonic() < deadline:
            if seconds >= 10 and time.monotonic() >= next_notice:
                print(json.dumps({'status': 'WAITING', 'reason': reason, 'remaining_seconds': round(deadline - time.monotonic())}), file=sys.stderr, flush=True)
                next_notice = time.monotonic() + 15
            time.sleep(min(1, max(0, deadline - time.monotonic())))

    def request(self, route, payload=None):
        body = None if payload is None else json.dumps(payload, ensure_ascii=False).encode('utf-8')
        request = urllib.request.Request(self.base + '/api/v1/' + route, data=body,
            headers={'authorization': 'Bearer ' + self.token, 'x-neurosa-brain-id': self.brain,
                     'content-type': 'application/json', 'accept': 'application/json'})
        key = (request.get_method(), urllib.parse.urlsplit(route).path)
        for attempt in range(MAX_RATE_RETRIES + 1):
            previous = self.last_requests.get(key)
            if previous is not None:
                self.wait(max(0, MIN_REQUEST_INTERVAL - (time.monotonic() - previous)), 'ROUTE_PACING')
            self.last_requests[key] = time.monotonic()
            try:
                with self.opener.open(request, timeout=30) as response:
                    raw = response.read(MAX_RESPONSE_BYTES + 1)
                    if len(raw) > MAX_RESPONSE_BYTES:
                        raise ImportProblem('UPSTREAM_RESPONSE_TOO_LARGE')
                    if response.headers.get_content_type() != 'application/json':
                        raise ImportProblem('UPSTREAM_NOT_JSON')
                    return parse_json(raw)
            except urllib.error.HTTPError as error:
                status = error.code
                error.close()
                if status == 429:
                    if attempt >= MAX_RATE_RETRIES:
                        raise ImportProblem('BRAIN_HTTP_429_RETRY_EXHAUSTED') from None
                    self.rate_retries += 1
                    self.wait(RATE_RETRY_SECONDS, 'BRAIN_RATE_LIMIT')
                    continue
                raise ImportProblem('BRAIN_HTTP_' + str(status)) from None
            except (urllib.error.URLError, TimeoutError, OSError):
                raise ImportProblem('BRAIN_CONNECTION_FAILED') from None
        raise ImportProblem('BRAIN_RETRY_EXHAUSTED')


def write_report(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(prefix=path.name + '.', dir=path.parent)
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.write('\n'); stream.flush(); os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def resume_receipts(path, summary, brain, project):
    if not path.exists():
        return []
    with path.open('rb') as stream:
        raw = stream.read(MAX_REPORT_BYTES + 1)
    if len(raw) > MAX_REPORT_BYTES:
        raise ImportProblem('RESUME_REPORT_TOO_LARGE')
    prior = parse_json(raw)
    expected = {'schema': SCHEMA, 'policy': POLICY, 'archive_sha256': summary['archive_sha256'],
                'brain_id': brain, 'project_id': project, 'documents': summary['documents']}
    if not isinstance(prior, dict) or any(prior.get(key) != value for key, value in expected.items()):
        raise ImportProblem('RESUME_IDENTITY_MISMATCH')
    receipts = prior.get('receipts')
    if not isinstance(receipts, list) or len(receipts) > summary['documents']:
        raise ImportProblem('INVALID_RESUME_RECEIPTS')
    for index, receipt in enumerate(receipts, start=1):
        if not isinstance(receipt, dict) or receipt.get('record') != index or type(receipt.get('revision')) is not int or receipt['revision'] < 1:
            raise ImportProblem('INVALID_RESUME_RECEIPT')
        if not isinstance(receipt.get('document_id'), str) or not re.fullmatch(r'[A-Za-z0-9_.:-]{1,200}', receipt['document_id']):
            raise ImportProblem('INVALID_RESUME_DOCUMENT_ID')
    return receipts


def verify_readback(client, document_id, revision, payload):
    document = client.request('documents/' + urllib.parse.quote(document_id, safe=''))
    expected_hash = sha256(payload['content'])
    # Content deduplication can preserve an existing document's different pin.
    # Verify the exact boolean on new imports and resumed canonical reads alike.
    if not isinstance(document, dict) or document.get('documentId') != document_id or document.get('contentHash') != expected_hash or not isinstance(document.get('content'), str) or sha256(document['content']) != expected_hash or document['content'] != payload['content'] or document.get('revision') != revision or document.get('title') != payload['title'] or document.get('pinned') is not payload['pinned'] or document.get('deletedAt') is not None or document.get('archived') is True:
        raise ImportProblem('CANONICAL_READBACK_MISMATCH')
    return document


def apply_archive(path, env, project, report_path, summary=None):
    # Complete validation before the first network call/write.
    if report_path.resolve() == path.resolve():
        raise ImportProblem('REPORT_MUST_NOT_REPLACE_INPUT')
    snapshot = archive_snapshot(path)
    checked = preflight_snapshot(snapshot)
    if summary is not None and checked['archive_sha256'] != summary.get('archive_sha256'):
        raise ImportProblem('ARCHIVE_CHANGED_AFTER_PREFLIGHT')
    summary = checked
    if not project or project != project.strip() or len(project.encode('utf-16-le')) // 2 > 200:
        raise ImportProblem('INVALID_TARGET_PROJECT')
    client = BrainClient(env, project)
    prior = resume_receipts(report_path, summary, client.brain, project)
    status = client.request('brain/status')
    if status.get('brainId') != client.brain or status.get('ledgerValid') is not True:
        raise ImportProblem('BRAIN_IDENTITY_OR_LEDGER_REJECTED')
    result = dict(summary, status='IMPORT_IN_PROGRESS', project_id=project, brain_id=client.brain,
                  accepted=0, deduplicated=0, resumed_verified=0, rate_limit_retries=0,
                  receipts=[], persistence_after_restart='NOT_TESTED',
                  input_snapshot_verified=True, rate_limit_interval_seconds=MIN_REQUEST_INTERVAL)
    write_report(report_path, result)
    try:
        with zipfile.ZipFile(io.BytesIO(snapshot)) as archive:
            _, members = selected_members(archive)
            for index, _, _, item in records(archive, members):
                payload, _ = prepared_record(item, summary['archive_sha256'], project, index)
                expected_hash = sha256(payload['content'])
                resumed = index <= len(prior)
                if resumed:
                    receipt = prior[index - 1]
                    if receipt.get('original_content_sha256') != sha256(item['content']) or receipt.get('stored_content_sha256') != expected_hash or receipt.get('source_id') != payload['source']['id']:
                        raise ImportProblem('RESUME_RECORD_MISMATCH')
                    document_id, revision = receipt['document_id'], receipt['revision']
                    source = client.request('brain/source?' + urllib.parse.urlencode({'projectId': project, 'type': payload['source']['type'], 'id': payload['source']['id']}))
                    if source.get('projectId') != project or source.get('source') != {'type': payload['source']['type'], 'id': payload['source']['id']} or source.get('documentId') != document_id or source.get('revision') != revision or source.get('contentHash') != expected_hash:
                        raise ImportProblem('RESUME_SOURCE_MISMATCH')
                    deduplicated = False
                else:
                    answer = client.request('brain/observe', payload)
                    receipt = answer.get('document', {})
                    document_id, revision = receipt.get('documentId'), receipt.get('revision')
                    if not isinstance(document_id, str) or not document_id or type(revision) is not int or receipt.get('contentHash') != expected_hash:
                        raise ImportProblem('CANONICAL_RECEIPT_MISMATCH')
                    deduplicated = answer.get('deduplicated') is True
                document = verify_readback(client, document_id, revision, payload)
                result['accepted'] += 1
                result['writes'] += not resumed and not deduplicated
                result['deduplicated'] += deduplicated
                result['resumed_verified'] += resumed
                result['rate_limit_retries'] = client.rate_retries
                result['receipts'].append({'record': index, 'original_content_sha256': sha256(item['content']),
                    'stored_content_sha256': expected_hash, 'document_id': document_id,
                    'source_id': payload['source']['id'], 'revision': document['revision'],
                    'deduplicated': deduplicated, 'resumed_readback': resumed})
                if index % 20 == 0:
                    write_report(report_path, result)
                    print(json.dumps({'status': 'IMPORT_IN_PROGRESS', 'accepted': result['accepted'], 'documents': result['documents'], 'writes': result['writes'], 'resumed_verified': result['resumed_verified']}), file=sys.stderr, flush=True)
        final_status = client.request('brain/status')
        if final_status.get('brainId') != client.brain or final_status.get('ledgerValid') is not True:
            raise ImportProblem('FINAL_LEDGER_REJECTED')
        if result['accepted'] != result['documents']:
            raise ImportProblem('INCOMPLETE_IMPORT')
        try:
            result['source_original_unchanged'] = sha256(archive_snapshot(path)) == summary['archive_sha256']
        except (OSError, ImportProblem):
            result['source_original_unchanged'] = False
        result['status'] = 'VERIFIED_LOCAL_WRITE_READBACK'
    except ImportProblem as error:
        result['status'] = 'PARTIAL_OR_FAILED'
        result['error_code'] = str(error)
        result['rate_limit_retries'] = client.rate_retries
        write_report(report_path, result)
        raise
    write_report(report_path, result)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--env-file', type=Path)
    parser.add_argument('--project-id')
    args = parser.parse_args(argv)
    try:
        if args.report.resolve() == args.archive.resolve() or (args.env_file and args.report.resolve() == args.env_file.resolve()):
            raise ImportProblem('REPORT_MUST_NOT_REPLACE_INPUT')
        result = preflight(args.archive)
        if args.apply:
            if not args.env_file or not args.project_id:
                raise ImportProblem('APPLY_REQUIRES_PRIVATE_ENV_AND_PROJECT')
            result = apply_archive(args.archive, private_environment(args.env_file), args.project_id, args.report, result)
        else:
            write_report(args.report, result)
        print(json.dumps({key: value for key, value in result.items() if key != 'receipts'}, ensure_ascii=False))
        return 0
    except (ImportProblem, zipfile.BadZipFile, KeyError, OSError, UnicodeError) as error:
        code = str(error) if isinstance(error, ImportProblem) else type(error).__name__.upper()
        print(json.dumps({'status': 'FAIL', 'error_code': code, 'private_content_logged': False}))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
