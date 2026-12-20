import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import WebSocket from "ws";
import type { OrcaWorkerApi, PluginEvents } from "orca/worker";
import {
  wsEnvelopeSchema,
  type Alert,
  type Reply,
  type Source,
  type WsEnvelope,
} from "@small-dot/protocol";
import { createOrcaCliChatAdapter, type ChatAgentAdapter } from "./chatAdapter";
import { extractDoneSummary, extractPromptAndChoices } from "./transcript";

export type { ChatAgentAdapter } from "./chatAdapter";

const DEFAULT_BRIDGE_URL = "ws://127.0.0.1:19420/ws";
const DEFAULT_RECONNECT_BASE_MS = 1_000;
const DEFAULT_RECONNECT_MAX_MS = 30_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const TERMINAL_READ_MAX_LINES = 60;

const CHAT_READ_LIMIT = 20;

export interface WorkerOptions {
  chatAdapter?: ChatAgentAdapter;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  heartbeatIntervalMs?: number;
}

export type WorkerModule = {
  default: (orca: OrcaWorkerApi) => Promise<void>;
  deactivate: () => Promise<void>;
};

interface BridgeConfig {
  bridgeUrl: string;
  bearerToken: string;
}

type AgentStatusChangedEvent = PluginEvents["agent.status.changed"];

async function readFallbackConfigFile(): Promise<Partial<BridgeConfig>> {
  const configPath =
    process.env.SMALL_DOT_CONFIG_PATH?.trim() ||
    path.join(
      process.env.XDG_CONFIG_HOME?.trim() || path.join(homedir(), ".config"),
      "small-dot",
      "bridge.json"
    );

  try {
    const raw = await readFile(configPath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return {};
    }
    const obj = parsed as Record<string, unknown>;
    const result: Partial<BridgeConfig> = {};
    if (typeof obj.bridgeUrl === "string" && obj.bridgeUrl.trim().length > 0) {
      result.bridgeUrl = obj.bridgeUrl.trim();
    }
    if (
      typeof obj.bearerToken === "string" &&
      obj.bearerToken.trim().length > 0
    ) {
      result.bearerToken = obj.bearerToken.trim();
    }
    return result;
  } catch {
    return {};
  }
}

async function loadBridgeConfig(orca: OrcaWorkerApi): Promise<BridgeConfig> {
  const { settings } = await orca.host.call("settings.get");
  const fileConfig = await readFallbackConfigFile();

  const rawUrl =
    typeof settings.bridgeUrl === "string" ? settings.bridgeUrl.trim() : "";
  const envUrl = process.env.SMALL_DOT_BRIDGE_URL?.trim() ?? "";
  const bridgeUrl =
    rawUrl || envUrl || fileConfig.bridgeUrl || DEFAULT_BRIDGE_URL;

  let bearerToken = "";
  try {
    const secret = await orca.host.call("secrets.get", { key: "bearerToken" });
    if (typeof secret.value === "string" && secret.value.trim().length > 0) {
      bearerToken = secret.value.trim();
    }
  } catch {
    // Headless Linux or unavailable keyring falls back to settings/env/config file.
  }

  if (bearerToken.length === 0 && typeof settings.bearerToken === "string") {
    bearerToken = settings.bearerToken.trim();
  }
  if (bearerToken.length === 0) {
    bearerToken =
      process.env.SMALL_DOT_BEARER_TOKEN?.trim() ||
      fileConfig.bearerToken ||
      "";
  }

  return { bridgeUrl, bearerToken };
}

function buildSource(event: AgentStatusChangedEvent): Source {
  const id = event.terminalId ?? event.sessionId ?? event.paneKey;
  const name =
    event.title?.trim() ||
    (event.terminalId ? `Agent (${event.terminalId})` : "Orca Agent");
  const source: Source = {
    id,
    name,
    kind: "orca_agent",
  };
  if (event.workspaceId) {
    source.workspaceId = event.workspaceId;
  }
  if (event.terminalId) {
    source.terminalId = event.terminalId;
  }
  if (event.sessionId) {
    source.sessionId = event.sessionId;
  }
  return source;
}

export function createWorker(options: WorkerOptions = {}): WorkerModule {
  const chatAdapter = options.chatAdapter ?? createOrcaCliChatAdapter();
  const reconnectBaseMs = options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS;
  const reconnectMaxMs = options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;

  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectAttempt = 0;
  let active = false;
  let api: OrcaWorkerApi | null = null;
  let config: BridgeConfig = { bridgeUrl: DEFAULT_BRIDGE_URL, bearerToken: "" };
  const pendingOutbound: WsEnvelope[] = [];
  const MAX_PENDING_OUTBOUND = 50;
  const alertSources = new Map<string, Source>();
  const MAX_TRACKED_ALERTS = 200;

  const rememberAlertSource = (alertId: string, source: Source): void => {
    if (alertSources.size >= MAX_TRACKED_ALERTS) {
      const oldestKey = alertSources.keys().next().value;
      if (oldestKey !== undefined) {
        alertSources.delete(oldestKey);
      }
    }
    alertSources.set(alertId, source);
  };

  const safeStatusUpdate = (
    text: string,
    tone: "neutral" | "success" | "warning" | "danger",
    tooltip: string
  ): void => {
    if (!active || !api) return;
    void api.host
      .call("statusBar.update", {
        id: "connection",
        text,
        icon: "plug",
        tone,
        tooltip,
      })
      .catch(() => {
        // Ignore status bar errors during teardown.
      });
  };

  const sendEnvelope = (
    envelope: WsEnvelope,
    queueIfDisconnected = true
  ): boolean => {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      if (
        queueIfDisconnected &&
        envelope.type !== "ping" &&
        envelope.type !== "pong"
      ) {
        if (pendingOutbound.length >= MAX_PENDING_OUTBOUND) {
          pendingOutbound.shift();
        }
        pendingOutbound.push(envelope);
      }
      return false;
    }
    socket.send(JSON.stringify(envelope));
    return true;
  };

  const flushPendingOutbound = (): void => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    while (pendingOutbound.length > 0 && socket.readyState === WebSocket.OPEN) {
      const next = pendingOutbound.shift()!;
      socket.send(JSON.stringify(next));
    }
  };

  const clearTimers = (): void => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const scheduleReconnect = (): void => {
    if (!active || reconnectTimer !== null) return;
    const delay = Math.min(
      reconnectBaseMs * 2 ** reconnectAttempt,
      reconnectMaxMs
    );
    reconnectAttempt += 1;
    safeStatusUpdate(
      "Small Dot",
      "warning",
      `Reconnecting to ${config.bridgeUrl} in ${delay}ms`
    );
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    reconnectTimer.unref?.();
  };

  const startHeartbeat = (): void => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
    }
    heartbeatTimer = setInterval(() => {
      sendEnvelope({ type: "ping", ts: Date.now() });
    }, heartbeatIntervalMs);
    heartbeatTimer.unref?.();
  };

  const readRecentLines = async (
    orca: OrcaWorkerApi,
    event: AgentStatusChangedEvent
  ): Promise<string[]> => {
    if (event.terminalId) {
      try {
        const res = await orca.host.call("terminal.read", {
          terminalId: event.terminalId,
          maxLines: TERMINAL_READ_MAX_LINES,
        });
        return res.lines;
      } catch {
        return [];
      }
    }
    if (event.sessionId) {
      try {
        return await chatAdapter.readTranscript(
          event.sessionId,
          CHAT_READ_LIMIT
        );
      } catch {
        return [];
      }
    }
    return [];
  };

  const handleAgentStatusChanged = async (
    orca: OrcaWorkerApi,
    event: AgentStatusChangedEvent
  ): Promise<void> => {
    const source = buildSource(event);
    const activityEnvelope: WsEnvelope = event.workspaceId
      ? {
          type: "agent.activity",
          sourceId: source.id,
          working: event.state === "working",
          workspaceId: event.workspaceId,
        }
      : {
          type: "agent.activity",
          sourceId: source.id,
          working: event.state === "working",
        };

    sendEnvelope(activityEnvelope);

    if (event.state === "waiting" || event.state === "blocked") {
      const lines = await readRecentLines(orca, event);
      const extracted = extractPromptAndChoices(
        lines,
        "Agent is waiting for input"
      );
      const alert: Alert = {
        id: randomUUID(),
        kind: "input_needed",
        source,
        message: extracted.message,
        ...(extracted.choices ? { choices: extracted.choices } : {}),
        createdAt: new Date(event.receivedAt || Date.now()).toISOString(),
      };
      rememberAlertSource(alert.id, source);
      sendEnvelope({ type: "alert.created", alert });
      return;
    }

    if (event.state === "done") {
      const lines = await readRecentLines(orca, event);
      const outcomeSuffix =
        event.mainAgent?.outcome && event.mainAgent.outcome !== "success"
          ? ` (${event.mainAgent.outcome})`
          : "";
      const fallback = `Task finished${outcomeSuffix}`;
      const message = extractDoneSummary(lines, fallback);
      const alert: Alert = {
        id: randomUUID(),
        kind: "task_done",
        source,
        message,
        createdAt: new Date(event.receivedAt || Date.now()).toISOString(),
      };
      rememberAlertSource(alert.id, source);
      sendEnvelope({ type: "alert.created", alert });
    }
  };

  const handleReplySend = async (
    orca: OrcaWorkerApi,
    reply: Reply
  ): Promise<void> => {
    const source = alertSources.get(reply.alertId);
    if (!source) {
      sendEnvelope({
        type: "reply.ack",
        alertId: reply.alertId,
        ok: false,
        error: `Unknown alert id: ${reply.alertId}`,
      });
      return;
    }

    try {
      if (source.terminalId) {
        const res = await orca.host.call("terminal.sendText", {
          terminalId: source.terminalId,
          text: reply.text,
          enter: true,
        });
        if (res.accepted) {
          sendEnvelope({ type: "reply.ack", alertId: reply.alertId, ok: true });
        } else {
          sendEnvelope({
            type: "reply.ack",
            alertId: reply.alertId,
            ok: false,
            error: `Terminal ${source.terminalId} did not accept input`,
          });
        }
        return;
      }

      if (source.sessionId) {
        await chatAdapter.sendReply(source.sessionId, reply.text);
        sendEnvelope({ type: "reply.ack", alertId: reply.alertId, ok: true });
        return;
      }

      sendEnvelope({
        type: "reply.ack",
        alertId: reply.alertId,
        ok: false,
        error: `Alert source ${source.id} has no reply target`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendEnvelope({
        type: "reply.ack",
        alertId: reply.alertId,
        ok: false,
        error: message,
      });
    }
  };

  const handleJumpRequest = async (
    orca: OrcaWorkerApi,
    source: Source
  ): Promise<void> => {
    try {
      if (source.terminalId) {
        await orca.host.call("terminal.focus", {
          terminalId: source.terminalId,
        });
      } else if (source.workspaceId) {
        await orca.host.call("workspace.open", {
          workspaceId: source.workspaceId,
        });
      } else if (chatAdapter.onJump) {
        await chatAdapter.onJump(source);
      } else {
        orca.log(`jump.request: no terminalId or workspaceId for ${source.id}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      orca.log(`jump.request failed for ${source.id}: ${message}`);
    }
  };

  const handleIncomingMessage = async (
    raw: WebSocket.RawData
  ): Promise<void> => {
    if (!api) return;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.toString());
    } catch {
      return;
    }
    const parsed = wsEnvelopeSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return;
    }
    const envelope = parsed.data;
    if (envelope.type === "ping") {
      sendEnvelope({ type: "pong", ts: envelope.ts }, false);
    } else if (envelope.type === "reply.send") {
      await handleReplySend(api, envelope.reply);
    } else if (envelope.type === "jump.request") {
      await handleJumpRequest(api, envelope.source);
    }
  };

  const connect = (): void => {
    if (!active) return;

    const headers =
      config.bearerToken.length > 0
        ? { Authorization: `Bearer ${config.bearerToken}` }
        : undefined;

    const ws = new WebSocket(
      config.bridgeUrl,
      headers ? { headers } : undefined
    );
    socket = ws;

    ws.on("open", () => {
      if (!active || socket !== ws) {
        ws.close();
        return;
      }
      reconnectAttempt = 0;
      safeStatusUpdate(
        "Small Dot",
        "success",
        `Connected to ${config.bridgeUrl}`
      );
      flushPendingOutbound();
      startHeartbeat();
    });

    ws.on("message", (data) => {
      void handleIncomingMessage(data);
    });

    ws.on("close", () => {
      if (socket === ws) {
        socket = null;
      }
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      scheduleReconnect();
    });

    ws.on("error", () => {
      // 'close' event follows and schedules reconnect.
    });
  };

  const activate = async (orca: OrcaWorkerApi): Promise<void> => {
    active = true;
    api = orca;
    config = await loadBridgeConfig(orca);

    await orca.host.call("statusBar.update", {
      id: "connection",
      text: "Small Dot",
      icon: "plug",
      tone: "neutral",
      tooltip: `Connecting to ${config.bridgeUrl}`,
    });

    orca.events.on("agent.status.changed", (event) =>
      handleAgentStatusChanged(orca, event)
    );

    connect();
  };

  const deactivate = async (): Promise<void> => {
    active = false;
    clearTimers();
    if (socket) {
      const ws = socket;
      socket = null;
      ws.removeAllListeners();
      ws.on("error", () => {
        // Swallow expected close-before-open error during teardown.
      });
      ws.terminate();
    }
    pendingOutbound.length = 0;
    alertSources.clear();
    api = null;
  };

  return {
    default: activate,
    deactivate,
  };
}

const defaultWorker = createWorker();

export default defaultWorker.default;
export const deactivate = defaultWorker.deactivate;
