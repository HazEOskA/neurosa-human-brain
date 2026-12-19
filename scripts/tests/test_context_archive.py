import hashlib
import importlib.util
import contextlib
import io
import json
import os
import queue
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
from unittest import mock
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('archive_import', ROOT / 'scripts/import_context_archive.py')
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


def make_archive(path, content=None, corrupt=None, title=None, redactions=None):
    core = {'title': 'SYNTHETIC_ARCHIVE_N8 core', 'content': 'SYNTHETIC_ARCHIVE_N8 context core.',
            'kind': 'observation', 'pinned': True,
            'source': {'type': 'CHAT_EXPORT', 'id': 'synthetic-core', 'version': '1'}}
    docs = [
        {'title': 'SYNTHETIC_ARCHIVE_N8 old', 'content': 'SYNTHETIC_ARCHIVE_N8 old city: Kraków.',
         'kind': 'observation', 'source': {'type': 'CHAT_EXPORT', 'id': 'synthetic-old', 'version': '1'}},
        {'title': 'SYNTHETIC_ARCHIVE_N8 correction', 'content': content or 'SYNTHETIC_ARCHIVE_N8 correction: Gdańsk. Example secret sk-proj-' + 'Z' * 40,
         'kind': 'observation', 'source': {'type': 'CHAT_EXPORT', 'id': 'synthetic-correction', 'version': '1'}},
    ]
    if corrupt == 'kind':
        docs[0]['kind'] = 'decision'
    if title is not None:
        docs[1]['title'] = title
    batch = ''.join(json.dumps(item, ensure_ascii=False) + '\n' for item in docs).encode('utf-8')
    manifest = {'core_documents': 1, 'core_content_sha256': importer.sha256(core['content']),
                'statistics': {'documents': 2}, 'redactions': {} if redactions is None else redactions,
                'batch_files': [{'path': 'partie/test.jsonl', 'bytes': len(batch), 'sha256': importer.sha256(batch)}]}
    if corrupt == 'hash':
        manifest['batch_files'][0]['sha256'] = '0' * 64
    elif corrupt == 'core':
        manifest['core_content_sha256'] = '0' * 64
    elif corrupt == 'count':
        manifest['statistics']['documents'] = 7
    elif corrupt == 'unsafe':
        manifest['batch_files'][0]['path'] = '../test.jsonl'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr('manifest.json', json.dumps(manifest))
        archive.writestr('pamiec-podstawowa.jsonl', json.dumps(core, ensure_ascii=False) + '\n')
        archive.writestr('partie/test.jsonl', batch)
    return docs


class ArchiveFunctionTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='n8-archive-unit-')
        self.path = Path(self.temporary.name) / 'fixture.zip'

    def tearDown(self):
        self.temporary.cleanup()

    def test_preflight_validates_every_record_and_preserves_input(self):
        make_archive(self.path)
        before = self.path.read_bytes()
        result = importer.preflight(self.path)
        self.assertEqual(result['documents'], 3)
        self.assertEqual(result['status'], 'PREFLIGHT_PASS_NOT_IMPORTED')
        self.assertEqual(result['additional_redactions']['provider_key'], 1)
        self.assertEqual(result['writes'], 0)
        self.assertEqual(self.path.read_bytes(), before)

    def test_corrupt_hash_core_count_kind_and_path_rejected(self):
        expected = {'hash': 'BATCH_HASH_MISMATCH', 'core': 'CORE_CONTENT_HASH_MISMATCH',
                    'count': 'DOCUMENT_COUNT_MISMATCH', 'kind': 'ONLY_HISTORY_OBSERVATIONS_ALLOWED',
                    'unsafe': 'UNSAFE_ARCHIVE_MEMBER'}
        for corruption, code in expected.items():
            with self.subTest(corruption=corruption):
                make_archive(self.path, corrupt=corruption)
                with self.assertRaisesRegex(importer.ImportProblem, '^' + code + '$'):
                    importer.preflight(self.path)

    def test_oversize_document_is_not_silently_truncated(self):
        make_archive(self.path, content='x' * (importer.MAX_DOCUMENT_BYTES + 1))
        with self.assertRaisesRegex(importer.ImportProblem, 'DOCUMENT_TOO_LARGE'):
            importer.preflight(self.path)

    def test_duplicate_json_key_is_not_silently_overwritten(self):
        with self.assertRaisesRegex(importer.ImportProblem, 'DUPLICATE_JSON_KEY'):
            importer.parse_json('{"content":"a","content":"b"}')

    def test_title_bound_matches_api_utf16_and_trimming(self):
        make_archive(self.path, title='😀' * 251)
        with self.assertRaisesRegex(importer.ImportProblem, 'INVALID_RECORD_TITLE'):
            importer.preflight(self.path)
        docs = make_archive(self.path, title='  ' + '😀' * 250 + '  ')
        self.assertEqual(importer.preflight(self.path)['documents'], 3)
        payload, _ = importer.prepared_record(docs[1], 'archive', 'project', 3)
        self.assertEqual(payload['title'], '😀' * 250)

    def test_equal_content_with_distinct_title_is_rejected_before_writes(self):
        docs = make_archive(self.path)
        make_archive(self.path, content=docs[0]['content'])
        with self.assertRaisesRegex(importer.ImportProblem, '^AMBIGUOUS_DUPLICATE_SOURCE_METADATA$'):
            importer.preflight(self.path)
        make_archive(self.path, content=docs[0]['content'], title=docs[0]['title'])
        self.assertEqual(importer.preflight(self.path)['identical_source_duplicates'], 1)

    def test_manifest_redactions_accept_only_known_count_metadata(self):
        for value in [{'provider_key': 'PRIVATE_SYNTHETIC_MARKER'}, {'PRIVATE_SYNTHETIC_MARKER': 2}, {'bearer': True}, {'bearer': -1}, ['PRIVATE_SYNTHETIC_MARKER']]:
            with self.subTest(value_type=type(value).__name__):
                make_archive(self.path, redactions=value)
                with self.assertRaisesRegex(importer.ImportProblem, '^INVALID_REDACTION_METADATA$'):
                    importer.preflight(self.path)
        make_archive(self.path, redactions={'bearer': 3})
        self.assertEqual(importer.preflight(self.path)['declared_previous_redactions'], {'bearer': 3})

    def test_json_and_shell_assignment_secret_redaction(self):
        for value in ['{"access_token":"SYNTHETIC_TOKEN_VALUE_0123456789"}', "password='SYNTHETIC_TOKEN_VALUE_0123456789'", 'api_key = SYNTHETIC_TOKEN_VALUE_0123456789']:
            redacted, counts = importer.redact(value)
            self.assertNotIn('SYNTHETIC_TOKEN_VALUE', redacted)
            self.assertEqual(counts['secret_assignment'], 1)
        redacted, _ = importer.redact('{"access_token":"SYNTHETIC_TOKEN_VALUE_0123456789"}')
        self.assertEqual(json.loads(redacted)['access_token'], '[REDACTED_SECRET]')

    def test_rate_retry_is_bounded_and_preserves_exact_payload(self):
        """Function-only clock/transport injection; real limit proof is separate."""
        env = {'NEUROSA_API_URL': 'http://127.0.0.1:8644', 'NEUROSA_API_TOKEN': 'synthetic', 'NEUROSA_BRAIN_ID': 'OsaBrain', 'NEUROSA_PROJECT_ID': 'project-a'}
        client = importer.BrainClient(env, 'project-a')
        requests, waits = [], []
        class Limited:
            def open(self, request, timeout):
                requests.append(request.data)
                raise importer.urllib.error.HTTPError(request.full_url, 429, 'synthetic', {}, io.BytesIO())
        client.opener = Limited()
        fake_now = [1000.0]
        def wait(seconds, reason):
            waits.append((seconds, reason)); fake_now[0] += seconds
        client.wait = wait
        with mock.patch.object(importer.time, 'monotonic', side_effect=lambda: fake_now[0]):
            with self.assertRaisesRegex(importer.ImportProblem, 'BRAIN_HTTP_429_RETRY_EXHAUSTED'):
                client.request('brain/observe', {'content': 'same payload'})
        self.assertEqual(len(requests), importer.MAX_RATE_RETRIES + 1)
        self.assertEqual(len(set(requests)), 1)
        self.assertEqual([seconds for seconds, reason in waits if reason == 'BRAIN_RATE_LIMIT'], [61, 61, 61])

    def test_route_pacing_counts_source_queries_as_one_route(self):
        """Function-only test of the scheduler; no HTTP integration claim."""
        env = {'NEUROSA_API_URL': 'http://127.0.0.1:8644', 'NEUROSA_API_TOKEN': 'synthetic', 'NEUROSA_BRAIN_ID': 'OsaBrain', 'NEUROSA_PROJECT_ID': 'project-a'}
        client = importer.BrainClient(env, 'project-a')
        class Response(io.BytesIO):
            headers = type('Headers', (), {'get_content_type': lambda self: 'application/json'})()
        client.opener = type('Success', (), {'open': lambda self, request, timeout: Response(b'{}')})()
        waits = []; now = [1000.0]
        def wait(seconds, reason):
            waits.append(seconds); now[0] += seconds
        client.wait = wait
        with mock.patch.object(importer.time, 'monotonic', side_effect=lambda: now[0]):
            client.request('brain/source?id=one')
            client.request('brain/source?id=two')
        self.assertEqual(waits, [importer.MIN_REQUEST_INTERVAL])

    def test_remote_origin_and_wrong_project_are_rejected(self):
        for origin in ['https://example.com', 'http://localhost.example.com', 'http://user:pass@127.0.0.1', 'http://127.0.0.1?x=y']:
            with self.subTest(origin=origin), self.assertRaisesRegex(importer.ImportProblem, 'LOCAL_LOOPBACK'):
                importer.BrainClient({'NEUROSA_API_URL': origin}, 'project-a')
        with self.assertRaisesRegex(importer.ImportProblem, 'EXPLICIT_MATCHING_PROJECT'):
            importer.BrainClient({'NEUROSA_API_URL': 'http://127.0.0.1:8644', 'NEUROSA_API_TOKEN': 'synthetic', 'NEUROSA_BRAIN_ID': 'OsaBrain', 'NEUROSA_PROJECT_ID': 'wrong'}, 'project-a')

    def test_redaction_and_source_identity_are_deterministic_project_bound(self):
        item = make_archive(self.path)[1]
        a, counts = importer.prepared_record(item, 'archive', 'project-a', 3)
        b, _ = importer.prepared_record(item, 'archive', 'project-a', 3)
        other, _ = importer.prepared_record(item, 'archive', 'project-b', 3)
        self.assertEqual(a, b)
        self.assertNotEqual(a['source']['id'], other['source']['id'])
        self.assertNotIn('sk-proj-', a['content'])
        self.assertEqual(a['kind'], 'observation')
        self.assertEqual(a['expectedRevision'], 0)
        self.assertIsNone(a['expectedSourceDocumentId'])
        self.assertEqual(counts['provider_key'], 1)

    def test_env_is_data_not_shell_and_duplicate_names_fail(self):
        path = self.path.with_suffix('.env')
        path.write_text('NEUROSA_API_TOKEN=$(echo_should_not_execute)\nNEUROSA_PROJECT_ID=project-a\n')
        self.assertEqual(importer.private_environment(path)['NEUROSA_API_TOKEN'], '$(echo_should_not_execute)')
        path.write_text('KEY=1\nKEY=2\n')
        with self.assertRaisesRegex(importer.ImportProblem, 'DUPLICATE_PRIVATE_ENV_KEY'):
            importer.private_environment(path)

    def test_report_cannot_replace_archive_or_credential_file(self):
        make_archive(self.path)
        original = self.path.read_bytes()
        with contextlib.redirect_stdout(io.StringIO()) as output:
            code = importer.main(['--archive', str(self.path), '--report', str(self.path)])
        self.assertEqual(code, 1)
        self.assertIn('REPORT_MUST_NOT_REPLACE_INPUT', output.getvalue())
        self.assertEqual(self.path.read_bytes(), original)
        env = self.path.with_suffix('.env'); env.write_text('NEUROSA_API_TOKEN=synthetic-only\n')
        with contextlib.redirect_stdout(io.StringIO()):
            code = importer.main(['--archive', str(self.path), '--report', str(env), '--env-file', str(env)])
        self.assertEqual(code, 1)
        self.assertEqual(env.read_text(), 'NEUROSA_API_TOKEN=synthetic-only\n')


class ArchiveRealHttpSqliteTest(unittest.TestCase):
    """No HTTP mock: the actual candidate Brain API runs in a child process."""
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='n8-archive-real-')
        self.directory = Path(self.temp.name)
        self.archive = self.directory / 'synthetic.zip'
        make_archive(self.archive)
        self.writer = secrets.token_hex(32)
        self.reader = secrets.token_hex(32)
        self.foreign = secrets.token_hex(32)
        credentials = [
            {'token': self.writer, 'agentId': 'n8-archive-writer', 'scopes': ['brain:read', 'memory:read', 'memory:write'], 'projectAccess': [{'projectId': 'n8-archive', 'read': True, 'write': True}]},
            {'token': self.reader, 'agentId': 'n8-archive-reader', 'scopes': ['brain:read', 'memory:read'], 'projectAccess': [{'projectId': 'n8-archive', 'read': True, 'write': False}]},
            {'token': self.foreign, 'agentId': 'n8-other-reader', 'scopes': ['brain:read', 'memory:read'], 'projectAccess': [{'projectId': 'other-project', 'read': True, 'write': False}]},
        ]
        credential_file = self.directory / 'credentials.json'
        credential_file.write_text(json.dumps(credentials)); credential_file.chmod(0o600)
        self.env = {key: value for key, value in os.environ.items() if key in ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'TMP', 'TEMP', 'TMPDIR']}
        self.env.update({'NODE_ENV': 'test', 'NEUROSA_CREDENTIALS_FILE': str(credential_file),
                         'NEUROSA_DATABASE_PATH': str(self.directory / 'brain.db'),
                         'NEUROSA_BRAIN_SOURCE': str(ROOT / 'examples/minimal-brain/brain.nsa'),
                         'NEUROSA_API_HOST': '127.0.0.1', 'NEUROSA_API_PORT': '0', 'NEUROSA_ALLOW_REMOTE': 'false'})
        self.node = shutil.which('node')
        self.assertIsNotNone(self.node, 'Node 24 is required for real integration')
        self.loader = subprocess.check_output([self.node, '-p', "require.resolve('tsx')"], cwd=ROOT, text=True).strip()
        self.process = None
        self.start_api()

    def start_api(self):
        self.process = subprocess.Popen([self.node, '--import', Path(self.loader).as_uri(), str(ROOT / 'apps/brain-api/src/server.ts')], cwd=ROOT, env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        messages = queue.Queue()
        self.logs = []
        def capture(process):
            for line in process.stdout:
                self.logs.append(line); messages.put(line)
        threading.Thread(target=capture, args=(self.process,), daemon=True).start()
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                self.fail('Candidate API exited before startup; no private logs emitted')
            try:
                line = messages.get(timeout=0.1)
            except queue.Empty:
                continue
            match = re.search(r'Brain API nasłuchuje: (http://127\.0\.0\.1:\d+)', line)
            if match:
                self.origin = match.group(1)
                return
        self.fail('Candidate API startup timeout')

    def stop_api(self):
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill(); self.process.wait(); self.fail('API did not shut down gracefully')
        for token in [self.writer, self.reader, self.foreign]:
            self.assertNotIn(token, ''.join(self.logs), 'Credential leaked in API log')
        if self.process:
            self.process.stdout.close()
        self.process = None

    def tearDown(self):
        self.stop_api()
        self.temp.cleanup()

    def connection(self, token, project='n8-archive'):
        return {'NEUROSA_API_URL': self.origin, 'NEUROSA_API_TOKEN': token,
                'NEUROSA_BRAIN_ID': 'OsaBrain', 'NEUROSA_PROJECT_ID': project}

    def test_real_import_readback_retry_restart_and_denials(self):
        original_hash = importer.sha256(self.archive.read_bytes())
        first = importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', self.directory / 'first.json')
        self.assertEqual(first['status'], 'VERIFIED_LOCAL_WRITE_READBACK')
        self.assertEqual(first['accepted'], 3)
        self.assertEqual(first['writes'], 3)
        resumed = importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', self.directory / 'first.json')
        self.assertEqual(resumed['writes'], 0)
        self.assertEqual(resumed['resumed_verified'], 3)
        self.assertEqual(resumed['deduplicated'], 0)
        partial = dict(first, status='PARTIAL_OR_FAILED', receipts=first['receipts'][:1])
        importer.write_report(self.directory / 'partial.json', partial)
        continuation = importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', self.directory / 'partial.json')
        self.assertEqual(continuation['resumed_verified'], 1)
        self.assertEqual(continuation['deduplicated'], 2)
        self.assertEqual(continuation['writes'], 0)
        retry = importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', self.directory / 'retry.json')
        self.assertEqual(retry['writes'], 0)
        self.assertEqual(retry['deduplicated'], 3)
        reader = importer.BrainClient(self.connection(self.reader), 'n8-archive')
        history = reader.request('brain/recall', {'projectId': 'n8-archive', 'mode': 'HISTORY', 'query': 'SYNTHETIC_ARCHIVE_N8', 'includeCore': True, 'maxChars': 64000})
        self.assertEqual(len(history['references']), 3)
        self.assertIn('Gdańsk', history['text'])
        self.assertNotIn('sk-proj-', history['text'])
        for mode in ['CURRENT', 'ACTIONABLE']:
            result = reader.request('brain/recall', {'projectId': 'n8-archive', 'mode': mode, 'scope': 'ALL_ACTIONS', 'query': 'SYNTHETIC_ARCHIVE_N8'})
            self.assertEqual(result['references'], [])
        with self.assertRaisesRegex(importer.ImportProblem, 'BRAIN_HTTP_403'):
            importer.apply_archive(self.archive, self.connection(self.reader), 'n8-archive', self.directory / 'reader-denied.json')
        denied = json.loads((self.directory / 'reader-denied.json').read_text())
        self.assertEqual(denied['accepted'], 0)
        foreign = importer.BrainClient(self.connection(self.foreign, 'other-project'), 'other-project')
        with self.assertRaisesRegex(importer.ImportProblem, 'BRAIN_HTTP_403'):
            foreign.request('documents/' + first['receipts'][0]['document_id'])
        self.assertEqual(importer.sha256(self.archive.read_bytes()), original_hash)
        self.stop_api(); self.start_api()
        reader = importer.BrainClient(self.connection(self.reader), 'n8-archive')
        for receipt in first['receipts']:
            document = reader.request('documents/' + receipt['document_id'])
            self.assertEqual(document['contentHash'], receipt['stored_content_sha256'])
            self.assertEqual(document['revision'], receipt['revision'])
        persisted = reader.request('brain/recall', {'projectId': 'n8-archive', 'mode': 'HISTORY', 'query': 'SYNTHETIC_ARCHIVE_N8', 'includeCore': True, 'maxChars': 64000})
        self.assertEqual(len(persisted['references']), 3)

    def test_path_replacement_during_status_cannot_change_imported_snapshot(self):
        original_hash = importer.sha256(self.archive.read_bytes())
        request = importer.BrainClient.request
        replaced = [False]
        def replace_after_status(client, route, payload=None):
            result = request(client, route, payload)
            if route == 'brain/status' and not replaced[0]:
                replaced[0] = True
                make_archive(self.archive, content='SYNTHETIC_REPLACEMENT_MUST_NOT_BE_IMPORTED')
            return result
        with mock.patch.object(importer.BrainClient, 'request', new=replace_after_status):
            result = importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', self.directory / 'replacement.json')
        self.assertEqual(result['archive_sha256'], original_hash)
        self.assertFalse(result['source_original_unchanged'])
        self.assertTrue(result['input_snapshot_verified'])
        reader = importer.BrainClient(self.connection(self.reader), 'n8-archive')
        document = reader.request('documents/' + result['receipts'][-1]['document_id'])
        self.assertIn('Gdańsk', document['content'])
        self.assertNotIn('SYNTHETIC_REPLACEMENT', document['content'])

    def test_existing_opposite_pin_is_not_verified_after_content_deduplication(self):
        client = importer.BrainClient(self.connection(self.writer), 'n8-archive')
        seeded = client.request('brain/observe', {
            'projectId': 'n8-archive', 'title': 'SYNTHETIC_ARCHIVE_N8 core',
            'content': 'SYNTHETIC_ARCHIVE_N8 context core.',
            'kind': 'observation', 'pinned': False,
        })
        report = self.directory / 'pin-conflict.json'
        # The archive requests pinned=True for identical core content/title.
        # Server deduplication may retain the existing false flag; readback
        # must not certify that as a fully matching import or overwrite it.
        with self.assertRaisesRegex(importer.ImportProblem, '^CANONICAL_READBACK_MISMATCH$'):
            importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', report)
        result = json.loads(report.read_text())
        self.assertEqual(result['status'], 'PARTIAL_OR_FAILED')
        self.assertEqual(result['accepted'], 0)
        self.assertEqual(result['receipts'], [])
        document = client.request('documents/' + seeded['document']['documentId'])
        self.assertIs(document['pinned'], False)
        self.assertEqual(document['contentHash'], seeded['document']['contentHash'])

    def test_resume_rejects_wrong_identity_forged_hash_and_source(self):
        result = importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', self.directory / 'original.json')
        cases = [('project_id', 'wrong', 'RESUME_IDENTITY_MISMATCH'), ('stored_content_sha256', '0' * 64, 'RESUME_RECORD_MISMATCH'), ('document_id', result['receipts'][1]['document_id'], 'RESUME_SOURCE_MISMATCH')]
        for key, value, code in cases:
            forged = json.loads(json.dumps(result))
            if key == 'project_id':
                forged[key] = value
            else:
                forged['receipts'][0][key] = value
            report = self.directory / (key + '.json')
            importer.write_report(report, forged)
            with self.subTest(key=key), self.assertRaisesRegex(importer.ImportProblem, '^' + code + '$'):
                importer.apply_archive(self.archive, self.connection(self.writer), 'n8-archive', report)


if __name__ == '__main__':
    unittest.main(verbosity=2)
