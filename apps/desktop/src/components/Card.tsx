import { ALERT_KIND_LABELS, type Alert, type AlertKind } from '@small-dot/protocol';

interface CardProps {
  alert: Alert;
  onDismiss: (alertId: string) => void;
  onInteract?: () => void;
}

const BADGE_STYLES: Record<AlertKind, string> = {
  input_needed: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30',
  task_done: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30',
  bot_message: 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/30',
};

const DOT_STYLES: Record<AlertKind, string> = {
  input_needed: 'bg-amber-400',
  task_done: 'bg-emerald-400',
  bot_message: 'bg-sky-400',
};

export function Card({ alert, onDismiss, onInteract }: CardProps) {
  return (
    <section
      data-testid="small-dot-card"
      aria-label={`${alert.source.name} Alert`}
      onPointerDown={onInteract}
      className="w-[380px] rounded-b-2xl border border-t-0 border-zinc-800 bg-zinc-950/95 px-4 pt-3 pb-4 text-zinc-100 shadow-2xl backdrop-blur-xl transition-all duration-200 ease-out"
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${DOT_STYLES[alert.kind]}`} />
          <span className="truncate text-sm font-semibold text-zinc-100">
            {alert.source.name}
          </span>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${BADGE_STYLES[alert.kind]}`}
          >
            {ALERT_KIND_LABELS[alert.kind]}
          </span>
        </div>

        <button
          type="button"
          aria-label="Dismiss Alert"
          onClick={() => onDismiss(alert.id)}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100 focus:outline-none focus:ring-1 focus:ring-zinc-600"
        >
          ×
        </button>
      </header>

      <p className="text-sm leading-relaxed text-zinc-200">{alert.message}</p>
    </section>
  );
}
