import type { DotStatus } from '@small-dot/protocol';
import type { PointerEventHandler } from 'react';

interface DotProps {
  status?: DotStatus;
  unreadCount?: number;
  isDragging?: boolean;
  onClick?: () => void;
  onExpand?: () => void;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  onPointerMove?: PointerEventHandler<HTMLButtonElement>;
  onPointerUp?: PointerEventHandler<HTMLButtonElement>;
  onPointerCancel?: PointerEventHandler<HTMLButtonElement>;
}

function getAriaLabel(status: DotStatus, unreadCount: number): string {
  switch (status) {
    case 'unread_alert':
      return unreadCount === 1
        ? 'Small Dot — 1 unread Alert'
        : `Small Dot — ${unreadCount} unread Alerts`;
    case 'working':
      return 'Small Dot — agent working';
    case 'idle':
      return 'Small Dot — idle';
  }
}

const INDICATOR_CLASSES: Record<DotStatus, string> = {
  idle: 'bg-zinc-500 group-hover:bg-zinc-300',
  working: 'animate-pulse bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.85)]',
  unread_alert: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]',
};

export function Dot({
  status = 'idle',
  unreadCount = 0,
  isDragging = false,
  onClick,
  onExpand,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: DotProps) {
  const hasUnread = status === 'unread_alert' && unreadCount > 0;

  const handleMouseEnter = () => {
    if (!isDragging && hasUnread) {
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
    <button
      type="button"
      data-testid="small-dot"
      data-dot-status={status}
      aria-label={getAriaLabel(status, unreadCount)}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className={[
        'group flex h-4 min-w-20 select-none items-center justify-center gap-1.5 rounded-b-xl border border-t-0 border-zinc-800/90 bg-zinc-950/95 px-3 shadow-lg backdrop-blur-md transition-all duration-200 ease-out hover:h-5 hover:min-w-24 focus:outline-none',
        isDragging ? 'cursor-grabbing' : 'cursor-grab',
      ].join(' ')}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full transition-colors duration-200 ${INDICATOR_CLASSES[status]}`}
      />
      {hasUnread && (
        <span
          data-testid="dot-unread-badge"
          className="text-[10px] font-semibold leading-none tabular-nums text-amber-300"
        >
          {unreadCount}
        </span>
      )}
    </button>
  );
}
