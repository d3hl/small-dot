import {
  DEFAULT_AUTO_COLLAPSE_MS,
  type Alert,
  type DotStatus,
  type QueueState,
} from '@small-dot/protocol';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopBridge, DotStatusEvent } from '../bridge/tauriBridge';
import { SmallDotShell } from '../components/SmallDotShell';

function createStubBridge(initialAlerts: Alert[] = [], initialState?: Partial<QueueState>) {
  const createdListeners = new Set<(alert: Alert) => void>();
  const dismissedListeners = new Set<(alertId: string) => void>();
  const collapsedListeners = new Set<() => void>();
  const expandedListeners = new Set<() => void>();
  const statusListeners = new Set<(event: DotStatusEvent) => void>();

  const dismissAlert = vi.fn(async (alertId: string) => {
    for (const listener of dismissedListeners) {
      listener(alertId);
    }
  });
  const expandCard = vi.fn(async () => {
    for (const listener of expandedListeners) {
      listener();
    }
  });
  const collapseCard = vi.fn(async () => {
    for (const listener of collapsedListeners) {
      listener();
    }
  });

  const bridge: DesktopBridge = {
    getActiveAlerts: vi.fn(async () => initialAlerts),
    getQueueState: vi.fn(async () => ({
      alerts: initialAlerts,
      expanded: initialState?.expanded ?? initialAlerts.length > 0,
      dotStatus:
        initialState?.dotStatus ?? (initialAlerts.length > 0 ? 'unread_alert' : 'idle'),
      workingCount: initialState?.workingCount ?? 0,
    })),
    dismissAlert,
    expandCard,
    collapseCard,
    onAlertCreated(listener) {
      createdListeners.add(listener);
      return () => {
        createdListeners.delete(listener);
      };
    },
    onAlertDismissed(listener) {
      dismissedListeners.add(listener);
      return () => {
        dismissedListeners.delete(listener);
      };
    },
    onCardExpanded(listener) {
      expandedListeners.add(listener);
      return () => {
        expandedListeners.delete(listener);
      };
    },
    onCardCollapsed(listener) {
      collapsedListeners.add(listener);
      return () => {
        collapsedListeners.delete(listener);
      };
    },
    onDotStatusChanged(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
  };

  return {
    bridge,
    dismissAlert,
    expandCard,
    collapseCard,
    emitAlertCreated(alert: Alert) {
      for (const listener of createdListeners) {
        listener(alert);
      }
    },
    emitCardCollapsed() {
      for (const listener of collapsedListeners) {
        listener();
      }
    },
    emitDotStatusChanged(status: DotStatus, unreadCount: number, workingCount: number) {
      for (const listener of statusListeners) {
        listener({ status, unreadCount, workingCount });
      }
    },
  };
}

describe('SmallDotShell (Seam 3 — Dot & Card UI at Tauri IPC boundary)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the idle Dot, expands into a Card on incoming Alert, and collapses on Dismiss', async () => {
    const user = userEvent.setup();
    const { bridge, dismissAlert, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    // Idle state: Dot is visible, Card is not rendered
    const dot = screen.getByTestId('small-dot');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveAttribute('data-dot-status', 'idle');
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();

    // Incoming Alert over IPC expands the Card
    const incomingAlert: Alert = {
      id: 'alert-42',
      kind: 'input_needed',
      source: {
        id: 'webhook:claude',
        name: 'Claude',
        kind: 'webhook',
      },
      message: 'Should I run the database migration?',
      createdAt: '2026-12-20T08:00:00Z',
    };

    act(() => {
      emitAlertCreated(incomingAlert);
    });

    const card = await screen.findByTestId('small-dot-card');
    expect(card).toBeInTheDocument();
    expect(screen.getByText('Claude')).toBeInTheDocument();
    expect(screen.getByText('Asked you')).toBeInTheDocument();
    expect(screen.getByText('Should I run the database migration?')).toBeInTheDocument();

    // Clicking Dismiss (×) clears the Alert and collapses back to the idle Dot
    const dismissButton = screen.getByRole('button', { name: /dismiss alert/i });
    await user.click(dismissButton);

    expect(dismissAlert).toHaveBeenCalledWith('alert-42');
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('small-dot')).toHaveAttribute('data-dot-status', 'idle');
  });

  it('displays the matching Alert Kind badge for task_done and bot_message Alerts', async () => {
    const { bridge, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'alert-done',
        kind: 'task_done',
        source: { id: 'webhook:builder', name: 'Builder', kind: 'webhook' },
        message: 'Release build finished.',
        createdAt: '2026-12-20T08:01:00Z',
      });
    });

    expect(await screen.findByText('Builder')).toBeInTheDocument();
    expect(screen.getByText('Task done')).toBeInTheDocument();
    expect(screen.getByText('Release build finished.')).toBeInTheDocument();
  });

  it('orders mixed Alerts with input_needed first (newest-first within priority) and steps through with a 1 / N pager', async () => {
    const user = userEvent.setup();
    const { bridge, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'bot-1',
        kind: 'bot_message',
        source: { id: 'src-1', name: 'CI Bot', kind: 'webhook' },
        message: 'First bot message',
        createdAt: '2026-12-20T08:00:01Z',
      });
      emitAlertCreated({
        id: 'done-1',
        kind: 'task_done',
        source: { id: 'src-2', name: 'Builder', kind: 'webhook' },
        message: 'Build finished',
        createdAt: '2026-12-20T08:00:02Z',
      });
      emitAlertCreated({
        id: 'input-1',
        kind: 'input_needed',
        source: { id: 'src-3', name: 'Claude 1', kind: 'orca_agent' },
        message: 'Older question?',
        createdAt: '2026-12-20T08:00:03Z',
      });
      emitAlertCreated({
        id: 'input-2',
        kind: 'input_needed',
        source: { id: 'src-4', name: 'Claude 2', kind: 'orca_agent' },
        message: 'Newest question?',
        createdAt: '2026-12-20T08:00:04Z',
      });
    });

    // Highest priority (newest input_needed) displayed first with 1 / 4 pager
    expect(await screen.findByText('Newest question?')).toBeInTheDocument();
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('1 / 4');

    const nextButton = screen.getByRole('button', { name: /next alert/i });
    const prevButton = screen.getByRole('button', { name: /previous alert/i });
    expect(prevButton).toBeDisabled();

    // 2 / 4 -> Older input_needed
    await user.click(nextButton);
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('2 / 4');
    expect(screen.getByText('Older question?')).toBeInTheDocument();

    // 3 / 4 -> Newer informational (task_done)
    await user.click(nextButton);
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('3 / 4');
    expect(screen.getByText('Build finished')).toBeInTheDocument();

    // 4 / 4 -> Older informational (bot_message)
    await user.click(nextButton);
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('4 / 4');
    expect(screen.getByText('First bot message')).toBeInTheDocument();
    expect(nextButton).toBeDisabled();

    // Step back to 3 / 4
    await user.click(prevButton);
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('3 / 4');
    expect(screen.getByText('Build finished')).toBeInTheDocument();
  });

  it('auto-collapses task_done and bot_message Alerts after ~8s leaving an unread Dot cue, and reopens on Dot click or hover', () => {
    vi.useFakeTimers();
    const { bridge, expandCard, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'bot-old',
        kind: 'bot_message',
        source: { id: 'src-1', name: 'CI Bot', kind: 'webhook' },
        message: 'Preview deployed',
        createdAt: '2026-12-20T08:00:01Z',
      });
      emitAlertCreated({
        id: 'done-new',
        kind: 'task_done',
        source: { id: 'src-2', name: 'Builder', kind: 'webhook' },
        message: 'Release build succeeded',
        createdAt: '2026-12-20T08:00:05Z',
      });
    });

    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();
    expect(screen.getByText('Release build succeeded')).toBeInTheDocument();

    // Step to 2 / 2 before auto-collapse so we can verify reopening jumps back to 1 / 2
    fireEvent.click(screen.getByRole('button', { name: /next alert/i }));
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('2 / 2');

    // Advance just before 8s: still expanded
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS - 100);
    });
    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();

    // Advance past 8s: auto-collapses into Dot with unread cue
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();

    const unreadDot = screen.getByTestId('small-dot');
    expect(unreadDot).toHaveAttribute('data-dot-status', 'unread_alert');
    expect(screen.getByTestId('dot-unread-badge')).toHaveTextContent('2');

    // Clicking the Dot reopens the Card back to the highest-priority pending Alert (1 / 2)
    fireEvent.click(unreadDot);
    expect(expandCard).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();
    expect(screen.getByTestId('alert-pager')).toHaveTextContent('1 / 2');
    expect(screen.getByText('Release build succeeded')).toBeInTheDocument();

    // Auto-collapse again, then verify hovering the Dot also reopens the Card
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS);
    });
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId('small-dot'));
    expect(expandCard).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();
    expect(screen.getByText('Release build succeeded')).toBeInTheDocument();
  });

  it('keeps input_needed Alerts sticky beyond 8 seconds until dismissed', () => {
    vi.useFakeTimers();
    const { bridge, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'input-sticky',
        kind: 'input_needed',
        source: { id: 'src-claude', name: 'Claude', kind: 'orca_agent' },
        message: 'Confirm production deploy?',
        createdAt: '2026-12-20T08:00:00Z',
      });
    });

    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS * 3);
    });

    // Still expanded and sticky
    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();
    expect(screen.getByText('Confirm production deploy?')).toBeInTheDocument();

    // Dismissing collapses back to idle Dot
    fireEvent.click(screen.getByRole('button', { name: /dismiss alert/i }));
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('small-dot')).toHaveAttribute('data-dot-status', 'idle');
  });

  it('visually distinguishes idle, agent working, and unread Alert states on the Dot', () => {
    vi.useFakeTimers();
    const { bridge, emitAlertCreated, emitDotStatusChanged } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    // 1. Idle state
    const dot = screen.getByTestId('small-dot');
    expect(dot).toHaveAttribute('data-dot-status', 'idle');
    expect(dot).toHaveAttribute('aria-label', expect.stringMatching(/idle/i));

    // 2. Agent working state
    act(() => {
      emitDotStatusChanged('working', 0, 1);
    });
    expect(screen.getByTestId('small-dot')).toHaveAttribute('data-dot-status', 'working');
    expect(screen.getByTestId('small-dot')).toHaveAttribute(
      'aria-label',
      expect.stringMatching(/working/i),
    );

    // 3. Unread Alert state after informational Alert auto-collapses
    act(() => {
      emitAlertCreated({
        id: 'done-1',
        kind: 'task_done',
        source: { id: 'src-1', name: 'Builder', kind: 'webhook' },
        message: 'Lint passed',
        createdAt: '2026-12-20T08:00:10Z',
      });
    });
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS);
    });

    const unreadDot = screen.getByTestId('small-dot');
    expect(unreadDot).toHaveAttribute('data-dot-status', 'unread_alert');
    expect(unreadDot).toHaveAttribute('aria-label', expect.stringMatching(/unread/i));
    expect(screen.getByTestId('dot-unread-badge')).toHaveTextContent('1');
  });
});
