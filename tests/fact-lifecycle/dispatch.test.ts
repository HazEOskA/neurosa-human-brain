import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { BrainApiServer } from "@neurosa/brain-api";
import { NeurosaConnect } from "@neurosa/connect";
import { NeurosaRuntime } from "@neurosa/neural-runtime";
import { compileSource } from "@neurosa/compiler";
import { test } from "./fixture";
import { setup } from "./mode-fixture";

test("one approved dispatch, no replay, expiry or stale outreach", async ({ lab }) => {
  const { exclude } = setup(lab);
  const runtime = new NeurosaRuntime(lab.db);
  runtime.load(
    compileSource("brain Lifecycle { region R { neuron N { threshold: 0.5 } } }", "life.nsa").ir,
  );
  const human = randomUUID(),
    worker = randomUUID();
  const projectAccess = [{ projectId: "shared", read: true, write: true }];
  let now = Date.now();
  const server = new BrainApiServer(runtime, lab.db, {
    now: () => now,
    credentials: [
      { agentId: "human", token: human, scopes: ["human:approve"], projectAccess },
      {
        agentId: "worker",
        token: worker,
        scopes: ["action:email", "memory:read", "brain:read"],
        projectAccess,
      },
    ],
  });
  const { url } = await server.start({ port: 0 });
  let deliveries = 0;
  const receiver = createServer((_req, res) => {
    deliveries++;
    res.end("ok");
  });
  receiver.listen(0, "127.0.0.1");
  await once(receiver, "listening");
  try {
    const address = receiver.address();
    if (!address || typeof address === "string") throw Error("missing receiver");
    const client = (token: string) =>
      new NeurosaConnect({ baseUrl: url, brainId: lab.brainId, token, provider: "osa" });
    const agent = client(worker);
    const action = {
      factId: "draft",
      subjectId: "company:demofirm",
      scope: "EMAIL" as const,
      factRevision: 2,
      actionId: randomUUID(),
      target: "test.invalid",
      content: "synthetic",
    };
    const approve = async (token = human) =>
      (
        (await client(token).request("projects/shared/action-approvals", "POST", {
          action,
          principalId: "worker",
          reason: "review",
        })) as { authorizationId: string }
      ).authorizationId;
    const deliver = async () =>
      (await fetch("http://127.0.0.1:" + String(address.port), { method: "POST" })).text();
    const dispatch = (id: string) => agent.dispatchApprovedAction("shared", id, action, deliver);
    await expect(approve(worker)).rejects.toMatchObject({ status: 403 });
    const id = await approve();
    await expect(
      agent.dispatchApprovedAction("shared", id, { ...action, target: "changed" }, deliver),
    ).rejects.toMatchObject({ status: 409 });
    expect(await dispatch(id)).toBe("ok");
    await expect(dispatch(id)).rejects.toMatchObject({ status: 409 });
    action.actionId = randomUUID();
    const expired = await approve();
    now += 301000;
    await expect(dispatch(expired)).rejects.toMatchObject({ status: 409 });
    action.actionId = randomUUID();
    const pending = await approve();
    exclude();
    await expect(dispatch(pending)).rejects.toMatchObject({ status: 409 });
    expect(deliveries).toBe(1);
  } finally {
    receiver.close();
    await server.close();
  }
});
