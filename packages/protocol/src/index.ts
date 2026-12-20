import { z } from "zod";

const nonEmptyTrimmedString = z.string().trim().min(1);

export const alertKindSchema = z.enum([
  "input_needed",
  "task_done",
  "bot_message",
]);
export type AlertKind = z.infer<typeof alertKindSchema>;

export const sourceKindSchema = z.enum(["orca_agent", "orca_bot", "webhook"]);
export type SourceKind = z.infer<typeof sourceKindSchema>;

export const sourceSchema = z.object({
  id: nonEmptyTrimmedString,
  name: nonEmptyTrimmedString,
  kind: sourceKindSchema,
  workspaceId: nonEmptyTrimmedString.optional(),
  terminalId: nonEmptyTrimmedString.optional(),
  sessionId: nonEmptyTrimmedString.optional(),
});
export type Source = z.infer<typeof sourceSchema>;

export const quickChoiceSchema = z.object({
  id: nonEmptyTrimmedString,
  label: nonEmptyTrimmedString,
  value: nonEmptyTrimmedString,
});
export type QuickChoice = z.infer<typeof quickChoiceSchema>;

export const alertSchema = z.object({
  id: nonEmptyTrimmedString,
  kind: alertKindSchema,
  source: sourceSchema,
  message: nonEmptyTrimmedString,
  choices: z.array(quickChoiceSchema).max(4).optional(),
  createdAt: nonEmptyTrimmedString,
});
export type Alert = z.infer<typeof alertSchema>;

export const replySchema = z.object({
  alertId: nonEmptyTrimmedString,
  text: nonEmptyTrimmedString,
  choiceId: nonEmptyTrimmedString.optional(),
});
export type Reply = z.infer<typeof replySchema>;

export const replyResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
});
export type ReplyResult = z.infer<typeof replyResultSchema>;

export const workingStatusSchema = z.object({
  working: z.boolean(),
  workingSourceIds: z.array(nonEmptyTrimmedString),
});
export type WorkingStatus = z.infer<typeof workingStatusSchema>;

export const webhookAlertPayloadSchema = z.object({
  kind: alertKindSchema,
  source: z.union([nonEmptyTrimmedString, sourceSchema]),
  message: nonEmptyTrimmedString,
  choices: z.array(quickChoiceSchema).max(4).optional(),
});
export type WebhookAlertPayload = z.infer<typeof webhookAlertPayloadSchema>;

export const wsEnvelopeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("alert.created"),
    alert: alertSchema,
  }),
  z.object({
    type: z.literal("agent.activity"),
    sourceId: nonEmptyTrimmedString,
    working: z.boolean(),
    workspaceId: nonEmptyTrimmedString.optional(),
  }),
  z.object({
    type: z.literal("reply.send"),
    reply: replySchema,
  }),
  z.object({
    type: z.literal("reply.ack"),
    alertId: nonEmptyTrimmedString,
    ok: z.boolean(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("jump.request"),
    alertId: nonEmptyTrimmedString,
    source: sourceSchema,
  }),
  z.object({
    type: z.literal("ping"),
    ts: z.number(),
  }),
  z.object({
    type: z.literal("pong"),
    ts: z.number(),
  }),
]);
export type WsEnvelope = z.infer<typeof wsEnvelopeSchema>;

export const ALERT_KIND_LABELS: Record<AlertKind, string> = {
  input_needed: "Asked you",
  task_done: "Task done",
  bot_message: "Bot message",
};

export const DEFAULT_AUTO_COLLAPSE_MS = 8_000;

export const dotStatusSchema = z.enum(["idle", "working", "unread_alert"]);
export type DotStatus = z.infer<typeof dotStatusSchema>;

export const suppressionStateSchema = z.object({
  dndEnabled: z.boolean(),
  fullscreenActive: z.boolean(),
  isSuppressed: z.boolean(),
  chimeMuted: z.boolean(),
});
export type SuppressionState = z.infer<typeof suppressionStateSchema>;

export const DEFAULT_SUPPRESSION_STATE: SuppressionState = {
  dndEnabled: false,
  fullscreenActive: false,
  isSuppressed: false,
  chimeMuted: false,
};

export const chimeEventSchema = z.object({
  kind: alertKindSchema,
});
export type ChimeEvent = z.infer<typeof chimeEventSchema>;

export const queueStateSchema = z.object({
  alerts: z.array(alertSchema),
  expanded: z.boolean(),
  dotStatus: dotStatusSchema,
  workingCount: z.number().int().nonnegative(),
  suppression: suppressionStateSchema.optional(),
});
export type QueueState = z.infer<typeof queueStateSchema>;

export const hotkeyBindingsSchema = z.object({
  quickChoices: z.tuple([
    nonEmptyTrimmedString,
    nonEmptyTrimmedString,
    nonEmptyTrimmedString,
    nonEmptyTrimmedString,
  ]),
  dismiss: nonEmptyTrimmedString,
  focusReply: nonEmptyTrimmedString,
});
export type HotkeyBindings = z.infer<typeof hotkeyBindingsSchema>;

export const DEFAULT_HOTKEY_BINDINGS: HotkeyBindings = {
  quickChoices: ["Ctrl+Alt+1", "Ctrl+Alt+2", "Ctrl+Alt+3", "Ctrl+Alt+4"],
  dismiss: "Ctrl+Alt+X",
  focusReply: "Ctrl+Alt+R",
};

export const hotkeyActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("quick_choice"),
    index: z.number().int().min(0).max(3),
  }),
  z.object({
    type: z.literal("dismiss"),
  }),
  z.object({
    type: z.literal("focus_reply"),
  }),
]);
export type HotkeyAction = z.infer<typeof hotkeyActionSchema>;

export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 19420;

export const bridgeSettingsSchema = z.object({
  bindHost: nonEmptyTrimmedString,
  port: z.number().int().min(1).max(65535),
  bearerToken: nonEmptyTrimmedString,
  allowUnauthenticatedLocalhost: z.boolean(),
  chimeMuted: z.boolean().optional(),
});
export type BridgeSettings = z.infer<typeof bridgeSettingsSchema>;

export const bridgeSettingsUpdateSchema = z.object({
  bindHost: nonEmptyTrimmedString,
  port: z.number().int().min(1).max(65535),
  allowUnauthenticatedLocalhost: z.boolean(),
});
export type BridgeSettingsUpdate = z.infer<typeof bridgeSettingsUpdateSchema>;

export const bridgeSettingsSaveResultSchema = z.object({
  settings: bridgeSettingsSchema,
  restartRequired: z.boolean(),
});
export type BridgeSettingsSaveResult = z.infer<
  typeof bridgeSettingsSaveResultSchema
>;

function isValidIpv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) {
    return false;
  }
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) {
      return false;
    }
    const n = Number(part);
    return n >= 0 && n <= 255;
  });
}

function isValidIpv6(value: string): boolean {
  if (!value.includes(":") || !/^[0-9a-fA-F:]+$/.test(value)) {
    return false;
  }
  const doubleColons = value.split("::");
  if (doubleColons.length > 2) {
    return false;
  }
  const groups = value.split(":").filter((part) => part.length > 0);
  if (doubleColons.length === 1 && groups.length !== 8) {
    return false;
  }
  if (doubleColons.length === 2 && groups.length > 7) {
    return false;
  }
  return groups.every((group) => group.length >= 1 && group.length <= 4);
}

export function validateBindHost(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "Bind address must not be empty";
  }
  if (trimmed.toLowerCase() === "localhost") {
    return null;
  }
  if (isValidIpv4(trimmed) || isValidIpv6(trimmed)) {
    return null;
  }
  return "Enter a valid IPv4/IPv6 address (e.g. 127.0.0.1, 0.0.0.0, or Tailscale IP)";
}

export function validatePort(port: number): string | null {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return "Port must be an integer between 1 and 65535";
  }
  return null;
}

const MODIFIER_ORDER: Record<string, [number, string]> = {
  ctrl: [0, "Ctrl"],
  control: [0, "Ctrl"],
  cmdorctrl: [0, "Ctrl"],
  commandorcontrol: [0, "Ctrl"],
  alt: [1, "Alt"],
  option: [1, "Alt"],
  shift: [2, "Shift"],
  super: [3, "Super"],
  meta: [3, "Super"],
  win: [3, "Super"],
  cmd: [3, "Super"],
  command: [3, "Super"],
};

const NAMED_KEYS: Record<string, string> = {
  space: "Space",
  enter: "Enter",
  return: "Enter",
  esc: "Escape",
  escape: "Escape",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  ins: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pgup: "PageUp",
  pagedown: "PageDown",
  pgdn: "PageDown",
  up: "Up",
  arrowup: "Up",
  down: "Down",
  arrowdown: "Down",
  left: "Left",
  arrowleft: "Left",
  right: "Right",
  arrowright: "Right",
};

function normalizeKeyToken(token: string): string | null {
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.length === 1 && /^[a-zA-Z0-9]$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  const lower = trimmed.toLowerCase();
  const fMatch = /^f(\d{1,2})$/.exec(lower);
  if (fMatch) {
    const num = Number(fMatch[1]);
    if (num >= 1 && num <= 24) {
      return `F${num}`;
    }
  }
  return NAMED_KEYS[lower] ?? null;
}

export type AcceleratorValidationResult =
  { ok: true; normalized: string } | { ok: false; error: string };

export function normalizeHotkeyAccelerator(
  raw: string
): AcceleratorValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Hotkey must not be empty" };
  }

  const modifiers = new Map<number, string>();
  let key: string | null = null;

  for (const part of trimmed.split("+")) {
    const token = part.trim();
    if (!token) {
      return { ok: false, error: "Hotkey contains an empty token" };
    }
    const mod = MODIFIER_ORDER[token.toLowerCase()];
    if (mod) {
      if (modifiers.has(mod[0])) {
        return { ok: false, error: `Duplicate modifier ${mod[1]}` };
      }
      modifiers.set(mod[0], mod[1]);
      continue;
    }
    const normalizedKey = normalizeKeyToken(token);
    if (normalizedKey) {
      if (key !== null) {
        return {
          ok: false,
          error: "Hotkey must contain exactly one non-modifier key",
        };
      }
      key = normalizedKey;
      continue;
    }
    return { ok: false, error: `Unsupported key or modifier '${token}'` };
  }

  if (modifiers.size === 0) {
    return {
      ok: false,
      error: "Include at least one modifier (Ctrl, Alt, Shift, or Super)",
    };
  }
  if (!key) {
    return { ok: false, error: "Include a non-modifier key" };
  }

  const orderedModifiers = [...modifiers.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, label]) => label);
  return { ok: true, normalized: [...orderedModifiers, key].join("+") };
}

export type HotkeyFieldKey =
  | "quickChoices.0"
  | "quickChoices.1"
  | "quickChoices.2"
  | "quickChoices.3"
  | "dismiss"
  | "focusReply";

export type HotkeyValidationErrors = Partial<Record<HotkeyFieldKey, string>>;

export function validateHotkeyBindings(
  bindings: HotkeyBindings
): HotkeyValidationErrors {
  const errors: HotkeyValidationErrors = {};
  const entries: Array<[HotkeyFieldKey, string]> = [
    ["quickChoices.0", bindings.quickChoices[0]],
    ["quickChoices.1", bindings.quickChoices[1]],
    ["quickChoices.2", bindings.quickChoices[2]],
    ["quickChoices.3", bindings.quickChoices[3]],
    ["dismiss", bindings.dismiss],
    ["focusReply", bindings.focusReply],
  ];

  const seen = new Map<string, HotkeyFieldKey>();
  for (const [field, raw] of entries) {
    const result = normalizeHotkeyAccelerator(raw);
    if (!result.ok) {
      errors[field] = result.error;
      continue;
    }
    const existing = seen.get(result.normalized);
    if (existing) {
      errors[field] = `Duplicate hotkey binding (${result.normalized})`;
    } else {
      seen.set(result.normalized, field);
    }
  }

  return errors;
}

export function isStickyAlertKind(kind: AlertKind): boolean {
  return kind === "input_needed";
}

export function alertKindPriority(kind: AlertKind): number {
  return kind === "input_needed" ? 0 : 1;
}

export function sortAlertsByPriority(alerts: readonly Alert[]): Alert[] {
  return [...alerts].sort((a, b) => {
    const priorityDiff = alertKindPriority(a.kind) - alertKindPriority(b.kind);
    if (priorityDiff !== 0) {
      return priorityDiff;
    }
    const timeA = Date.parse(a.createdAt);
    const timeB = Date.parse(b.createdAt);
    if (!Number.isNaN(timeA) && !Number.isNaN(timeB) && timeA !== timeB) {
      return timeB - timeA;
    }
    return 0;
  });
}
