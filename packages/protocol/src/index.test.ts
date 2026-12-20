import { describe, expect, it } from 'vitest';
import {
  alertKindSchema,
  alertSchema,
  replyResultSchema,
  replySchema,
  webhookAlertPayloadSchema,
  workingStatusSchema,
  wsEnvelopeSchema,
} from './index.js';

describe('@small-dot/protocol', () => {
  it('validates all defined Alert Kinds and rejects unknown kinds', () => {
    expect(alertKindSchema.parse('input_needed')).toBe('input_needed');
    expect(alertKindSchema.parse('task_done')).toBe('task_done');
    expect(alertKindSchema.parse('bot_message')).toBe('bot_message');
    expect(alertKindSchema.safeParse('notification').success).toBe(false);
  });

  it('validates a full Alert with Source and quick choices', () => {
    const parsed = alertSchema.parse({
      id: 'alert-1',
      kind: 'input_needed',
      source: {
        id: 'src-1',
        name: 'Claude',
        kind: 'orca_agent',
        terminalId: 'term-42',
      },
      message: 'Should I run the database migration?',
      choices: [
        { id: 'c1', label: 'Yes', value: '1' },
        { id: 'c2', label: 'No', value: '2' },
      ],
      createdAt: '2026-12-20T08:00:00Z',
    });

    expect(parsed.source.name).toBe('Claude');
    expect(parsed.choices).toHaveLength(2);
  });

  it('validates webhook Alert payloads with string or structured Source and rejects blank messages', () => {
    const simple = webhookAlertPayloadSchema.parse({
      kind: 'bot_message',
      source: 'CI Bot',
      message: 'Build #42 passed',
    });
    expect(simple.source).toBe('CI Bot');

    const emptyMessage = webhookAlertPayloadSchema.safeParse({
      kind: 'bot_message',
      source: 'CI Bot',
      message: '   ',
    });
    expect(emptyMessage.success).toBe(false);
  });

  it('validates Reply and WebSocket envelope frames', () => {
    const reply = replySchema.parse({
      alertId: 'alert-1',
      text: 'Yes',
      choiceId: 'c1',
    });
    expect(reply.choiceId).toBe('c1');

    const frame = wsEnvelopeSchema.parse({
      type: 'reply.send',
      reply,
    });
    expect(frame.type).toBe('reply.send');
  });

  it('validates jump.request WebSocket frames, ReplyResult, and WorkingStatus', () => {
    const jumpFrame = wsEnvelopeSchema.parse({
      type: 'jump.request',
      alertId: 'alert-1',
      source: {
        id: 'src-1',
        name: 'Claude',
        kind: 'orca_agent',
        workspaceId: 'ws-1',
        terminalId: 'term-1',
      },
    });
    expect(jumpFrame.type).toBe('jump.request');

    const okResult = replyResultSchema.parse({ ok: true });
    expect(okResult.ok).toBe(true);

    const errResult = replyResultSchema.parse({
      ok: false,
      error: 'Source is disconnected',
    });
    expect(errResult.ok).toBe(false);
    expect(errResult.error).toBe('Source is disconnected');

    const working = workingStatusSchema.parse({
      working: true,
      workingSourceIds: ['src-1'],
    });
    expect(working.working).toBe(true);
    expect(working.workingSourceIds).toEqual(['src-1']);
  });
});
