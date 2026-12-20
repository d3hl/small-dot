import type { QuickChoice } from "@small-dot/protocol";

// Matches ANSI CSI, OSC, and single-char escape sequences.
const ANSI_PATTERN =
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

const NUMBERED_OPTION_PATTERN =
  /^(?:[❯>*•-]\s*)?(?:\[(\d+)\]|(\d+)[.)])\s+(.+)$/;
const YES_NO_PATTERN =
  /\[(?:y\/n|yes\/no)\]|\((?:y\/n|yes\/no)\)|\byes\s*\/\s*no\b|\by\/n\b/i;

const MAX_CHOICES = 4;
const MAX_MESSAGE_LENGTH = 400;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, "");
}

export function cleanLines(rawLines: readonly string[]): string[] {
  const result: string[] = [];
  for (const raw of rawLines) {
    for (const part of stripAnsi(raw).split(/\r?\n/)) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        result.push(trimmed);
      }
    }
  }
  return result;
}

function truncateMessage(text: string): string {
  return text.length > MAX_MESSAGE_LENGTH
    ? `${text.slice(0, MAX_MESSAGE_LENGTH - 3)}...`
    : text;
}

export function extractDoneSummary(
  rawLines: readonly string[],
  fallback: string
): string {
  const lines = cleanLines(rawLines);
  if (lines.length === 0) {
    return fallback;
  }
  return truncateMessage(lines.slice(-3).join("\n"));
}

export interface ExtractedPrompt {
  message: string;
  choices?: QuickChoice[];
}

export function extractPromptAndChoices(
  rawLines: readonly string[],
  fallback: string
): ExtractedPrompt {
  const lines = cleanLines(rawLines);
  if (lines.length === 0) {
    return { message: fallback };
  }

  const windowLines = lines.slice(-20);

  // Look for a trailing block of numbered options (allowing at most 1 prompt/footer line after).
  let lastOptionIdx = -1;
  for (
    let i = windowLines.length - 1;
    i >= Math.max(0, windowLines.length - 2);
    i -= 1
  ) {
    if (NUMBERED_OPTION_PATTERN.test(windowLines[i]!)) {
      lastOptionIdx = i;
      break;
    }
  }

  if (lastOptionIdx !== -1) {
    let firstOptionIdx = lastOptionIdx;
    while (
      firstOptionIdx > 0 &&
      NUMBERED_OPTION_PATTERN.test(windowLines[firstOptionIdx - 1]!)
    ) {
      firstOptionIdx -= 1;
    }

    const optionCount = lastOptionIdx - firstOptionIdx + 1;
    if (optionCount >= 2) {
      const choices: QuickChoice[] = [];
      for (
        let i = firstOptionIdx;
        i <= lastOptionIdx && choices.length < MAX_CHOICES;
        i += 1
      ) {
        const match = NUMBERED_OPTION_PATTERN.exec(windowLines[i]!);
        if (!match) continue;
        const num = (match[1] ?? match[2] ?? "").trim();
        const label = (match[3] ?? "").trim();
        if (num.length > 0 && label.length > 0) {
          choices.push({ id: num, label, value: num });
        }
      }

      if (choices.length >= 2) {
        const promptLines = windowLines.slice(
          Math.max(0, firstOptionIdx - 3),
          firstOptionIdx
        );
        const message =
          promptLines.length > 0
            ? truncateMessage(promptLines.join("\n"))
            : fallback;
        return { message, choices };
      }
    }
  }

  const tailLines = windowLines.slice(-3).join("\n");
  if (YES_NO_PATTERN.test(tailLines)) {
    return {
      message: truncateMessage(tailLines),
      choices: [
        { id: "yes", label: "Yes", value: "y" },
        { id: "no", label: "No", value: "n" },
      ],
    };
  }

  return {
    message: truncateMessage(tailLines),
  };
}
