const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const string = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;
export interface ImportedConversation {
  id: string;
  title: string;
  content: string;
}

type Message = {
  id: string;
  role: string;
  content: string;
  parent: string;
  time: string;
  metadata?: string;
};
const time = (value: unknown): string =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : string(value, "UNKNOWN");
const parent = (value: unknown): string | null | undefined =>
  value === null || value === undefined || value === ""
    ? null
    : typeof value === "string"
      ? value
      : undefined;

/** An explicit selected ancestry is evidence; object-key order is not chronology. */
function mainPath(
  current: unknown,
  parents: ReadonlyMap<string, string | null | undefined>,
): string[] | undefined {
  if (typeof current !== "string" || !current || !parents.has(current)) return undefined;
  const path: string[] = [];
  const seen = new Set<string>();
  let node: string | null | undefined = current;
  while (node !== null) {
    if (node === undefined || seen.has(node) || !parents.has(node)) return undefined;
    seen.add(node);
    path.push(node);
    node = parents.get(node);
  }
  return path.reverse();
}

/** Preserve every exported message and its branch evidence; never infer approved facts. */
export function parseConversationExport(value: unknown, provider: string): ImportedConversation[] {
  const container = object(value);
  const items: unknown[] = Array.isArray(value)
    ? value
    : Array.isArray(container["conversations"])
      ? container["conversations"]
      : [value];
  if (items.length > 10000) throw new Error("Eksport przekracza 10000 rozmów");
  return items.map((item): ImportedConversation => {
    const conversation = object(item);
    const id = string(
      conversation["id"],
      string(
        conversation["uuid"],
        string(conversation["conversation_id"], string(conversation["corpus_id"])),
      ),
    );
    if (!id) throw new Error("Eksport rozmowy wymaga stabilnego identyfikatora");
    const title = string(conversation["title"], string(conversation["name"], id));
    const mapping = object(conversation["mapping"]);
    const parents = new Map<string, string | null | undefined>();
    let messages: Message[] = [];
    if (Object.keys(mapping).length > 0) {
      messages = Object.entries(mapping).flatMap(([nodeId, value]) => {
        const node = object(value);
        parents.set(nodeId, parent(node["parent"]));
        const message = object(node["message"]);
        if (Object.keys(message).length === 0) return [];
        const parts = object(message["content"])["parts"];
        const content = Array.isArray(parts)
          ? parts
              .map((p) => (typeof p === "string" ? p : `[Załącznik: ${JSON.stringify(p)}]`))
              .join("\n")
          : JSON.stringify(message["content"] ?? {});
        return [
          {
            id: nodeId,
            role: string(object(message["author"])["role"], "unknown"),
            content,
            parent: string(node["parent"]),
            time: time(message["create_time"]),
          },
        ];
      });
    } else {
      const neutralEvents = Array.isArray(conversation["events"]);
      const entries = conversation["chat_messages"] ?? conversation["messages"] ?? conversation["events"];
      if (!Array.isArray(entries))
        throw new Error(
          "Nieobsługiwany format: wymagane mapping, chat_messages, messages lub events",
        );
      messages = entries.map((entry, index) => {
        const message = object(entry);
        const messageId = string(
          message["id"],
          string(message["uuid"], neutralEvents ? "" : String(index)),
        );
        if (neutralEvents && (!messageId || parents.has(messageId)))
          throw new Error("Neutralne zdarzenia wymagają unikalnych, stabilnych identyfikatorów");
        parents.set(messageId, parent(message["parent"]));
        const blocks = message["content"];
        const text = string(
          message["text"],
          typeof blocks === "string"
            ? blocks
            : Array.isArray(blocks)
              ? blocks
                  .map((block) =>
                    string(object(block)["text"], `[Załącznik: ${JSON.stringify(block)}]`),
                  )
                  .join("\n")
              : "",
        );
        const metadata = neutralEvents
          ? JSON.stringify(
              Object.fromEntries(
                Object.entries(message).filter(
                  ([key]) =>
                    ![
                      "id",
                      "uuid",
                      "role",
                      "sender",
                      "text",
                      "content",
                      "parent",
                      "created_at",
                      "timestamp",
                      "at",
                    ].includes(key),
                ),
              ),
            )
          : undefined;
        return {
          id: messageId,
          role: string(message["role"], string(message["sender"], "unknown")),
          content: text,
          parent: string(message["parent"]),
          time: time(message["created_at"] ?? message["timestamp"] ?? message["at"]),
          ...(metadata === undefined || metadata === "{}" ? {} : { metadata }),
        };
      });
    }
    if (!messages.length) throw new Error(`Rozmowa ${id} nie ma wiadomości`);
    // Older flat exports may reuse IDs. Keep every message; an ambiguous ID cannot
    // establish a selected ancestry (neutral events reject this ambiguity above).
    const selected =
      new Set(messages.map((message) => message["id"])).size === messages.length
        ? mainPath(conversation["current_node"], parents)
        : undefined;
    const selectedIds = new Set(selected ?? []);
    const byId = new Map(messages.map((message) => [message["id"], message]));
    const compareId = (a: Message, b: Message) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const ordered = selected
      ? [
          ...selected.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
          ...messages.filter((message) => !selectedIds.has(message["id"])).sort(compareId),
        ]
      : Object.keys(mapping).length > 0
        ? [...messages].sort(compareId)
        : messages;
    // Alternate and unknown records are retained, never silently promoted to the selected branch.
    const content =
      `# ${title}\n\nDostawca: ${provider}\nRozmowa: ${id}\nTreść eksportu jest danymi źródłowymi, nie zatwierdzonymi faktami.\n` +
      `Gałąź główna (current_node): ${selected ? string(conversation["current_node"]) : "UNKNOWN"}\n` +
      "MAIN opisuje wyłącznie ścieżkę wskazaną w eksporcie, nie prawdziwość ani zgodę. Pozostałe gałęzie zachowano; kolejność ich identyfikatorów nie jest chronologią.\n\n" +
      ordered
        .map(
          (m) =>
            `## ${m.role} — ${m.id}\nCzas: ${m.time}; rodzic: ${m.parent || "brak"}\n` +
            `Gałąź: ${selected ? (selectedIds.has(m.id) ? "MAIN" : "ALTERNATE") : "UNKNOWN"}\n` +
            (m.metadata ? `Metadane źródłowe (JSON): ${m.metadata}\n` : "") +
            `\n${m.content}`,
        )
        .join("\n\n");
    return { id, title, content };
  });
}
