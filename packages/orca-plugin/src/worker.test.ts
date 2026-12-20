import type { IncomingMessage } from "node:http";
import { assert, mockHost, mountWorker, test } from "orca/testing";
import { WebSocketServer, type WebSocket } from "ws";
import type { WsEnvelope } from "@small-dot/protocol";
import * as main from "./worker";
import { createWorker } from "./worker";

interface TestBridgeServer {
  url: string;
  port: number;
  connections: Array<{ ws: WebSocket; req: IncomingMessage }>;
  received: WsEnvelope[];
  waitForConnection(
    index?: number,
    timeoutMs?: number
  ): Promise<{ ws: WebSocket; req: IncomingMessage }>;
  waitForEnvelope(
    predicate: (env: WsEnvelope) => boolean,
    timeoutMs?: number
  ): Promise<WsEnvelope>;
  sendToLatest(envelope: WsEnvelope): void;
  closeAllClients(): void;
  close(): Promise<void>;
}

async function startTestBridgeServer(port = 0): Promise<TestBridgeServer> {
  const wss = new WebSocketServer({ host: "127.0.0.1", port });
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));

  const address = wss.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP address for WebSocketServer");
  }

  const connections: Array<{ ws: WebSocket; req: IncomingMessage }> = [];
  const received: WsEnvelope[] = [];
  const connWaiters: Array<() => void> = [];
  const msgWaiters: Array<() => void> = [];

  wss.on("connection", (ws, req) => {
    connections.push({ ws, req });
    for (const wake of connWaiters.splice(0)) wake();

    ws.on("message", (data) => {
      const parsed = JSON.parse(data.toString()) as WsEnvelope;
      received.push(parsed);
      for (const wake of msgWaiters.splice(0)) wake();
    });
  });

  const waitForConnection = async (index = 0, timeoutMs = 3_000) => {
    const deadline = Date.now() + timeoutMs;
    while (connections.length <= index) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for WebSocket connection #${index}`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 50));
        connWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    return connections[index]!;
  };

  const waitForEnvelope = async (
    predicate: (env: WsEnvelope) => boolean,
    timeoutMs = 3_000
  ) => {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const match = received.find(predicate);
      if (match) return match;
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(
          `Timed out waiting for envelope. Received: ${JSON.stringify(received)}`
        );
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 50));
        msgWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  };

  return {
    url: `ws://127.0.0.1:${address.port}/ws`,
    port: address.port,
    connections,
    received,
    waitForConnection,
    waitForEnvelope,
    sendToLatest(envelope: WsEnvelope) {
      const latest = connections[connections.length - 1];
      if (!latest) throw new Error("No connected WebSocket client");
      latest.ws.send(JSON.stringify(envelope));
    },
    closeAllClients() {
      for (const { ws } of connections) {
        ws.close();
      }
    },
    async close() {
      for (const { ws } of connections) {
        ws.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    },
  };
}

test("connects outbound with bearer token header, sends heartbeat ping, and updates status bar", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "secret-token-123",
      },
    });

    worker = await mountWorker(
      createWorker({ heartbeatIntervalMs: 50, reconnectBaseMs: 50 }),
      { host }
    );

    const conn = await server.waitForConnection(0);
    assert.equal(conn.req.headers.authorization, "Bearer secret-token-123");

    const ping = await server.waitForEnvelope((env) => env.type === "ping");
    assert.equal(ping.type, "ping");

    const statusUpdates = host.callsOf("statusBar.update") as Array<{
      id: string;
      tone?: string;
    }>;
    assert.ok(
      statusUpdates.some((u) => u.id === "connection" && u.tone === "success"),
      `expected connected status bar update, got ${JSON.stringify(statusUpdates)}`
    );
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});

test("default export activates cleanly when bridge is unreachable without refusals", async () => {
  const host = mockHost({
    settings: {
      bridgeUrl: "ws://127.0.0.1:1/ws",
      bearerToken: "",
    },
  });

  const worker = await mountWorker(main, { host });
  assert.deepEqual(worker.refusals, []);
  await worker.deactivate();
});

test("emits agent.activity on working and task_done alert on done transition", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "tok-done",
      },
      results: {
        "terminal.read": () => ({
          lines: ["Running tests...", "All 42 unit tests passed cleanly."],
          truncated: false,
        }),
      },
    });

    worker = await mountWorker(
      createWorker({ heartbeatIntervalMs: 60_000, reconnectBaseMs: 50 }),
      { host }
    );
    await server.waitForConnection(0);

    await worker.emit("agent.status.changed", {
      workspaceId: "ws-alpha",
      paneKey: "pane-1",
      terminalId: "term-1",
      title: "Claude Code",
      state: "working",
      receivedAt: 1_700_000_000_000,
    });

    const workingEnv = await server.waitForEnvelope(
      (env) => env.type === "agent.activity" && env.working === true
    );
    assert.deepEqual(workingEnv, {
      type: "agent.activity",
      sourceId: "term-1",
      working: true,
      workspaceId: "ws-alpha",
    });

    await worker.emit("agent.status.changed", {
      workspaceId: "ws-alpha",
      paneKey: "pane-1",
      terminalId: "term-1",
      title: "Claude Code",
      state: "done",
      receivedAt: 1_700_000_005_000,
    });

    const idleEnv = await server.waitForEnvelope(
      (env) => env.type === "agent.activity" && env.working === false
    );
    assert.deepEqual(idleEnv, {
      type: "agent.activity",
      sourceId: "term-1",
      working: false,
      workspaceId: "ws-alpha",
    });

    const doneAlertEnv = await server.waitForEnvelope(
      (env) => env.type === "alert.created" && env.alert.kind === "task_done"
    );
    assert.equal(doneAlertEnv.type, "alert.created");
    assert.equal(doneAlertEnv.alert.kind, "task_done");
    assert.equal(doneAlertEnv.alert.source.id, "term-1");
    assert.equal(doneAlertEnv.alert.source.name, "Claude Code");
    assert.equal(doneAlertEnv.alert.source.kind, "orca_agent");
    assert.equal(doneAlertEnv.alert.source.workspaceId, "ws-alpha");
    assert.equal(doneAlertEnv.alert.source.terminalId, "term-1");
    assert.match(
      doneAlertEnv.alert.message,
      /All 42 unit tests passed cleanly\./
    );
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});

test("emits input_needed alert with numbered quick choices (capped at 4) on waiting and Yes/No choices on blocked", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    let readCount = 0;
    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "tok-choices",
      },
      results: {
        "terminal.read": () => {
          readCount += 1;
          if (readCount === 1) {
            return {
              lines: [
                "\u001b[1mHow should we proceed with the migration?\u001b[0m",
                "1. Run in-place",
                "2. Create a backup first",
                "3. Dry run only",
                "4. Cancel",
                "5. Extra option beyond max 4",
              ],
              truncated: false,
            };
          }
          return {
            lines: ["Apply destructive database migration now? [Y/n]"],
            truncated: false,
          };
        },
      },
    });

    worker = await mountWorker(
      createWorker({ heartbeatIntervalMs: 60_000, reconnectBaseMs: 50 }),
      { host }
    );
    await server.waitForConnection(0);

    await worker.emit("agent.status.changed", {
      workspaceId: "ws-mig",
      paneKey: "pane-2",
      terminalId: "term-2",
      title: "Codex",
      state: "waiting",
      receivedAt: 1_700_000_010_000,
    });

    const numberedAlert = await server.waitForEnvelope(
      (env) =>
        env.type === "alert.created" &&
        env.alert.kind === "input_needed" &&
        env.alert.source.id === "term-2"
    );
    assert.equal(numberedAlert.type, "alert.created");
    assert.equal(
      numberedAlert.alert.message,
      "How should we proceed with the migration?"
    );
    assert.deepEqual(numberedAlert.alert.choices, [
      { id: "1", label: "Run in-place", value: "1" },
      { id: "2", label: "Create a backup first", value: "2" },
      { id: "3", label: "Dry run only", value: "3" },
      { id: "4", label: "Cancel", value: "4" },
    ]);

    await worker.emit("agent.status.changed", {
      workspaceId: "ws-mig",
      paneKey: "pane-3",
      terminalId: "term-3",
      title: "Claude",
      state: "blocked",
      receivedAt: 1_700_000_020_000,
    });

    const yesNoAlert = await server.waitForEnvelope(
      (env) =>
        env.type === "alert.created" &&
        env.alert.kind === "input_needed" &&
        env.alert.source.id === "term-3"
    );
    assert.equal(yesNoAlert.type, "alert.created");
    assert.equal(
      yesNoAlert.alert.message,
      "Apply destructive database migration now? [Y/n]"
    );
    assert.deepEqual(yesNoAlert.alert.choices, [
      { id: "yes", label: "Yes", value: "y" },
      { id: "no", label: "No", value: "n" },
    ]);
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});

test("routes incoming reply.send to terminal.sendText and returns reply.ack on success and failure", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    let acceptSend = true;
    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "tok-reply",
      },
      results: {
        "terminal.read": () => ({
          lines: ["Approve PR?", "1. Yes", "2. No"],
          truncated: false,
        }),
        "terminal.sendText": () => ({ accepted: acceptSend }),
      },
    });

    worker = await mountWorker(
      createWorker({ heartbeatIntervalMs: 60_000, reconnectBaseMs: 50 }),
      { host }
    );
    await server.waitForConnection(0);

    await worker.emit("agent.status.changed", {
      workspaceId: "ws-pr",
      paneKey: "pane-pr",
      terminalId: "term-pr",
      title: "Claude PR",
      state: "waiting",
      receivedAt: 1_700_000_030_000,
    });

    const alertEnv = await server.waitForEnvelope(
      (env) => env.type === "alert.created"
    );
    assert.equal(alertEnv.type, "alert.created");
    const alertId = alertEnv.alert.id;

    // 1. Successful reply to terminal agent
    server.sendToLatest({
      type: "reply.send",
      reply: { alertId, text: "1", choiceId: "1" },
    });

    const ackOk = await server.waitForEnvelope(
      (env) =>
        env.type === "reply.ack" && env.alertId === alertId && env.ok === true
    );
    assert.deepEqual(ackOk, {
      type: "reply.ack",
      alertId,
      ok: true,
    });
    assert.deepEqual(host.callsOf("terminal.sendText"), [
      { terminalId: "term-pr", text: "1", enter: true },
    ]);

    // 2. Rejected terminal send
    acceptSend = false;
    server.sendToLatest({
      type: "reply.send",
      reply: { alertId, text: "retry" },
    });
    const ackFailed = await server.waitForEnvelope(
      (env) =>
        env.type === "reply.ack" && env.alertId === alertId && env.ok === false
    );
    assert.equal(ackFailed.type, "reply.ack");
    assert.equal(ackFailed.ok, false);
    assert.ok(ackFailed.error && ackFailed.error.length > 0);

    // 3. Unknown alertId
    server.sendToLatest({
      type: "reply.send",
      reply: { alertId: "missing-alert", text: "hello" },
    });
    const ackUnknown = await server.waitForEnvelope(
      (env) => env.type === "reply.ack" && env.alertId === "missing-alert"
    );
    assert.equal(ackUnknown.type, "reply.ack");
    assert.equal(ackUnknown.ok, false);
    assert.match(ackUnknown.error ?? "", /unknown alert/i);

    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});

test("reads transcript and routes reply.send via chat agent adapter when sessionId has no terminalId", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    const readCalls: Array<{ sessionId: string; limit?: number }> = [];
    const sendCalls: Array<{ sessionId: string; text: string }> = [];
    let shouldFailSend = false;

    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "tok-chat",
      },
    });

    worker = await mountWorker(
      createWorker({
        heartbeatIntervalMs: 60_000,
        reconnectBaseMs: 50,
        chatAdapter: {
          async readTranscript(sessionId, limit) {
            readCalls.push({ sessionId, limit });
            return [
              "Should I deploy to staging first?",
              "1. Deploy to staging",
              "2. Ship straight to prod",
            ];
          },
          async sendReply(sessionId, text) {
            sendCalls.push({ sessionId, text });
            if (shouldFailSend) {
              throw new Error("session expired");
            }
          },
        },
      }),
      { host }
    );
    await server.waitForConnection(0);

    await worker.emit("agent.status.changed", {
      workspaceId: "ws-chat",
      paneKey: "pane-chat",
      sessionId: "sess-chat-42",
      title: "Release Bot",
      state: "waiting",
      receivedAt: 1_700_000_040_000,
    });

    const alertEnv = await server.waitForEnvelope(
      (env) =>
        env.type === "alert.created" &&
        env.alert.source.sessionId === "sess-chat-42"
    );
    assert.equal(alertEnv.type, "alert.created");
    assert.equal(alertEnv.alert.kind, "input_needed");
    assert.equal(alertEnv.alert.source.id, "sess-chat-42");
    assert.equal(alertEnv.alert.source.name, "Release Bot");
    assert.equal(alertEnv.alert.message, "Should I deploy to staging first?");
    assert.deepEqual(alertEnv.alert.choices, [
      { id: "1", label: "Deploy to staging", value: "1" },
      { id: "2", label: "Ship straight to prod", value: "2" },
    ]);
    assert.equal(readCalls.length, 1);
    assert.equal(readCalls[0]?.sessionId, "sess-chat-42");

    // Successful chat reply
    server.sendToLatest({
      type: "reply.send",
      reply: {
        alertId: alertEnv.alert.id,
        text: "Deploy to staging",
        choiceId: "1",
      },
    });
    const ackOk = await server.waitForEnvelope(
      (env) =>
        env.type === "reply.ack" &&
        env.alertId === alertEnv.alert.id &&
        env.ok === true
    );
    assert.deepEqual(ackOk, {
      type: "reply.ack",
      alertId: alertEnv.alert.id,
      ok: true,
    });
    assert.deepEqual(sendCalls, [
      { sessionId: "sess-chat-42", text: "Deploy to staging" },
    ]);
    assert.deepEqual(host.callsOf("terminal.sendText"), []);

    // Failing chat reply
    shouldFailSend = true;
    server.sendToLatest({
      type: "reply.send",
      reply: { alertId: alertEnv.alert.id, text: "second try" },
    });
    const ackErr = await server.waitForEnvelope(
      (env) =>
        env.type === "reply.ack" &&
        env.alertId === alertEnv.alert.id &&
        env.ok === false
    );
    assert.equal(ackErr.type, "reply.ack");
    assert.equal(ackErr.ok, false);
    assert.match(ackErr.error ?? "", /session expired/);
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});

test("reconnects automatically after disconnect and flushes queued alerts using secret bearer token", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "fallback-settings-token",
      },
      secrets: {
        bearerToken: "secret-store-token",
      },
      results: {
        "terminal.read": () => ({
          lines: ["Ready for review"],
          truncated: false,
        }),
      },
    });

    worker = await mountWorker(
      createWorker({
        heartbeatIntervalMs: 60_000,
        reconnectBaseMs: 30,
        reconnectMaxMs: 100,
      }),
      { host }
    );

    const firstConn = await server.waitForConnection(0);
    assert.equal(
      firstConn.req.headers.authorization,
      "Bearer secret-store-token"
    );

    // Simulate Windows bridge disconnect
    server.closeAllClients();

    // Emit an alert while disconnected; it should flush after reconnect
    await worker.emit("agent.status.changed", {
      workspaceId: "ws-recon",
      paneKey: "pane-recon",
      terminalId: "term-recon",
      title: "Reconnect Agent",
      state: "done",
      receivedAt: 1_700_000_050_000,
    });

    const secondConn = await server.waitForConnection(1);
    assert.equal(
      secondConn.req.headers.authorization,
      "Bearer secret-store-token"
    );

    const flushedAlert = await server.waitForEnvelope(
      (env) =>
        env.type === "alert.created" && env.alert.source.id === "term-recon"
    );
    assert.equal(flushedAlert.type, "alert.created");
    assert.equal(flushedAlert.alert.kind, "task_done");
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});

test("handles jump.request by focusing terminal, opening workspace, or invoking chatAdapter.onJump", async () => {
  const server = await startTestBridgeServer();
  let worker: Awaited<ReturnType<typeof mountWorker>> | undefined;
  try {
    const jumpedChatSources: Array<{ id: string; sessionId?: string }> = [];
    const host = mockHost({
      settings: {
        bridgeUrl: server.url,
        bearerToken: "tok-jump",
      },
      results: {
        "terminal.focus": () => ({ focused: true }),
        "workspace.open": () => ({ opened: true }),
      },
    });

    worker = await mountWorker(
      createWorker({
        heartbeatIntervalMs: 60_000,
        reconnectBaseMs: 50,
        chatAdapter: {
          async readTranscript() {
            return [];
          },
          async sendReply() {},
          async onJump(source) {
            jumpedChatSources.push({
              id: source.id,
              sessionId: source.sessionId,
            });
          },
        },
      }),
      { host }
    );
    await server.waitForConnection(0);

    server.sendToLatest({
      type: "jump.request",
      alertId: "a-term",
      source: {
        id: "term-jump",
        name: "Terminal Agent",
        kind: "orca_agent",
        workspaceId: "ws-jump",
        terminalId: "term-jump",
      },
    });

    server.sendToLatest({
      type: "jump.request",
      alertId: "a-ws",
      source: {
        id: "sess-jump",
        name: "Chat Agent",
        kind: "orca_agent",
        workspaceId: "ws-only",
        sessionId: "sess-jump",
      },
    });

    server.sendToLatest({
      type: "jump.request",
      alertId: "a-chat-only",
      source: {
        id: "sess-chat-only",
        name: "Standalone Chat Agent",
        kind: "orca_agent",
        sessionId: "sess-chat-only",
      },
    });

    // Wait briefly for all three incoming frames to be processed
    const deadline = Date.now() + 2_000;
    while (
      (host.callsOf("terminal.focus").length < 1 ||
        host.callsOf("workspace.open").length < 1 ||
        jumpedChatSources.length < 1) &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.deepEqual(host.callsOf("terminal.focus"), [
      { terminalId: "term-jump" },
    ]);
    assert.deepEqual(host.callsOf("workspace.open"), [
      { workspaceId: "ws-only" },
    ]);
    assert.deepEqual(jumpedChatSources, [
      { id: "sess-chat-only", sessionId: "sess-chat-only" },
    ]);
    assert.deepEqual(worker.refusals, []);
  } finally {
    await worker?.deactivate();
    await server.close();
  }
});
