import type { PointerEventHandler } from 'react';

interface DotProps {
  hasPendingAlert?: boolean;
  isWorking?: boolean;
  isDragging?: boolean;
  onClick?: () => void;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  onPointerMove?: PointerEventHandler<HTMLButtonElement>;
  onPointerUp?: PointerEventHandler<HTMLButtonElement>;
  onPointerCancel?: PointerEventHandler<HTMLButtonElement>;
}

export function Dot({
  hasPendingAlert = false,
  isWorking = false,
  isDragging = false,
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: DotProps) {
  const status = hasPendingAlert ? 'unread' : isWorking ? 'working' : 'idle';
  const ariaLabel = hasPendingAlert
    ? 'Small Dot — unread Alert'
    : isWorking
      ? 'Small Dot — agent working'
      : 'Small Dot — idle';

  return (
    <button
      type="button"
      data-testid="small-dot"
      data-status={status}
      aria-label={ariaLabel}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className={[
        'group flex h-4 w-20 select-none items-center justify-center rounded-b-xl border border-t-0 border-zinc-800/90 bg-zinc-950/95 shadow-lg backdrop-blur-md transition-all duration-200 ease-out hover:h-5 hover:w-24 focus:outline-none',
        isDragging ? 'cursor-grabbing' : 'cursor-grab',
      ].join(' ')}
    >
      <span
        className={[
          'h-1.5 w-1.5 rounded-full transition-colors duration-200',
          hasPendingAlert
            ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
            : isWorking
              ? 'animate-pulse bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]'
              : 'bg-zinc-500 group-hover:bg-zinc-300',
        ].join(' ')}
      />
    </button>
  );
}
