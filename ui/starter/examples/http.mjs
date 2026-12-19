import { ReadOnlyBrain } from '../src/client.mjs';
import { configFromEnv, publicError } from '../src/config.mjs';

try {
  const config = configFromEnv();
  const brain = new ReadOnlyBrain(config);
  const status = await brain.status();
  const context = await brain.recall(process.env.NEUROSA_QUERY ?? 'NeurOSA demo');
  // Deliberately show validated memory and references for this local example.
  // Do not redirect this output to a public log or send it to a model implicitly.
  console.log(JSON.stringify({ readOnly: true, profile: config.profile, status, context }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ result: 'FAIL', error: publicError(error) }));
  process.exitCode = 1;
}
