import {
  ALERT_KIND_LABELS,
  DEFAULT_HOTKEY_BINDINGS,
  type Alert,
  type AlertKind,
  type HotkeyBindings,
  type QuickChoice,
  type Reply,
} from "@small-dot/protocol";
import { type FormEvent, useEffect, useRef, useState } from "react";

interface CardProps {
  alert: Alert;
  currentIndex: number;
  totalCount: number;
  hotkeyBindings?: HotkeyBindings;
  focusReplyRequest?: number;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  onPrev: () => void;
  onNext: () => void;
  onDismiss: (alertId: string) => void;
  onReply: (reply: Reply) => void;
  onJumpToOrca: (alertId: string) => void;
  onClearError?: () => void;
  onInteract?: () => void;
}

const BADGE_STYLES: Record<AlertKind, string> = {
  input_needed: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30",
  task_done: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30",
  bot_message: "bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/30",
};

const DOT_STYLES: Record<AlertKind, string> = {
  input_needed: "bg-amber-400",
  task_done: "bg-emerald-400",
  bot_message: "bg-sky-400",
};

export function Card({
  alert,
  currentIndex,
  totalCount,
  hotkeyBindings = DEFAULT_HOTKEY_BINDINGS,
  focusReplyRequest = 0,
  isSubmitting = false,
  errorMessage = null,
  onPrev,
  onNext,
  onDismiss,
  onReply,
  onJumpToOrca,
  onClearError,
  onInteract,
}: CardProps) {
  const [replyText, setReplyText] = useState("");
  const replyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setReplyText("");
  }, [alert.id]);

  useEffect(() => {
    if (focusReplyRequest > 0) {
      replyInputRef.current?.focus();
    }
  }, [focusReplyRequest, alert.id]);

  const choices = alert.choices?.slice(0, 4) ?? [];
  const canJumpToOrca =
    alert.source.kind === "orca_agent" || alert.source.kind === "orca_bot";

  const handleChoiceClick = (choice: QuickChoice) => {
    if (isSubmitting) return;
    onReply({
      alertId: alert.id,
      text: choice.value,
      choiceId: choice.id,
    });
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = replyText.trim();
    if (!trimmed || isSubmitting) return;
    onReply({
      alertId: alert.id,
      text: trimmed,
    });
  };

  return (
    <section
      data-testid="small-dot-card"
      aria-label={`${alert.source.name} Alert`}
      onPointerDown={onInteract}
      className="w-[380px] rounded-b-2xl border border-t-0 border-zinc-800 bg-zinc-950/95 px-4 pt-3 pb-4 text-zinc-100 shadow-2xl backdrop-blur-xl transition-all duration-200 ease-out"
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${DOT_STYLES[alert.kind]}`}
          />
          <span className="truncate text-sm font-semibold text-zinc-100">
            {alert.source.name}
          </span>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${BADGE_STYLES[alert.kind]}`}
          >
            {ALERT_KIND_LABELS[alert.kind]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {totalCount > 1 && (
            <div
              data-testid="alert-pager"
              className="mr-1 flex items-center gap-0.5 rounded-md bg-zinc-900/90 px-1 py-0.5 text-[11px] font-medium text-zinc-300 ring-1 ring-zinc-800"
            >
              <button
                type="button"
                aria-label="Previous Alert"
                disabled={currentIndex <= 0}
                onClick={onPrev}
                className="flex h-5 w-5 items-center justify-center rounded text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                ‹
              </button>
              <span className="min-w-[2.25rem] text-center tabular-nums">
                {currentIndex + 1} / {totalCount}
              </span>
              <button
                type="button"
                aria-label="Next Alert"
                disabled={currentIndex >= totalCount - 1}
                onClick={onNext}
                className="flex h-5 w-5 items-center justify-center rounded text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                ›
              </button>
            </div>
          )}

          {canJumpToOrca && (
            <button
              type="button"
              aria-label="Jump to Orca"
              title="Jump to Orca"
              onClick={() => onJumpToOrca(alert.id)}
              className="rounded-md px-2 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-zinc-600"
            >
              Jump to Orca
            </button>
          )}

          <button
            type="button"
            aria-label="Dismiss Alert"
            title={`Dismiss Alert (${hotkeyBindings.dismiss})`}
            onClick={() => onDismiss(alert.id)}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-zinc-600"
          >
            ×
          </button>
        </div>
      </header>

      <p className="text-sm leading-relaxed text-zinc-200">{alert.message}</p>

      {choices.length > 0 && (
        <div
          className="mt-3 flex flex-wrap gap-1.5"
          role="group"
          aria-label="Quick choices"
        >
          {choices.map((choice, index) => (
            <button
              key={choice.id}
              type="button"
              disabled={isSubmitting}
              onClick={() => handleChoiceClick(choice)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-zinc-900/90 px-2.5 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-zinc-500 hover:bg-zinc-800 focus:outline-none focus:ring-1 focus:ring-amber-400/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 ring-1 ring-zinc-700">
                {hotkeyBindings.quickChoices[index] ?? String(index + 1)}
              </kbd>
              <span>{choice.label}</span>
            </button>
          ))}
        </div>
      )}

      {alert.kind === "input_needed" && (
        <form
          onSubmit={handleFormSubmit}
          className="mt-3 flex items-center gap-1.5"
        >
          <input
            ref={replyInputRef}
            type="text"
            value={replyText}
            disabled={isSubmitting}
            onChange={(event) => {
              setReplyText(event.target.value);
              if (errorMessage) {
                onClearError?.();
              }
            }}
            placeholder={`Type a Reply (${hotkeyBindings.focusReply}) and press Enter…`}
            aria-label="Reply text"
            className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isSubmitting || replyText.trim().length === 0}
            className="shrink-0 rounded-lg bg-amber-500/90 px-2.5 py-1.5 text-xs font-medium text-zinc-950 transition-colors hover:bg-amber-400 focus:outline-none focus:ring-1 focus:ring-amber-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Send
          </button>
        </form>
      )}

      {errorMessage && (
        <p
          role="alert"
          className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300"
        >
          {errorMessage}
        </p>
      )}
    </section>
  );
}
