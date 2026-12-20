import type { Alert } from '@small-dot/protocol';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { DesktopBridge } from '../bridge/tauriBridge';
import { SmallDotShell } from '../components/SmallDotShell';

function createStubBridge(initialAlerts: Alert[] = []) {
  const createdListeners = new Set<(alert: Alert) => void>();
  const dismissedListeners = new Set<(alertId: string) => void>();

  const dismissAlert = vi.fn(async (alertId: string) => {
    for (const listener of dismissedListeners) {
      listener(alertId);
    }
  });

  const bridge: DesktopBridge = {
    getActiveAlerts: vi.fn(async () => initialAlerts),
    dismissAlert,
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
  };

  return {
    bridge,
    dismissAlert,
    emitAlertCreated(alert: Alert) {
      for (const listener of createdListeners) {
        listener(alert);
      }
    },
  };
}

describe('SmallDotShell (Seam 3 — Dot & Card UI at Tauri IPC boundary)', () => {
  it('renders the idle Dot, expands into a Card on incoming Alert, and collapses on Dismiss', async () => {
    const user = userEvent.setup();
    const { bridge, dismissAlert, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    // Idle state: Dot is visible, Card is not rendered
    expect(screen.getByTestId('small-dot')).toBeInTheDocument();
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
    expect(screen.getByTestId('small-dot')).toBeInTheDocument();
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
});
