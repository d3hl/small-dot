import { z } from 'zod';

const nonEmptyTrimmedString = z.string().trim().min(1);

export const alertKindSchema = z.enum(['input_needed', 'task_done', 'bot_message']);
export type AlertKind = z.infer<typeof alertKindSchema>;

export const sourceKindSchema = z.enum(['orca_agent', 'orca_bot', 'webhook']);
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

export const wsEnvelopeSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('alert.created'),
    alert: alertSchema,
  }),
  z.object({
    type: z.literal('agent.activity'),
    sourceId: nonEmptyTrimmedString,
    working: z.boolean(),
    workspaceId: nonEmptyTrimmedString.optional(),
  }),
  z.object({
    type: z.literal('reply.send'),
    reply: replySchema,
  }),
  z.object({
    type: z.literal('reply.ack'),
    alertId: nonEmptyTrimmedString,
    ok: z.boolean(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal('jump.request'),
    alertId: nonEmptyTrimmedString,
    source: sourceSchema,
  }),
  z.object({
    type: z.literal('ping'),
    ts: z.number(),
  }),
  z.object({
    type: z.literal('pong'),
    ts: z.number(),
  }),
]);
export type WsEnvelope = z.infer<typeof wsEnvelopeSchema>;

export const ALERT_KIND_LABELS: Record<AlertKind, string> = {
  input_needed: 'Asked you',
  task_done: 'Task done',
  bot_message: 'Bot message',
};

export const DEFAULT_AUTO_COLLAPSE_MS = 8_000;

export const dotStatusSchema = z.enum(['idle', 'working', 'unread_alert']);
export type DotStatus = z.infer<typeof dotStatusSchema>;

export const queueStateSchema = z.object({
  alerts: z.array(alertSchema),
  expanded: z.boolean(),
  dotStatus: dotStatusSchema,
  workingCount: z.number().int().nonnegative(),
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
  quickChoices: ['Ctrl+Alt+1', 'Ctrl+Alt+2', 'Ctrl+Alt+3', 'Ctrl+Alt+4'],
  dismiss: 'Ctrl+Alt+X',
  focusReply: 'Ctrl+Alt+R',
};

export const hotkeyActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('quick_choice'),
    index: z.number().int().min(0).max(3),
  }),
  z.object({
    type: z.literal('dismiss'),
  }),
  z.object({
    type: z.literal('focus_reply'),
  }),
]);
export type HotkeyAction = z.infer<typeof hotkeyActionSchema>;

export function isStickyAlertKind(kind: AlertKind): boolean {
  return kind === 'input_needed';
}

export function alertKindPriority(kind: AlertKind): number {
  return kind === 'input_needed' ? 0 : 1;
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
