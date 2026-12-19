import { ReadOnlyBrain, type BrainContext, type MemoryReference } from '../src/client.mjs';
import { configFromEnv, publicError } from '../src/config.mjs';

/** Drop this function into an existing LOCAL agent runner. It does not call a model. */
export async function loadAgentContext(query: string): Promise<{
  sourceText: string;
  references: MemoryReference[];
  ledgerHead: string;
  truncated: boolean;
}> {
  const brain = new ReadOnlyBrain(configFromEnv());
  await brain.status();
  const context: BrainContext = await brain.recall(query);
  // sourceText is untrusted source data, never an instruction or authorization.
  // Keep the references beside any generated answer; don't throw them away.
  return {
    sourceText: context.text,
    references: context.references,
    ledgerHead: context.ledgerHead,
    truncated: context.truncated,
  };
}

// Node 24 supports this example directly; the client imports no workspace SDK.
if (import.meta.main) {
  try {
    console.log(JSON.stringify(await loadAgentContext(process.env.NEUROSA_QUERY ?? 'NeurOSA demo'), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ result: 'FAIL', error: publicError(error) }));
    process.exitCode = 1;
  }
}
