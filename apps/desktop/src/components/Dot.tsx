interface DotProps {
  hasPendingAlert?: boolean;
  onClick?: () => void;
}

export function Dot({ hasPendingAlert = false, onClick }: DotProps) {
  return (
    <button
      type="button"
      data-testid="small-dot"
      aria-label={hasPendingAlert ? 'Small Dot — unread Alert' : 'Small Dot — idle'}
      onClick={onClick}
      className="group flex h-4 w-20 items-center justify-center rounded-b-xl border border-t-0 border-zinc-800/90 bg-zinc-950/95 shadow-lg backdrop-blur-md transition-all duration-200 ease-out hover:h-5 hover:w-24 focus:outline-none"
    >
      <span
        className={[
          'h-1.5 w-1.5 rounded-full transition-colors duration-200',
          hasPendingAlert
            ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
            : 'bg-zinc-500 group-hover:bg-zinc-300',
        ].join(' ')}
      />
    </button>
  );
}
