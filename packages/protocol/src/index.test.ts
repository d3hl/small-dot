import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTO_COLLAPSE_MS,
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  DEFAULT_HOTKEY_BINDINGS,
  DEFAULT_SUPPRESSION_STATE,
  alertKindSchema,
  alertSchema,
  bridgeSettingsSaveResultSchema,
  bridgeSettingsSchema,
  bridgeSettingsUpdateSchema,
  chimeEventSchema,
  dotStatusSchema,
  hotkeyActionSchema,
  hotkeyBindingsSchema,
  isStickyAlertKind,
  normalizeHotkeyAccelerator,
  queueStateSchema,
  replyResultSchema,
  replySchema,
  sortAlertsByPriority,
  suppressionStateSchema,
  validateBindHost,
  validateHotkeyBindings,
  validatePort,
  webhookAlertPayloadSchema,
  workingStatusSchema,
  wsEnvelopeSchema,
  type Alert,
} from "./index.js";

describe("@small-dot/protocol", () => {
  it("validates all defined Alert Kinds and rejects unknown kinds", () => {
    expect(alertKindSchema.parse("input_needed")).toBe("input_needed");
    expect(alertKindSchema.parse("task_done")).toBe("task_done");
    expect(alertKindSchema.parse("bot_message")).toBe("bot_message");
    expect(alertKindSchema.safeParse("notification").success).toBe(false);
  });

  it("validates a full Alert with Source and quick choices", () => {
    const parsed = alertSchema.parse({
      id: "alert-1",
      kind: "input_needed",
      source: {
        id: "src-1",
        name: "Claude",
        kind: "orca_agent",
        terminalId: "term-42",
      },
      message: "Should I run the database migration?",
      choices: [
        { id: "c1", label: "Yes", value: "1" },
        { id: "c2", label: "No", value: "2" },
      ],
      createdAt: "2026-12-20T08:00:00Z",
    });

    expect(parsed.source.name).toBe("Claude");
    expect(parsed.choices).toHaveLength(2);
  });

  it("validates webhook Alert payloads with string or structured Source and rejects blank messages", () => {
    const simple = webhookAlertPayloadSchema.parse({
      kind: "bot_message",
      source: "CI Bot",
      message: "Build #42 passed",
    });
    expect(simple.source).toBe("CI Bot");

    const emptyMessage = webhookAlertPayloadSchema.safeParse({
      kind: "bot_message",
      source: "CI Bot",
      message: "   ",
    });
    expect(emptyMessage.success).toBe(false);
  });

  it("validates Reply and WebSocket envelope frames", () => {
    const reply = replySchema.parse({
      alertId: "alert-1",
      text: "Yes",
      choiceId: "c1",
    });
    expect(reply.choiceId).toBe("c1");

    const frame = wsEnvelopeSchema.parse({
      type: "reply.send",
      reply,
    });
    expect(frame.type).toBe("reply.send");
  });

  it("orders Alerts with input_needed ahead of task_done and bot_message, newest-first within the same priority", () => {
    const makeAlert = (
      id: string,
      kind: Alert["kind"],
      createdAt: string
    ): Alert => ({
      id,
      kind,
      source: { id: `src-${id}`, name: `Source ${id}`, kind: "webhook" },
      message: `Message ${id}`,
      createdAt,
    });

    const unsorted: Alert[] = [
      makeAlert("bot-old", "bot_message", "2026-12-20T08:00:01Z"),
      makeAlert("done-mid", "task_done", "2026-12-20T08:00:02Z"),
      makeAlert("input-old", "input_needed", "2026-12-20T08:00:03Z"),
      makeAlert("bot-new", "bot_message", "2026-12-20T08:00:04Z"),
      makeAlert("input-new", "input_needed", "2026-12-20T08:00:05Z"),
    ];

    const sorted = sortAlertsByPriority(unsorted);
    expect(sorted.map((a) => a.id)).toEqual([
      "input-new",
      "input-old",
      "bot-new",
      "done-mid",
      "bot-old",
    ]);
  });

  it("distinguishes sticky vs auto-collapsing Alert Kinds and validates DotStatus & QueueState", () => {
    expect(DEFAULT_AUTO_COLLAPSE_MS).toBe(8_000);
    expect(isStickyAlertKind("input_needed")).toBe(true);
    expect(isStickyAlertKind("task_done")).toBe(false);
    expect(isStickyAlertKind("bot_message")).toBe(false);

    expect(dotStatusSchema.parse("idle")).toBe("idle");
    expect(dotStatusSchema.parse("working")).toBe("working");
    expect(dotStatusSchema.parse("unread_alert")).toBe("unread_alert");
    expect(dotStatusSchema.safeParse("busy").success).toBe(false);

    const state = queueStateSchema.parse({
      alerts: [],
      expanded: false,
      dotStatus: "working",
      workingCount: 2,
    });
    expect(state.dotStatus).toBe("working");
    expect(state.workingCount).toBe(2);
  });

  it("validates jump.request WebSocket frames, ReplyResult, and WorkingStatus", () => {
    const jumpFrame = wsEnvelopeSchema.parse({
      type: "jump.request",
      alertId: "alert-1",
      source: {
        id: "src-1",
        name: "Claude",
        kind: "orca_agent",
        workspaceId: "ws-1",
        terminalId: "term-1",
      },
    });
    expect(jumpFrame.type).toBe("jump.request");

    const okResult = replyResultSchema.parse({ ok: true });
    expect(okResult.ok).toBe(true);

    const errResult = replyResultSchema.parse({
      ok: false,
      error: "Source is disconnected",
    });
    expect(errResult.ok).toBe(false);
    expect(errResult.error).toBe("Source is disconnected");

    const working = workingStatusSchema.parse({
      working: true,
      workingSourceIds: ["src-1"],
    });
    expect(working.working).toBe(true);
    expect(working.workingSourceIds).toEqual(["src-1"]);
  });

  it("validates default HotkeyBindings and HotkeyAction payloads", () => {
    expect(hotkeyBindingsSchema.parse(DEFAULT_HOTKEY_BINDINGS)).toEqual({
      quickChoices: ["Ctrl+Alt+1", "Ctrl+Alt+2", "Ctrl+Alt+3", "Ctrl+Alt+4"],
      dismiss: "Ctrl+Alt+X",
      focusReply: "Ctrl+Alt+R",
    });

    expect(
      hotkeyActionSchema.parse({ type: "quick_choice", index: 0 })
    ).toEqual({
      type: "quick_choice",
      index: 0,
    });
    expect(hotkeyActionSchema.parse({ type: "dismiss" })).toEqual({
      type: "dismiss",
    });
    expect(hotkeyActionSchema.parse({ type: "focus_reply" })).toEqual({
      type: "focus_reply",
    });
    expect(
      hotkeyActionSchema.safeParse({ type: "quick_choice", index: 4 }).success
    ).toBe(false);
  });

  it("validates BridgeSettings schemas, bind host/port, and live hotkey bindings", () => {
    expect(DEFAULT_BRIDGE_HOST).toBe("127.0.0.1");
    expect(DEFAULT_BRIDGE_PORT).toBe(19420);

    const parsed = bridgeSettingsSchema.parse({
      bindHost: "127.0.0.1",
      port: 19420,
      bearerToken: "abcdef0123456789abcdef0123456789",
      allowUnauthenticatedLocalhost: false,
    });
    expect(parsed.port).toBe(19420);

    const update = bridgeSettingsUpdateSchema.parse({
      bindHost: "0.0.0.0",
      port: 20420,
      allowUnauthenticatedLocalhost: true,
    });
    expect(update.allowUnauthenticatedLocalhost).toBe(true);

    const saveResult = bridgeSettingsSaveResultSchema.parse({
      settings: parsed,
      restartRequired: true,
    });
    expect(saveResult.restartRequired).toBe(true);

    expect(validateBindHost("127.0.0.1")).toBeNull();
    expect(validateBindHost("0.0.0.0")).toBeNull();
    expect(validateBindHost("100.64.0.12")).toBeNull();
    expect(validateBindHost("::1")).toBeNull();
    expect(validateBindHost("localhost")).toBeNull();
    expect(validateBindHost("not-an-ip")).not.toBeNull();
    expect(validateBindHost("999.0.0.1")).not.toBeNull();

    expect(validatePort(19420)).toBeNull();
    expect(validatePort(0)).not.toBeNull();
    expect(validatePort(70000)).not.toBeNull();

    expect(normalizeHotkeyAccelerator("ctrl + alt + x")).toEqual({
      ok: true,
      normalized: "Ctrl+Alt+X",
    });
    expect(normalizeHotkeyAccelerator("X").ok).toBe(false);

    const dupErrors = validateHotkeyBindings({
      ...DEFAULT_HOTKEY_BINDINGS,
      dismiss: "ctrl+alt+1",
    });
    expect(dupErrors.dismiss).toMatch(/duplicate/i);
  });

  it("validates SuppressionState, ChimeEvent, and QueueState with suppression", () => {
    expect(DEFAULT_SUPPRESSION_STATE).toEqual({
      dndEnabled: false,
      fullscreenActive: false,
      isSuppressed: false,
      chimeMuted: false,
    });

    const suppression = suppressionStateSchema.parse({
      dndEnabled: true,
      fullscreenActive: false,
      isSuppressed: true,
      chimeMuted: true,
    });
    expect(suppression.isSuppressed).toBe(true);

    const chime = chimeEventSchema.parse({ kind: "input_needed" });
    expect(chime.kind).toBe("input_needed");

    const queue = queueStateSchema.parse({
      alerts: [],
      expanded: false,
      dotStatus: "idle",
      workingCount: 0,
      suppression,
    });
    expect(queue.suppression?.dndEnabled).toBe(true);
  });
});
