import type { Alert, Reply, ReplyResult, WorkingStatus } from '@small-dot/protocol';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { DesktopBridge, PlacementContext } from '../bridge/tauriBridge';
import { SmallDotShell } from '../components/SmallDotShell';

const PRIMARY_MONITOR = {
  id: 'DISPLAY1',
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  isPrimary: true,
};
const SECONDARY_MONITOR = {
  id: 'DISPLAY2',
  x: 1920,
  y: -120,
  width: 2560,
  height: 1440,
  isPrimary: false,
};
const DUAL_MONITORS = [PRIMARY_MONITOR, SECONDARY_MONITOR];

const DEFAULT_PLACEMENT_CONTEXT: PlacementContext = {
  monitors: DUAL_MONITORS,
  windowWidth: 420,
  windowX: 750,
  windowY: 0,
  placement: { monitorId: 'DISPLAY1', normalizedX: 0.5 },
};

interface StubBridgeOptions {
  initialAlerts?: Alert[];
  initialWorkingStatus?: WorkingStatus;
  placementContext?: PlacementContext;
  onSubmitReply?: (reply: Reply) => Promise<ReplyResult>;
  onJumpToAlert?: (alertId: string) => Promise<ReplyResult>;
}

function createStubBridge(options: StubBridgeOptions = {}) {
  const {
    initialAlerts = [],
    initialWorkingStatus = { working: false, workingSourceIds: [] },
    placementContext = DEFAULT_PLACEMENT_CONTEXT,
  } = options;
  const createdListeners = new Set<(alert: Alert) => void>();
  const dismissedListeners = new Set<(alertId: string) => void>();
  const workingListeners = new Set<(status: WorkingStatus) => void>();

  const dismissAlert = vi.fn(async (alertId: string) => {
    for (const listener of dismissedListeners) {
      listener(alertId);
    }
  });
  const getPlacementContext = vi.fn(async () => placementContext);
  const setWindowPosition = vi.fn(async (_x: number, _y: number) => {});
  const saveDotPlacement = vi.fn(async () => {});
  const focusOverlayWindow = vi.fn(async () => {});

  const submitReply = vi.fn(async (reply: Reply): Promise<ReplyResult> => {
    if (options.onSubmitReply) {
      return options.onSubmitReply(reply);
    }
    for (const listener of dismissedListeners) {
      listener(reply.alertId);
    }
    return { ok: true };
  });

  const jumpToAlert = vi.fn(async (alertId: string): Promise<ReplyResult> => {
    if (options.onJumpToAlert) {
      return options.onJumpToAlert(alertId);
    }
    return { ok: true };
  });

  const bridge: DesktopBridge = {
    getActiveAlerts: vi.fn(async () => initialAlerts),
    getWorkingStatus: vi.fn(async () => initialWorkingStatus),
    dismissAlert,
    submitReply,
    jumpToAlert,
    getPlacementContext,
    setWindowPosition,
    saveDotPlacement,
    focusOverlayWindow,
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
    onWorkingStatusChanged(listener) {
      workingListeners.add(listener);
      return () => {
        workingListeners.delete(listener);
      };
    },
  };

  return {
    bridge,
    dismissAlert,
    submitReply,
    jumpToAlert,
    getPlacementContext,
    setWindowPosition,
    saveDotPlacement,
    focusOverlayWindow,
    emitAlertCreated(alert: Alert) {
      for (const listener of createdListeners) {
        listener(alert);
      }
    },
    emitWorkingStatus(status: WorkingStatus) {
      for (const listener of workingListeners) {
        listener(status);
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
    expect(screen.queryByPlaceholderText(/reply/i)).not.toBeInTheDocument();
  });

  it('renders quick-choice buttons with shortcut badges, submits choice Reply, and resolves Alert', async () => {
    const user = userEvent.setup();
    const { bridge, submitReply, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'alert-choices',
        kind: 'input_needed',
        source: {
          id: 'orca:claude-1',
          name: 'Claude',
          kind: 'orca_agent',
          workspaceId: 'ws-1',
          terminalId: 'term-1',
        },
        message: 'Choose deployment target:',
        choices: [
          { id: 'c1', label: 'Staging', value: '1' },
          { id: 'c2', label: 'Production', value: '2' },
          { id: 'c3', label: 'Canary', value: '3' },
          { id: 'c4', label: 'Cancel', value: '4' },
        ],
        createdAt: '2026-12-20T09:00:00Z',
      });
    });

    await screen.findByTestId('small-dot-card');

    // All 4 quick choices render with shortcut badges 1..4
    const stagingBtn = screen.getByRole('button', { name: /1.*staging/i });
    const prodBtn = screen.getByRole('button', { name: /2.*production/i });
    const canaryBtn = screen.getByRole('button', { name: /3.*canary/i });
    const cancelBtn = screen.getByRole('button', { name: /4.*cancel/i });
    expect(stagingBtn).toBeInTheDocument();
    expect(prodBtn).toBeInTheDocument();
    expect(canaryBtn).toBeInTheDocument();
    expect(cancelBtn).toBeInTheDocument();

    // Clicking quick choice submits Reply and resolves the Alert
    await user.click(prodBtn);

    expect(submitReply).toHaveBeenCalledWith({
      alertId: 'alert-choices',
      text: '2',
      choiceId: 'c2',
    });
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('small-dot')).toBeInTheDocument();
  });

  it('submits inline free-text Reply on Enter and triggers Jump-to-Orca', async () => {
    const user = userEvent.setup();
    const { bridge, submitReply, jumpToAlert, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'alert-free-text',
        kind: 'input_needed',
        source: {
          id: 'orca:claude-2',
          name: 'Claude',
          kind: 'orca_agent',
          workspaceId: 'ws-2',
        },
        message: 'What branch name should I use?',
        createdAt: '2026-12-20T09:05:00Z',
      });
    });

    await screen.findByTestId('small-dot-card');

    // Jump-to-Orca button invokes bridge.jumpToAlert
    const jumpBtn = screen.getByRole('button', { name: /jump to orca/i });
    await user.click(jumpBtn);
    expect(jumpToAlert).toHaveBeenCalledWith('alert-free-text');

    // Typing a custom reply and pressing Enter submits and resolves
    const input = screen.getByPlaceholderText(/reply/i);
    await user.type(input, 'feat/ws-bridge{Enter}');

    expect(submitReply).toHaveBeenCalledWith({
      alertId: 'alert-free-text',
      text: 'feat/ws-bridge',
    });
    expect(screen.queryByTestId('small-dot-card')).not.toBeInTheDocument();
  });

  it('surfaces inline error feedback and preserves the Alert when the Source is disconnected', async () => {
    const user = userEvent.setup();
    const { bridge, submitReply, emitAlertCreated } = createStubBridge({
      onSubmitReply: async () => ({
        ok: false,
        error: 'Source is disconnected',
      }),
    });

    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'alert-disconnected',
        kind: 'input_needed',
        source: {
          id: 'orca:claude-offline',
          name: 'Claude',
          kind: 'orca_agent',
        },
        message: 'Approve production deploy?',
        choices: [
          { id: 'c1', label: 'Approve', value: 'yes' },
          { id: 'c2', label: 'Reject', value: 'no' },
        ],
        createdAt: '2026-12-20T09:10:00Z',
      });
    });

    await screen.findByTestId('small-dot-card');

    await user.click(screen.getByRole('button', { name: /1.*approve/i }));

    expect(submitReply).toHaveBeenCalledWith({
      alertId: 'alert-disconnected',
      text: 'yes',
      choiceId: 'c1',
    });

    // Inline error is surfaced and the Card/Alert is NOT silently dropped
    const errorBanner = await screen.findByRole('alert');
    expect(errorBanner).toHaveTextContent('Source is disconnected');
    expect(screen.getByTestId('small-dot-card')).toBeInTheDocument();
    expect(screen.getByText('Approve production deploy?')).toBeInTheDocument();
  });

  it('reflects ambient working status updates on the idle Dot', async () => {
    const { bridge, emitWorkingStatus } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    const dot = screen.getByTestId('small-dot');
    expect(dot).toHaveAttribute('data-status', 'idle');

    act(() => {
      emitWorkingStatus({
        working: true,
        workingSourceIds: ['orca:claude-1'],
      });
    });

    expect(screen.getByTestId('small-dot')).toHaveAttribute('data-status', 'working');
    expect(screen.getByRole('button', { name: /agent working/i })).toBeInTheDocument();

    act(() => {
      emitWorkingStatus({
        working: false,
        workingSourceIds: [],
      });
    });

    expect(screen.getByTestId('small-dot')).toHaveAttribute('data-status', 'idle');
  });

  it('drags the Dot smoothly along the top edge, clamps to monitor bounds, and persists normalized offset', async () => {
    const { bridge, getPlacementContext, setWindowPosition, saveDotPlacement } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    await waitFor(() => expect(getPlacementContext).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    const dot = screen.getByTestId('small-dot');

    // Start dragging from center of primary monitor (windowX = 750, centerX = 960)
    fireEvent.pointerDown(dot, { pointerId: 1, button: 0, screenX: 960, screenY: 10 });

    // Drag right by 150px and downward by 80px -> snaps flush to y = 0, x = 900
    fireEvent.pointerMove(dot, { pointerId: 1, screenX: 1110, screenY: 90 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(900, 0);

    // Drag past left edge of primary monitor -> clamps cleanly to x = 0, y = 0
    fireEvent.pointerMove(dot, { pointerId: 1, screenX: -100, screenY: 40 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(0, 0);

    // Release persists monitor identity and normalized X offset (0.0)
    fireEvent.pointerUp(dot, { pointerId: 1, screenX: -100, screenY: 40 });
    expect(saveDotPlacement).toHaveBeenCalledWith({
      monitorId: 'DISPLAY1',
      normalizedX: 0,
    });
  });

  it('snaps flush to a secondary monitor top bezel across monitor boundaries and clamps within its bounds', async () => {
    const { bridge, getPlacementContext, setWindowPosition, saveDotPlacement } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    await waitFor(() => expect(getPlacementContext).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    const dot = screen.getByTestId('small-dot');

    fireEvent.pointerDown(dot, { pointerId: 2, button: 0, screenX: 960, screenY: 10 });

    // Drag across into DISPLAY2 (x: 1920..4480, y: -120): dx = +1540 -> centerX = 2500 -> x = 2290, y = -120
    fireEvent.pointerMove(dot, { pointerId: 2, screenX: 2500, screenY: 40 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(2290, -120);

    // Drag beyond right edge of DISPLAY2 -> clamps to 1920 + (2560 - 420) = 4060, y = -120
    fireEvent.pointerMove(dot, { pointerId: 2, screenX: 5000, screenY: -80 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(4060, -120);

    fireEvent.pointerUp(dot, { pointerId: 2, screenX: 5000, screenY: -80 });
    expect(saveDotPlacement).toHaveBeenCalledWith({
      monitorId: 'DISPLAY2',
      normalizedX: 1,
    });
  });

  it('restores saved placement on mount and falls back to primary top-center if saved monitor is disconnected', async () => {
    // 1. Saved monitor connected -> restores onto DISPLAY2 at normalizedX = 0.25 (x = 2455, y = -120)
    const connected = createStubBridge({
      placementContext: {
        monitors: DUAL_MONITORS,
        windowWidth: 420,
        windowX: 0,
        windowY: 0,
        placement: { monitorId: 'DISPLAY2', normalizedX: 0.25 },
      },
    });
    const { unmount } = render(<SmallDotShell bridge={connected.bridge} />);

    await waitFor(() =>
      expect(connected.setWindowPosition).toHaveBeenCalledWith(2455, -120),
    );
    unmount();

    // 2. Saved monitor disconnected -> falls back gracefully to primary top-center (x = 750, y = 0)
    const disconnected = createStubBridge({
      placementContext: {
        monitors: [PRIMARY_MONITOR],
        windowWidth: 420,
        windowX: 2455,
        windowY: -120,
        placement: { monitorId: 'DISPLAY2', normalizedX: 0.25 },
      },
    });
    render(<SmallDotShell bridge={disconnected.bridge} />);

    await waitFor(() =>
      expect(disconnected.setWindowPosition).toHaveBeenCalledWith(750, 0),
    );
  });

  it('does not request window focus on Alert expansion until the user explicitly interacts with the Card', async () => {
    const { bridge, emitAlertCreated, focusOverlayWindow } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: 'alert-non-activating',
        kind: 'input_needed',
        source: { id: 'orca:claude', name: 'Claude', kind: 'orca_agent' },
        message: 'Deploy to staging?',
        createdAt: '2026-12-20T08:05:00Z',
      });
    });

    const card = await screen.findByTestId('small-dot-card');
    expect(focusOverlayWindow).not.toHaveBeenCalled();

    fireEvent.pointerDown(card, { pointerId: 1, button: 0 });
    expect(focusOverlayWindow).toHaveBeenCalledTimes(1);
  });
});
