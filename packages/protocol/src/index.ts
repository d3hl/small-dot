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
