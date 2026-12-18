import { randomUUID } from "node:crypto";
import { test as base, expect } from "vitest";
import { BrainApiServer, type BrainApiScope } from "@neurosa/brain-api";
import { compileSource } from "@neurosa/compiler";
import { NeurosaConnect } from "@neurosa/connect";
import { SharedKnowledge } from "@neurosa/workspace/knowledge";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { SqliteRuntimeRepository } from "@neurosa/storage";

// Keep the expected matrix separate from credential configuration.
const rw = ["brain:read", "memory:read", "memory:write"] as const;
const scopes = {
  alpha: [...rw, "events:read"],
  beta: [...rw, "events:read"],
  auditor: ["brain:read", "memory:read", "events:read"],
  proof: rw,
  admin: ["admin"],
} satisfies Record<string, readonly BrainApiScope[]>;
type Role = keyof typeof scopes;
const grants: Record<Role, readonly string[]> = {
  alpha: ["A"],
  beta: ["B"],
  auditor: ["A", "B"],
  proof: ["A"],
  admin: ["A", "B"],
};

const projects = ["A", "B"] as const;
const marker = (p: string) => "SyntheticMarker" + p;
const brainId = "Isolation";
const ir = compileSource(
  "brain Isolation { region R { neuron N { threshold: 0.5 } } }",
  "isolation.nsa",
).ir;

async function start() {
  const db = new SqliteRuntimeRepository(":memory:");
  const runtime = new NeurosaRuntime(db);
  const tokens = new Map((Object.keys(scopes) as Role[]).map((role) => [role, randomUUID()]));
  const apiCredentials = Array.from(tokens, ([agentId, token]) => ({
    agentId,
    token,
    scopes: scopes[agentId],
    projectAccess: (agentId === "beta"
      ? ["B"]
      : agentId === "alpha" || agentId === "proof"
        ? ["A"]
        : ["A", "B"]
    ).map((projectId) => ({ projectId, read: true, write: agentId !== "auditor" })),
  }));
  runtime.load(ir);
  const api = new BrainApiServer(runtime, db, { credentials: apiCredentials });
  try {
    const k = new SharedKnowledge(db, brainId);
    const docs = projects.map((p) => {
      const doc = k.write(p === "A" ? "alpha" : "beta", {
        projectId: p,
        title: marker(p),
        content: "CommonTopic " + marker(p),
        kind: "fact",
        factKey: "same-key",
        pinned: p === "B",
      }).document;
      const life = k.lifecycle(p);
      const change = { actorId: "admin", expectedRevision: 0, reason: "synthetic fixture" };
      life.registerSubject("subject" + p, "COMPANY", "Demo" + p, change);
      life.registerFact("subject" + p, "fact" + p, doc.documentId, 1, change);
      life.openFact("fact" + p, { ...change, expectedRevision: 1 });
      return doc;
    });
    expect(docs[0]!.documentId).not.toBe(docs[1]!.documentId);
    const { url } = await api.start({ host: "127.0.0.1", port: 0 });
    function request(role: Role, path: string, init: RequestInit = {}) {
      return fetch(url + "/api/v1/" + path, {
        ...init,
        headers: {
          ...init.headers,
          authorization: "Bearer " + tokens.get(role),
          "content-type": "application/json",
        },
        signal: AbortSignal.timeout(3000),
      });
    }
    const client = (role: Role) =>
      new NeurosaConnect({ provider: role, baseUrl: url, brainId, token: tokens.get(role)! });
    return {
      request,
      client,
      db,
      docs,
      runtime,
      close: async () => {
        try {
          await api.close();
        } finally {
          runtime.close();
        }
      },
    };
  } catch (e) {
    runtime.close();
    throw e;
  }
}
type Lab = Awaited<ReturnType<typeof start>>;
const test = base.extend<{ lab: Lab }>({
  lab: async ({ task }, use) => {
    const lab = await start();
    try {
      await use(lab);
    } finally {
      try {
        expect(lab.runtime.verifyLedger().valid, task.name).toBe(true);
      } finally {
        await lab.close();
      }
    }
  },
});
function visibility(role: Role, p: string, seen: boolean) {
  const allowed = grants[role].includes(p);
  console.info({ role, project: p, seen, allowed });
  expect(seen).toBe(allowed);
}
for (const role of Object.keys(scopes) as Role[]) {
  for (const projectId of projects) {
    test("read " + role + " / " + projectId, async ({ lab }) => {
      const response = await lab.request(role, "brain/recall", {
        method: "POST",
        body: JSON.stringify({
          mode: "CURRENT",
          projectId,
          query: "CommonTopic",
          includeCore: true,
        }),
      });
      if (!grants[role].includes(projectId)) {
        expect(response.status).toBe(403);
        expect(await response.text()).not.toContain(marker(projectId));
        return;
      }
      expect(response.status).toBe(200);
      const result = (await response.json()) as { text: string; projectId: string };
      expect(result.projectId).toBe(projectId);
      expect(result.text).not.toContain(marker(projectId === "A" ? "B" : "A"));
      visibility(role, projectId, result.text.includes(marker(projectId)));
    });
  }
}
for (const role of ["alpha", "beta", "proof", "admin", "auditor"] as const) {
  for (const projectId of projects) {
    test("write " + role + " / " + projectId, async ({ lab }) => {
      const allowed = role !== "auditor" && grants[role].includes(projectId);
      const before = lab.runtime.listEvents().length;
      const response = await lab.request(role, "brain/remember", {
        method: "POST",
        body: JSON.stringify({ projectId, title: "NewItem", content: "SyntheticWrite" }),
      });
      const saved = lab.db.listDocuments().filter((d) => d.title === "NewItem");
      expect.soft(response.status).toBe(allowed ? 201 : 403);
      expect.soft(saved).toHaveLength(allowed ? 1 : 0);
      if (!allowed)
        expect(
          lab.runtime
            .listEvents()
            .slice(before)
            .some((e) => e.eventType === "MEMORY_WRITTEN"),
        ).toBe(false);
      else expect(lab.db.getDocumentMemory(saved[0]!.documentId)?.projectId).toBe(projectId);
    });
  }
}
test("owner session / other agent denied", async ({ lab }) => {
  const s = await lab
    .client("alpha")
    .startSession("A", "CommonTopic", "owned", 12000, { mode: "CURRENT" });
  expect(s.context.text).toContain(marker("A"));
  expect(s.context.text).not.toContain(marker("B"));
  await expect(lab.client("beta").complete("owned", [])).rejects.toMatchObject({ status: 409 });
  expect(lab.db.getSession("owned")?.status).toBe("OPEN");
});
test("SDK legacy session / pinned core", async ({ lab }) => {
  const pending = lab.client("alpha").startSession("A", marker("A"));
  const s = await pending;
  expect(s.session.projectId).toBe("A");
  expect(s.context.text).toContain(marker("A"));
  visibility("alpha", "B", s.context.text.includes(marker("B")));
});
test("document summaries / project boundary", async ({ lab }) => {
  const r = await lab.request("alpha", "documents");
  expect(r.status).toBe(200);
  const titles = ((await r.json()) as { documents: { title: string }[] }).documents.map(
    (d) => d.title,
  );
  expect(titles).toContain(marker("A"));
  visibility("alpha", "B", titles.includes(marker("B")));
});
test("events / project boundary", async ({ lab }) => {
  const r = await lab.request("alpha", "brain/events");
  expect(r.status).toBe(200);
  const writes = (
    (await r.json()) as { events: { eventType: string; payload: { projectId?: string } }[] }
  ).events
    .filter((e) => e.eventType === "MEMORY_WRITTEN")
    .map((e) => e.payload.projectId);
  expect(writes).toContain("A");
  visibility("alpha", "B", writes.includes("B"));
});
test("proof / no event scope", async ({ lab }) => {
  const r = await lab.request("proof", "brain/events");
  expect(r.status).toBe(403);
  expect(await r.text()).not.toContain("MEMORY_WRITTEN");
});

// End at a known authorized event, so an empty or stalled stream cannot pass.
for (const live of [false, true]) {
  test(live ? "SSE live / project boundary" : "SSE replay / project boundary", async ({ lab }) => {
    // Flush setup events before subscribing, then validate each event sequence.
    await lab.client("alpha").status();
    const cursor = lab.runtime.listEvents().at(-1)!.sequence;
    async function emit() {
      for (const p of ["B", "A"]) {
        const result = await lab.request(p === "A" ? "alpha" : "beta", "brain/remember", {
          method: "POST",
          body: JSON.stringify({ projectId: p, title: "Synthetic" + p, content: "Stream" + p }),
        });
        expect(result.status).toBe(201);
        await result.text();
      }
    }
    if (!live) await emit();
    const response = await lab.request("alpha", "brain/events/stream?afterSequence=" + cursor);
    expect(response.status).toBe(200);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      if (live) await emit();
      let buffer = "";
      const received: string[] = [];
      while (!received.includes("A")) {
        const part = await reader.read();
        if (part.done) throw new Error("Missing authorized stream event");
        buffer += part.value;
        const frames = buffer.split("\n\n");
        buffer = frames.pop()!;
        for (const frame of frames) {
          if (!frame.includes("event: MEMORY_WRITTEN\n")) continue;
          const data = frame.split("\n").find((line) => line.startsWith("data: "))!;
          const event = JSON.parse(data.slice(6)) as {
            sequence: number;
            payload: { projectId: string };
          };
          expect(event.sequence).toBeGreaterThan(cursor);
          received.push(event.payload.projectId);
        }
      }
      expect(received).toEqual(["A"]);
    } finally {
      await reader.cancel();
    }
  });
}
test("session / project conflict rolls back", async ({ lab }) => {
  const s = await lab
    .client("alpha")
    .startSession("A", "CommonTopic", "conflict", 12000, { mode: "CURRENT" });
  await expect(
    s.complete([
      { projectId: "A", title: "Local", content: "Local" },
      { projectId: "B", title: "Foreign", content: "Foreign" },
    ]),
  ).rejects.toMatchObject({ status: 409 });
  expect(lab.db.getSession("conflict")?.status).toBe("OPEN");
  expect(lab.db.listDocuments()).toHaveLength(2);
});

// D1-C: exercise both permitted and denied operations with persisted state checks.
const post = (data: unknown) => ({ method: "POST", body: JSON.stringify(data) });
for (const method of ["GET", "PATCH", "DELETE"]) {
  for (const own of [true, false]) {
    test("D1C " + method + " own=" + own, async ({ lab }) => {
      const d = lab.docs[own ? 0 : 1]!;
      const r = await lab.request("alpha", "documents/" + d.documentId + "?expectedRevision=1", {
        method,
        ...(method === "PATCH"
          ? { body: JSON.stringify({ title: "Changed", expectedRevision: 1 }) }
          : {}),
      });
      expect(r.status).toBe(own ? (method === "DELETE" ? 204 : 200) : 403);
      expect(await r.text()).not.toContain(marker("B"));
      const stored = lab.db.loadDocument(d.documentId);
      if (!own || method === "GET") expect(stored).toEqual(d);
      else if (method === "PATCH") expect(stored?.title).toBe("Changed");
      else expect(stored?.deletedAt).toBeTruthy();
    });
  }
}
for (const path of ["documents", "brain/remember", "brain/observe"]) {
  test("D1C normalized collision " + path, async ({ lab }) => {
    const d = lab.docs[1]!;
    const r = await lab.request(
      "alpha",
      path,
      post({
        projectId: "A",
        path: "nested/../" + d.path,
        title: "New",
        content: "Test",
        expectedRevision: 1,
      }),
    );
    expect(r.status).toBe(403);
    expect(lab.db.loadDocument(d.documentId)).toEqual(d);
  });
}
test("D1C custom path", async ({ lab }) => {
  const r = await lab.request(
    "alpha",
    "documents",
    post({ projectId: "A", path: "local.md", title: "New", content: "Test" }),
  );
  expect(r.status).toBe(201);
  expect(await r.json()).toMatchObject({ path: "local.md" });
});
test("D1C rename collision", async ({ lab }) => {
  const d = lab.docs[0]!;
  const r = await lab.request("alpha", "documents/" + d.documentId, {
    method: "PATCH",
    body: JSON.stringify({ path: lab.docs[1]!.path, expectedRevision: 1 }),
  });
  expect(r.status).toBe(403);
  expect(lab.db.loadDocument(d.documentId)).toEqual(d);
});
for (const core of [true, false]) {
  test("D1C legacy limit core=" + core, async ({ lab }) => {
    const r = await lab.request(
      "alpha",
      "brain/recall",
      post({ query: "CommonTopic", includeCore: core, limit: 1 }),
    );
    expect(r.status).toBe(200);
    const text = await r.text();
    expect(text).toContain(marker("A"));
    expect(text).not.toContain(marker("B"));
  });
}
test("D1C foreign revision denied", async ({ lab }) => {
  const r = await lab.request(
    "alpha",
    "brain/recall",
    post({
      query: "CommonTopic",
      includeCore: true,
      sourceRevision: { documentId: lab.docs[1]!.documentId, revision: 1 },
    }),
  );
  expect(r.status).toBe(403);
});
test("D1C multi-project ambiguity", async ({ lab }) => {
  await expect(lab.client("admin").recall("CommonTopic")).rejects.toMatchObject({ status: 403 });
});
test("D1C multi-project session retained", async ({ lab }) => {
  const s = await lab.client("admin").startSession("A", "CommonTopic");
  for (const c of [s.context, await s.recall("CommonTopic")]) {
    expect(c.text).toContain(marker("A"));
    expect(c.text).not.toContain(marker("B"));
  }
});
test("D1C same receipt key per project", async ({ lab }) => {
  for (const projectId of ["A", "B"]) {
    for (const status of [201, 200]) {
      const r = await lab.request(
        "admin",
        "brain/remember",
        post({ projectId, idempotencyKey: "once", title: "Test", content: projectId }),
      );
      expect(r.status).toBe(status);
      expect(await r.json()).toMatchObject({ document: { content: projectId } });
    }
  }
  expect(lab.db.listDocuments()).toHaveLength(4);
});
test("D1C identical import in separate projects", async ({ lab }) => {
  for (const projectId of ["A", "B"]) {
    const r = await lab.request(
      "admin",
      "brain/remember",
      post({
        projectId,
        title: "Import",
        content: "Same",
        source: { type: "FILE", id: "same", version: "1" },
      }),
    );
    expect(r.status).toBe(201);
  }
  expect(lab.db.listDocuments()).toHaveLength(4);
});

for (const role of ["alpha", "beta", "auditor"] as const) {
  test("N1 history " + role, async ({ lab }) => {
    const r = await lab.request(role, "brain/events");
    expect(r.status).toBe(200);
    const events = (
      (await r.json()) as {
        events: {
          eventType: string;
          payload: { projectId?: string; row?: { projectId: string } };
        }[];
      }
    ).events;
    expect(events.some((e) => e.eventType === "FACT_OPENED")).toBe(true);
    expect(events.some((e) => e.eventType === "BRAIN_LOADED")).toBe(false);
    expect(
      [...new Set(events.map((e) => e.payload.projectId ?? e.payload.row?.projectId))].sort(),
    ).toEqual(grants[role]);
  });
}
for (const path of ["brain/events", "brain/events/stream"]) {
  test("N1 foreign project " + path, async ({ lab }) => {
    expect((await lab.request("alpha", path + "?projectId=B")).status).toBe(403);
  });
  test("N1 invalid cursor " + path, async ({ lab }) => {
    expect((await lab.request("alpha", path + "?afterSequence=-1")).status).toBe(400);
  });
}
for (const foreign of [true, false]) {
  test("N1 rejected resume " + foreign, async ({ lab }) => {
    const id = foreign
      ? lab.runtime
          .listEvents()
          .find(
            (e) =>
              e.eventType === "MEMORY_WRITTEN" &&
              (e.payload as { projectId: string }).projectId === "B",
          )!.eventId
      : "missing";
    const r = await lab.request("alpha", "brain/events/stream", {
      headers: { "last-event-id": id },
    });
    expect(r.status).toBe(409);
  });
}
test("N1 permitted resume skips prior events and foreign writes", async ({ lab }) => {
  const id = lab.runtime.listEvents().find((e) => e.eventType === "MEMORY_WRITTEN")!.eventId;
  const r = await lab.request("alpha", "brain/events/stream", { headers: { "last-event-id": id } });
  expect(r.status).toBe(200);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  try {
    let text = "";
    while (!text.includes("event: FACT_OPENED")) {
      const part = await reader.read();
      if (part.done) throw new Error("Missing replay");
      text += part.value;
    }
    expect(text).not.toContain("event: MEMORY_WRITTEN");
    expect(text).not.toContain('"projectId":"B"');
  } finally {
    await reader.cancel();
  }
});
test("N1 document mutation event ownership", async ({ lab }) => {
  const path = "documents/" + lab.docs[0]!.documentId;
  expect(
    (
      await lab.request("alpha", path, {
        method: "PATCH",
        body: JSON.stringify({ title: "Changed", expectedRevision: 1 }),
      })
    ).status,
  ).toBe(200);
  expect(
    (await lab.request("alpha", path + "?expectedRevision=2", { method: "DELETE" })).status,
  ).toBe(204);
  for (const role of ["alpha", "beta"] as const) {
    const text = await (await lab.request(role, "brain/events")).text();
    for (const kind of ["DOCUMENT_UPDATED", "DOCUMENT_DELETED"])
      expect(text.includes(kind)).toBe(role === "alpha");
  }
});
test("N1 no stream without scope", async ({ lab }) => {
  expect((await lab.request("proof", "brain/events/stream")).status).toBe(403);
});
