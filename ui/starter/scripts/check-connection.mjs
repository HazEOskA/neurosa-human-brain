import { ReadOnlyBrain } from '../src/client.mjs';
import { configFromEnv, ConnectError, publicError } from '../src/config.mjs';

try {
  const config = configFromEnv();
  const brain = new ReadOnlyBrain(config);
  const status = await brain.status();
  const query = process.env.NEUROSA_QUERY ?? 'NeurOSA demo';
  const context = await brain.recall(query);
  const marker = process.env.NEUROSA_EXPECTED_MARKER;
  if (marker && (!context.text.includes(marker) || context.references.length === 0))
    throw new ConnectError('DEMO_ASSERTION', 'The expected marker and provenance were not retrieved.');
  // A read probe cannot prove absence of database writes or token scope by itself.
  // Destructive negative checks run only inside tests' disposable real fixtures.
  console.log(JSON.stringify({
    result: 'PASS', evidenceType: 'REAL_CONFIGURED_LOCAL_HTTP_READ',
    baseUrl: config.baseUrl, profile: config.profile,
    brainId: status.brainId, ledgerValid: context.ledgerValid,
    referenceCount: context.references.length, returnedCharacters: context.text.length,
    truncated: context.truncated, markerCheck: marker ? 'PASS' : 'NOT_REQUESTED',
    writeProbe: 'NOT_PERFORMED', databaseImmutability: 'NOT_OBSERVED_BY_READ_PROBE',
    providerAccountIntegration: 'UNKNOWN',
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ result: 'FAIL', error: publicError(error) }));
  process.exitCode = 1;
}
