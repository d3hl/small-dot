import type { Source } from '@small-dot/protocol';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ChatAgentAdapter {
  readTranscript(sessionId: string, limit?: number): Promise<string[]>;
  sendReply(sessionId: string, text: string): Promise<void>;
  onJump?(source: Source): Promise<void>;
}

function extractLinesFromAgentReadOutput(stdout: string): string[] {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const messages = extractMessagesArray(parsed);
    if (messages.length > 0) {
      const lines: string[] = [];
      for (const msg of messages) {
        if (typeof msg === 'string') {
          lines.push(msg);
        } else if (msg && typeof msg === 'object') {
          const rec = msg as Record<string, unknown>;
          const text =
            typeof rec.text === 'string'
              ? rec.text
              : typeof rec.content === 'string'
                ? rec.content
                : typeof rec.message === 'string'
                  ? rec.message
                  : null;
          if (text) {
            lines.push(text);
          }
        }
      }
      if (lines.length > 0) return lines;
    }
  } catch {
    // Fall back to raw text lines if output is not JSON.
  }
  return trimmed.split(/\r?\n/);
}

function extractMessagesArray(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  if (Array.isArray(obj.messages)) return obj.messages;
  if (Array.isArray(obj.items)) return obj.items;
  if (obj.result && typeof obj.result === 'object') {
    const res = obj.result as Record<string, unknown>;
    if (Array.isArray(res.messages)) return res.messages;
    if (Array.isArray(res.items)) return res.items;
  }
  return [];
}

export function createOrcaCliChatAdapter(cliPath?: string): ChatAgentAdapter {
  const bin = cliPath ?? process.env.ORCA_CLI_PATH ?? 'orca';

  return {
    async readTranscript(sessionId: string, limit = 20): Promise<string[]> {
      const { stdout } = await execFileAsync(bin, [
        'agent',
        'read',
        sessionId,
        '--limit',
        String(limit),
        '--json',
      ]);
      return extractLinesFromAgentReadOutput(stdout);
    },

    async sendReply(sessionId: string, text: string): Promise<void> {
      await execFileAsync(bin, ['agent', 'send', sessionId, text, '--json']);
    },
  };
}
