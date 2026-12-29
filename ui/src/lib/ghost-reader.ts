import {
  GhostReadError,
  probeBrainMemory,
  readBrainMemory,
  readFailure,
  type GhostReader,
} from "@neurosa/ghost-ui";

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { cache: "no-store", redirect: "error", ...init });
  } catch {
    throw readFailure(0);
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    // Strona bez Brain API odpowiada HTML-em. To nie jest odczyt pamięci.
    throw new GhostReadError("offline", "BAD_RESPONSE");
  }
}

/** NeurOSA One: token zostaje w lokalnym procesie, karta ma tylko sesję PAIR. */
export function bridgeReader(): GhostReader {
  const call = async (op: string) => {
    const response = await request("/bridge/" + op, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Neurosa": "local" },
      body: "{}",
      signal: AbortSignal.timeout(60000),
    });
    if (response.ok) return json(response);
    const { code } = (await response.json().catch(() => ({}))) as { code?: unknown };
    const failure = readFailure(response.status);
    throw typeof code === "string" ? new GhostReadError(failure.state, code) : failure;
  };
  return { snapshot: () => call("ghost"), probe: () => call("ghost/probe") };
}

/** Docker / hosting: Brain API pod tym samym adresem. Token żyje tylko w stanie karty. */
export function brainApiReader(token: string): GhostReader {
  const get = async (path: string) => {
    if (!token) throw new GhostReadError("blocked", "NO_TOKEN");
    const response = await request("/brain-api/api/v1/" + path, {
      headers: { authorization: "Bearer " + token },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw readFailure(response.status);
    return json(response);
  };
  return { snapshot: () => readBrainMemory(get), probe: () => probeBrainMemory(get) };
}
