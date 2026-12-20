import type { DotStatus } from "@small-dot/protocol";
import type { PointerEventHandler } from "react";

interface DotProps {
  status?: DotStatus;
  unreadCount?: number;
  isDragging?: boolean;
  dndEnabled?: boolean;
  fullscreenActive?: boolean;
  chimeMuted?: boolean;
  onToggleMute?: () => void;
  onClick?: () => void;
  onExpand?: () => void;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  onPointerMove?: PointerEventHandler<HTMLButtonElement>;
  onPointerUp?: PointerEventHandler<HTMLButtonElement>;
  onPointerCancel?: PointerEventHandler<HTMLButtonElement>;
}

function getAriaLabel(
  status: DotStatus,
  unreadCount: number,
  dndEnabled: boolean
): string {
  const suffix = dndEnabled ? " (Do Not Disturb)" : "";
  switch (status) {
    case "unread_alert":
      return unreadCount === 1
        ? `Small Dot — 1 unread Alert${suffix}`
        : `Small Dot — ${unreadCount} unread Alerts${suffix}`;
    case "working":
      return `Small Dot — agent working${suffix}`;
    case "idle":
      return `Small Dot — idle${suffix}`;
  }
}

const INDICATOR_CLASSES: Record<DotStatus, string> = {
  idle: "bg-zinc-500 group-hover:bg-zinc-300",
  working: "animate-pulse bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]",
  unread_alert: "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]",
};

export function Dot({
  status = "idle",
  unreadCount = 0,
  isDragging = false,
  dndEnabled = false,
  fullscreenActive = false,
  chimeMuted = false,
  onToggleMute,
  onClick,
  onExpand,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: DotProps) {
  const hasUnread = status === "unread_alert" && unreadCount > 0;
  const isSuppressed = dndEnabled || fullscreenActive;

  const handleMouseEnter = () => {
    if (!isDragging && !isSuppressed && hasUnread) {
      onExpand?.();
    }
  };

  const handleClick = () => {
    if (onClick) {
      onClick();
    } else if (hasUnread) {
      onExpand?.();
    }
  };

  return (
    <div className="group flex h-4 min-w-20 select-none items-center justify-center rounded-b-xl border border-t-0 border-zinc-800/90 bg-zinc-950/95 px-2 shadow-lg backdrop-blur-md transition-all duration-200 ease-out hover:h-5 hover:min-w-24">
      <button
        type="button"
        data-testid="small-dot"
        data-dot-status={status}
        data-dnd={dndEnabled ? "true" : "false"}
        data-suppressed={isSuppressed ? "true" : "false"}
        data-chime-muted={chimeMuted ? "true" : "false"}
        aria-label={getAriaLabel(status, unreadCount, dndEnabled)}
        onClick={handleClick}
        onMouseEnter={handleMouseEnter}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        className={[
          "flex h-full flex-1 items-center justify-center gap-1.5 px-1 focus:outline-none",
          isDragging ? "cursor-grabbing" : "cursor-grab",
        ].join(" ")}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full transition-colors duration-200 ${
            dndEnabled ? "bg-violet-400/90" : INDICATOR_CLASSES[status]
          }`}
        />
        {dndEnabled && (
          <span
            data-testid="dot-dnd-badge"
            className="text-[9px] font-medium uppercase tracking-wider text-violet-300/90"
          >
            DND
          </span>
        )}
        {hasUnread && (
          <span
            data-testid="dot-unread-badge"
            className="text-[10px] font-semibold leading-none tabular-nums text-amber-300"
          >
            {unreadCount}
          </span>
        )}
      </button>
      {onToggleMute && (
        <button
          type="button"
          data-testid="dot-mute-toggle"
          aria-label={chimeMuted ? "Unmute chime" : "Mute chime"}
          aria-pressed={chimeMuted}
          title={chimeMuted ? "Unmute chime" : "Mute chime"}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onToggleMute();
          }}
          className={[
            "ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded text-[9px] leading-none transition-opacity focus:outline-none",
            chimeMuted
              ? "text-zinc-400 opacity-90 hover:text-zinc-200"
              : "text-zinc-500 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-zinc-200",
          ].join(" ")}
        >
          {chimeMuted ? "🔇" : "🔔"}
        </button>
      )}
    </div>
  );
}
