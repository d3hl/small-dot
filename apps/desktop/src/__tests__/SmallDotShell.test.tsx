import {
  DEFAULT_AUTO_COLLAPSE_MS,
  DEFAULT_HOTKEY_BINDINGS,
  DEFAULT_SUPPRESSION_STATE,
  type Alert,
  type AlertKind,
  type DotStatus,
  type HotkeyAction,
  type HotkeyBindings,
  type QueueState,
  type Reply,
  type ReplyResult,
  type SuppressionState,
  type WorkingStatus,
} from "@small-dot/protocol";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DesktopBridge,
  DotStatusEvent,
  PlacementContext,
} from "../bridge/tauriBridge";
import {
  COLLAPSED_OVERLAY_SIZE,
  EXPANDED_OVERLAY_SIZE,
  SmallDotShell,
} from "../components/SmallDotShell";
import { createMockBridge } from "../test/mockBridge";

const PRIMARY_MONITOR = {
  id: "DISPLAY1",
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  isPrimary: true,
};
const SECONDARY_MONITOR = {
  id: "DISPLAY2",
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
  placement: { monitorId: "DISPLAY1", normalizedX: 0.5 },
};

interface StubBridgeOptions {
  initialAlerts?: Alert[];
  initialState?: Partial<QueueState>;
  initialWorkingStatus?: WorkingStatus;
  initialHotkeys?: HotkeyBindings;
  initialSuppression?: SuppressionState;
  placementContext?: PlacementContext;
  onSubmitReply?: (reply: Reply) => Promise<ReplyResult>;
  onJumpToAlert?: (alertId: string) => Promise<ReplyResult>;
}

function createStubBridge(options: StubBridgeOptions = {}) {
  const {
    initialAlerts = [],
    initialState,
    initialWorkingStatus = { working: false, workingSourceIds: [] },
    initialHotkeys = DEFAULT_HOTKEY_BINDINGS,
    initialSuppression = DEFAULT_SUPPRESSION_STATE,
    placementContext = DEFAULT_PLACEMENT_CONTEXT,
  } = options;
  let currentSuppression: SuppressionState = { ...initialSuppression };
  const createdListeners = new Set<(alert: Alert) => void>();
  const dismissedListeners = new Set<(alertId: string) => void>();
  const collapsedListeners = new Set<() => void>();
  const expandedListeners = new Set<() => void>();
  const statusListeners = new Set<(event: DotStatusEvent) => void>();
  const workingListeners = new Set<(status: WorkingStatus) => void>();
  const hotkeyTriggeredListeners = new Set<(action: HotkeyAction) => void>();
  const hotkeyBindingsListeners = new Set<(bindings: HotkeyBindings) => void>();
  const suppressionListeners = new Set<(state: SuppressionState) => void>();
  const chimeListeners = new Set<(kind: AlertKind) => void>();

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
  const getPlacementContext = vi.fn(async () => placementContext);
  const setWindowPosition = vi.fn(async (_x: number, _y: number) => {});
  const resizeOverlayWindow = vi.fn(
    async (_width: number, _height: number) => {}
  );
  const saveDotPlacement = vi.fn(async () => {});
  const focusOverlayWindow = vi.fn(async () => {});
  const getHotkeyBindings = vi.fn(async () => initialHotkeys);
  const updateHotkeyBindings = vi.fn(async (bindings: HotkeyBindings) => {
    for (const listener of hotkeyBindingsListeners) {
      listener(bindings);
    }
    return bindings;
  });
  const syncActiveCardHotkeys = vi.fn(
    async (_expanded: boolean, _choiceCount: number) => {}
  );
  const getSuppressionState = vi.fn(async () => currentSuppression);
  const setDndEnabled = vi.fn(async (enabled: boolean) => {
    currentSuppression = {
      ...currentSuppression,
      dndEnabled: enabled,
      isSuppressed: enabled || currentSuppression.fullscreenActive,
    };
    for (const listener of suppressionListeners) {
      listener(currentSuppression);
    }
    return currentSuppression;
  });
  const setChimeMuted = vi.fn(async (muted: boolean) => {
    currentSuppression = {
      ...currentSuppression,
      chimeMuted: muted,
    };
    for (const listener of suppressionListeners) {
      listener(currentSuppression);
    }
    return currentSuppression;
  });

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

  const bridge: DesktopBridge = createMockBridge({
    getActiveAlerts: vi.fn(async () => initialAlerts),
    getQueueState: vi.fn(async () => ({
      alerts: initialAlerts,
      expanded: initialState?.expanded ?? initialAlerts.length > 0,
      dotStatus:
        initialState?.dotStatus ??
        (initialAlerts.length > 0 ? "unread_alert" : "idle"),
      workingCount: initialState?.workingCount ?? 0,
      suppression: initialState?.suppression ?? currentSuppression,
    })),
    getWorkingStatus: vi.fn(async () => initialWorkingStatus),
    dismissAlert,
    expandCard,
    collapseCard,
    submitReply,
    jumpToAlert,
    getPlacementContext,
    setWindowPosition,
    resizeOverlayWindow,
    saveDotPlacement,
    focusOverlayWindow,
    getHotkeyBindings,
    updateHotkeyBindings,
    syncActiveCardHotkeys,
    getSuppressionState,
    setDndEnabled,
    setChimeMuted,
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
    onWorkingStatusChanged(listener) {
      workingListeners.add(listener);
      return () => {
        workingListeners.delete(listener);
      };
    },
    onHotkeyTriggered(listener) {
      hotkeyTriggeredListeners.add(listener);
      return () => {
        hotkeyTriggeredListeners.delete(listener);
      };
    },
    onHotkeyBindingsUpdated(listener) {
      hotkeyBindingsListeners.add(listener);
      return () => {
        hotkeyBindingsListeners.delete(listener);
      };
    },
    onSuppressionChanged(listener) {
      suppressionListeners.add(listener);
      return () => {
        suppressionListeners.delete(listener);
      };
    },
    onChimeRequested(listener) {
      chimeListeners.add(listener);
      return () => {
        chimeListeners.delete(listener);
      };
    },
  });

  return {
    bridge,
    dismissAlert,
    expandCard,
    collapseCard,
    submitReply,
    jumpToAlert,
    getPlacementContext,
    setWindowPosition,
    resizeOverlayWindow,
    saveDotPlacement,
    focusOverlayWindow,
    getHotkeyBindings,
    updateHotkeyBindings,
    syncActiveCardHotkeys,
    getSuppressionState,
    setDndEnabled,
    setChimeMuted,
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
    emitDotStatusChanged(
      status: DotStatus,
      unreadCount: number,
      workingCount: number
    ) {
      for (const listener of statusListeners) {
        listener({ status, unreadCount, workingCount });
      }
    },
    emitWorkingStatus(status: WorkingStatus) {
      for (const listener of workingListeners) {
        listener(status);
      }
    },
    emitHotkeyTriggered(action: HotkeyAction) {
      for (const listener of hotkeyTriggeredListeners) {
        listener(action);
      }
    },
    emitHotkeyBindingsUpdated(bindings: HotkeyBindings) {
      for (const listener of hotkeyBindingsListeners) {
        listener(bindings);
      }
    },
    emitSuppressionChanged(state: SuppressionState) {
      currentSuppression = { ...state };
      for (const listener of suppressionListeners) {
        listener(currentSuppression);
      }
    },
    emitChimeRequested(kind: AlertKind) {
      for (const listener of chimeListeners) {
        listener(kind);
      }
    },
  };
}

describe("SmallDotShell (Seam 3 — Dot & Card UI at Tauri IPC boundary)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the idle Dot, expands into a Card on incoming Alert, and collapses on Dismiss", async () => {
    const user = userEvent.setup();
    const { bridge, dismissAlert, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    // Idle state: Dot is visible, Card is not rendered
    const dot = screen.getByTestId("small-dot");
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveAttribute("data-dot-status", "idle");
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();

    // Incoming Alert over IPC expands the Card
    const incomingAlert: Alert = {
      id: "alert-42",
      kind: "input_needed",
      source: {
        id: "webhook:claude",
        name: "Claude",
        kind: "webhook",
      },
      message: "Should I run the database migration?",
      createdAt: "2026-12-20T08:00:00Z",
    };

    act(() => {
      emitAlertCreated(incomingAlert);
    });

    const card = await screen.findByTestId("small-dot-card");
    expect(card).toBeInTheDocument();
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(screen.getByText("Asked you")).toBeInTheDocument();
    expect(
      screen.getByText("Should I run the database migration?")
    ).toBeInTheDocument();

    // Clicking Dismiss (×) clears the Alert and collapses back to the idle Dot
    const dismissButton = screen.getByRole("button", {
      name: /dismiss alert/i,
    });
    await user.click(dismissButton);

    expect(dismissAlert).toHaveBeenCalledWith("alert-42");
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-dot-status",
      "idle"
    );
  });

  it("displays the matching Alert Kind badge for task_done and bot_message Alerts", async () => {
    const { bridge, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "alert-done",
        kind: "task_done",
        source: { id: "webhook:builder", name: "Builder", kind: "webhook" },
        message: "Release build finished.",
        createdAt: "2026-12-20T08:01:00Z",
      });
    });

    expect(await screen.findByText("Builder")).toBeInTheDocument();
    expect(screen.getByText("Task done")).toBeInTheDocument();
    expect(screen.getByText("Release build finished.")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/reply/i)).not.toBeInTheDocument();
  });

  it("renders quick-choice buttons with shortcut badges, submits choice Reply, and resolves Alert", async () => {
    const user = userEvent.setup();
    const { bridge, submitReply, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "alert-choices",
        kind: "input_needed",
        source: {
          id: "orca:claude-1",
          name: "Claude",
          kind: "orca_agent",
          workspaceId: "ws-1",
          terminalId: "term-1",
        },
        message: "Choose deployment target:",
        choices: [
          { id: "c1", label: "Staging", value: "1" },
          { id: "c2", label: "Production", value: "2" },
          { id: "c3", label: "Canary", value: "3" },
          { id: "c4", label: "Cancel", value: "4" },
        ],
        createdAt: "2026-12-20T09:00:00Z",
      });
    });

    await screen.findByTestId("small-dot-card");

    // All 4 quick choices render with shortcut badges 1..4
    const stagingBtn = screen.getByRole("button", { name: /1.*staging/i });
    const prodBtn = screen.getByRole("button", { name: /2.*production/i });
    const canaryBtn = screen.getByRole("button", { name: /3.*canary/i });
    const cancelBtn = screen.getByRole("button", { name: /4.*cancel/i });
    expect(stagingBtn).toBeInTheDocument();
    expect(prodBtn).toBeInTheDocument();
    expect(canaryBtn).toBeInTheDocument();
    expect(cancelBtn).toBeInTheDocument();

    // Clicking quick choice submits Reply and resolves the Alert
    await user.click(prodBtn);

    expect(submitReply).toHaveBeenCalledWith({
      alertId: "alert-choices",
      text: "2",
      choiceId: "c2",
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("small-dot")).toBeInTheDocument();
  });

  it("submits inline free-text Reply on Enter and triggers Jump-to-Orca", async () => {
    const user = userEvent.setup();
    const { bridge, submitReply, jumpToAlert, emitAlertCreated } =
      createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "alert-free-text",
        kind: "input_needed",
        source: {
          id: "orca:claude-2",
          name: "Claude",
          kind: "orca_agent",
          workspaceId: "ws-2",
        },
        message: "What branch name should I use?",
        createdAt: "2026-12-20T09:05:00Z",
      });
    });

    await screen.findByTestId("small-dot-card");

    // Jump-to-Orca button invokes bridge.jumpToAlert
    const jumpBtn = screen.getByRole("button", { name: /jump to orca/i });
    await user.click(jumpBtn);
    expect(jumpToAlert).toHaveBeenCalledWith("alert-free-text");

    // Typing a custom reply and pressing Enter submits and resolves
    const input = screen.getByPlaceholderText(/reply/i);
    await user.type(input, "feat/ws-bridge{Enter}");

    expect(submitReply).toHaveBeenCalledWith({
      alertId: "alert-free-text",
      text: "feat/ws-bridge",
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
  });

  it("surfaces inline error feedback and preserves the Alert when the Source is disconnected", async () => {
    const user = userEvent.setup();
    const { bridge, submitReply, emitAlertCreated } = createStubBridge({
      onSubmitReply: async () => ({
        ok: false,
        error: "Source is disconnected",
      }),
    });

    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "alert-disconnected",
        kind: "input_needed",
        source: {
          id: "orca:claude-offline",
          name: "Claude",
          kind: "orca_agent",
        },
        message: "Approve production deploy?",
        choices: [
          { id: "c1", label: "Approve", value: "yes" },
          { id: "c2", label: "Reject", value: "no" },
        ],
        createdAt: "2026-12-20T09:10:00Z",
      });
    });

    await screen.findByTestId("small-dot-card");

    await user.click(screen.getByRole("button", { name: /1.*approve/i }));

    expect(submitReply).toHaveBeenCalledWith({
      alertId: "alert-disconnected",
      text: "yes",
      choiceId: "c1",
    });

    // Inline error is surfaced and the Card/Alert is NOT silently dropped
    const errorBanner = await screen.findByRole("alert");
    expect(errorBanner).toHaveTextContent("Source is disconnected");
    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();
    expect(screen.getByText("Approve production deploy?")).toBeInTheDocument();
  });

  it("reflects ambient working status updates on the idle Dot", async () => {
    const { bridge, emitWorkingStatus } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    const dot = screen.getByTestId("small-dot");
    expect(dot).toHaveAttribute("data-dot-status", "idle");

    act(() => {
      emitWorkingStatus({
        working: true,
        workingSourceIds: ["orca:claude-1"],
      });
    });

    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-dot-status",
      "working"
    );
    expect(
      screen.getByRole("button", { name: /agent working/i })
    ).toBeInTheDocument();

    act(() => {
      emitWorkingStatus({
        working: false,
        workingSourceIds: [],
      });
    });

    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-dot-status",
      "idle"
    );
  });

  it("orders mixed Alerts with input_needed first (newest-first within priority) and steps through with a 1 / N pager", async () => {
    const user = userEvent.setup();
    const { bridge, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "bot-1",
        kind: "bot_message",
        source: { id: "src-1", name: "CI Bot", kind: "webhook" },
        message: "First bot message",
        createdAt: "2026-12-20T08:00:01Z",
      });
      emitAlertCreated({
        id: "done-1",
        kind: "task_done",
        source: { id: "src-2", name: "Builder", kind: "webhook" },
        message: "Build finished",
        createdAt: "2026-12-20T08:00:02Z",
      });
      emitAlertCreated({
        id: "input-1",
        kind: "input_needed",
        source: { id: "src-3", name: "Claude 1", kind: "orca_agent" },
        message: "Older question?",
        createdAt: "2026-12-20T08:00:03Z",
      });
      emitAlertCreated({
        id: "input-2",
        kind: "input_needed",
        source: { id: "src-4", name: "Claude 2", kind: "orca_agent" },
        message: "Newest question?",
        createdAt: "2026-12-20T08:00:04Z",
      });
    });

    // Highest priority (newest input_needed) displayed first with 1 / 4 pager
    expect(await screen.findByText("Newest question?")).toBeInTheDocument();
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("1 / 4");

    const nextButton = screen.getByRole("button", { name: /next alert/i });
    const prevButton = screen.getByRole("button", { name: /previous alert/i });
    expect(prevButton).toBeDisabled();

    // 2 / 4 -> Older input_needed
    await user.click(nextButton);
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("2 / 4");
    expect(screen.getByText("Older question?")).toBeInTheDocument();

    // 3 / 4 -> Newer informational (task_done)
    await user.click(nextButton);
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("3 / 4");
    expect(screen.getByText("Build finished")).toBeInTheDocument();

    // 4 / 4 -> Older informational (bot_message)
    await user.click(nextButton);
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("4 / 4");
    expect(screen.getByText("First bot message")).toBeInTheDocument();
    expect(nextButton).toBeDisabled();

    // Step back to 3 / 4
    await user.click(prevButton);
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("3 / 4");
    expect(screen.getByText("Build finished")).toBeInTheDocument();
  });

  it("auto-collapses task_done and bot_message Alerts after ~8s leaving an unread Dot cue, and reopens on Dot click or hover", () => {
    vi.useFakeTimers();
    const { bridge, expandCard, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "bot-old",
        kind: "bot_message",
        source: { id: "src-1", name: "CI Bot", kind: "webhook" },
        message: "Preview deployed",
        createdAt: "2026-12-20T08:00:01Z",
      });
      emitAlertCreated({
        id: "done-new",
        kind: "task_done",
        source: { id: "src-2", name: "Builder", kind: "webhook" },
        message: "Release build succeeded",
        createdAt: "2026-12-20T08:00:05Z",
      });
    });

    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();
    expect(screen.getByText("Release build succeeded")).toBeInTheDocument();

    // Step to 2 / 2 before auto-collapse so we can verify reopening jumps back to 1 / 2
    fireEvent.click(screen.getByRole("button", { name: /next alert/i }));
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("2 / 2");

    // Advance just before 8s: still expanded
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS - 100);
    });
    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();

    // Advance past 8s: auto-collapses into Dot with unread cue
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();

    const unreadDot = screen.getByTestId("small-dot");
    expect(unreadDot).toHaveAttribute("data-dot-status", "unread_alert");
    expect(screen.getByTestId("dot-unread-badge")).toHaveTextContent("2");

    // Clicking the Dot reopens the Card back to the highest-priority pending Alert (1 / 2)
    fireEvent.click(unreadDot);
    expect(expandCard).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();
    expect(screen.getByTestId("alert-pager")).toHaveTextContent("1 / 2");
    expect(screen.getByText("Release build succeeded")).toBeInTheDocument();

    // Auto-collapse again, then verify hovering the Dot also reopens the Card
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS);
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByTestId("small-dot"));
    expect(expandCard).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();
    expect(screen.getByText("Release build succeeded")).toBeInTheDocument();
  });

  it("keeps input_needed Alerts sticky beyond 8 seconds until dismissed", () => {
    vi.useFakeTimers();
    const { bridge, emitAlertCreated } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "input-sticky",
        kind: "input_needed",
        source: { id: "src-claude", name: "Claude", kind: "orca_agent" },
        message: "Confirm production deploy?",
        createdAt: "2026-12-20T08:00:00Z",
      });
    });

    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS * 3);
    });

    // Still expanded and sticky
    expect(screen.getByTestId("small-dot-card")).toBeInTheDocument();
    expect(screen.getByText("Confirm production deploy?")).toBeInTheDocument();

    // Dismissing collapses back to idle Dot
    fireEvent.click(screen.getByRole("button", { name: /dismiss alert/i }));
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-dot-status",
      "idle"
    );
  });

  it("visually distinguishes idle, agent working, and unread Alert states on the Dot", () => {
    vi.useFakeTimers();
    const { bridge, emitAlertCreated, emitDotStatusChanged } =
      createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    // 1. Idle state
    const dot = screen.getByTestId("small-dot");
    expect(dot).toHaveAttribute("data-dot-status", "idle");
    expect(dot).toHaveAttribute("aria-label", expect.stringMatching(/idle/i));

    // 2. Agent working state
    act(() => {
      emitDotStatusChanged("working", 0, 1);
    });
    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-dot-status",
      "working"
    );
    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "aria-label",
      expect.stringMatching(/working/i)
    );

    // 3. Unread Alert state after informational Alert auto-collapses
    act(() => {
      emitAlertCreated({
        id: "done-1",
        kind: "task_done",
        source: { id: "src-1", name: "Builder", kind: "webhook" },
        message: "Lint passed",
        createdAt: "2026-12-20T08:00:10Z",
      });
    });
    act(() => {
      vi.advanceTimersByTime(DEFAULT_AUTO_COLLAPSE_MS);
    });

    const unreadDot = screen.getByTestId("small-dot");
    expect(unreadDot).toHaveAttribute("data-dot-status", "unread_alert");
    expect(unreadDot).toHaveAttribute(
      "aria-label",
      expect.stringMatching(/unread/i)
    );
    expect(screen.getByTestId("dot-unread-badge")).toHaveTextContent("1");
  });

  it("drags the Dot smoothly along the top edge, clamps to monitor bounds, and persists normalized offset", async () => {
    const { bridge, getPlacementContext, setWindowPosition, saveDotPlacement } =
      createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    await waitFor(() => expect(getPlacementContext).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    const dot = screen.getByTestId("small-dot");

    // Start dragging from center of primary monitor (windowX = 750, centerX = 960)
    fireEvent.pointerDown(dot, {
      pointerId: 1,
      button: 0,
      screenX: 960,
      screenY: 10,
    });

    // Drag right by 150px and downward by 80px -> snaps flush to y = 0, x = 900
    fireEvent.pointerMove(dot, { pointerId: 1, screenX: 1110, screenY: 90 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(900, 0);

    // Drag past left edge of primary monitor -> clamps cleanly to x = 0, y = 0
    fireEvent.pointerMove(dot, { pointerId: 1, screenX: -100, screenY: 40 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(0, 0);

    // Release persists monitor identity and normalized X offset (0.0)
    fireEvent.pointerUp(dot, { pointerId: 1, screenX: -100, screenY: 40 });
    expect(saveDotPlacement).toHaveBeenCalledWith({
      monitorId: "DISPLAY1",
      normalizedX: 0,
    });
  });

  it("snaps flush to a secondary monitor top bezel across monitor boundaries and clamps within its bounds", async () => {
    const { bridge, getPlacementContext, setWindowPosition, saveDotPlacement } =
      createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    await waitFor(() => expect(getPlacementContext).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    const dot = screen.getByTestId("small-dot");

    fireEvent.pointerDown(dot, {
      pointerId: 2,
      button: 0,
      screenX: 960,
      screenY: 10,
    });

    // Drag across into DISPLAY2 (x: 1920..4480, y: -120): dx = +1540 -> centerX = 2500 -> x = 2290, y = -120
    fireEvent.pointerMove(dot, { pointerId: 2, screenX: 2500, screenY: 40 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(2290, -120);

    // Drag beyond right edge of DISPLAY2 -> clamps to 1920 + (2560 - 420) = 4060, y = -120
    fireEvent.pointerMove(dot, { pointerId: 2, screenX: 5000, screenY: -80 });
    expect(setWindowPosition).toHaveBeenLastCalledWith(4060, -120);

    fireEvent.pointerUp(dot, { pointerId: 2, screenX: 5000, screenY: -80 });
    expect(saveDotPlacement).toHaveBeenCalledWith({
      monitorId: "DISPLAY2",
      normalizedX: 1,
    });
  });

  it("restores saved placement on mount and falls back to primary top-center if saved monitor is disconnected", async () => {
    // 1. Saved monitor connected -> restores onto DISPLAY2 at normalizedX = 0.25 (x = 2455, y = -120)
    const connected = createStubBridge({
      placementContext: {
        monitors: DUAL_MONITORS,
        windowWidth: 420,
        windowX: 0,
        windowY: 0,
        placement: { monitorId: "DISPLAY2", normalizedX: 0.25 },
      },
    });
    const { unmount } = render(<SmallDotShell bridge={connected.bridge} />);

    await waitFor(() =>
      expect(connected.setWindowPosition).toHaveBeenCalledWith(2455, -120)
    );
    unmount();

    // 2. Saved monitor disconnected -> falls back gracefully to primary top-center (x = 750, y = 0)
    const disconnected = createStubBridge({
      placementContext: {
        monitors: [PRIMARY_MONITOR],
        windowWidth: 420,
        windowX: 2455,
        windowY: -120,
        placement: { monitorId: "DISPLAY2", normalizedX: 0.25 },
      },
    });
    render(<SmallDotShell bridge={disconnected.bridge} />);

    await waitFor(() =>
      expect(disconnected.setWindowPosition).toHaveBeenCalledWith(750, 0)
    );
  });

  it("does not request window focus on Alert expansion until the user explicitly interacts with the Card", async () => {
    const { bridge, emitAlertCreated, focusOverlayWindow } = createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "alert-non-activating",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "Deploy to staging?",
        createdAt: "2026-12-20T08:05:00Z",
      });
    });

    const card = await screen.findByTestId("small-dot-card");
    expect(focusOverlayWindow).not.toHaveBeenCalled();

    fireEvent.pointerDown(card, { pointerId: 1, button: 0 });
    expect(focusOverlayWindow).toHaveBeenCalledTimes(1);
  });

  it("displays configured shortcut badges on the Card and updates them immediately when keybindings change", async () => {
    const { bridge, emitAlertCreated, emitHotkeyBindingsUpdated } =
      createStubBridge();
    render(<SmallDotShell bridge={bridge} />);

    act(() => {
      emitAlertCreated({
        id: "alert-hotkey-badges",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "Pick an option:",
        choices: [
          { id: "c1", label: "Staging", value: "1" },
          { id: "c2", label: "Production", value: "2" },
        ],
        createdAt: "2026-12-20T09:20:00Z",
      });
    });

    await screen.findByTestId("small-dot-card");

    // Default bindings appear in shortcut badges
    expect(
      screen.getByRole("button", { name: /ctrl\+alt\+1.*staging/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /ctrl\+alt\+2.*production/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /dismiss alert/i })
    ).toHaveAttribute("title", expect.stringContaining("Ctrl+Alt+X"));
    expect(screen.getByPlaceholderText(/ctrl\+alt\+r/i)).toBeInTheDocument();

    // Runtime keybinding update refreshes badges immediately without remounting
    act(() => {
      emitHotkeyBindingsUpdated({
        quickChoices: [
          "Ctrl+Shift+1",
          "Ctrl+Shift+2",
          "Ctrl+Shift+3",
          "Ctrl+Shift+4",
        ],
        dismiss: "Alt+Shift+D",
        focusReply: "Ctrl+Shift+R",
      });
    });

    expect(
      screen.getByRole("button", { name: /ctrl\+shift\+1.*staging/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /ctrl\+shift\+2.*production/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /dismiss alert/i })
    ).toHaveAttribute("title", expect.stringContaining("Alt+Shift+D"));
    expect(screen.getByPlaceholderText(/ctrl\+shift\+r/i)).toBeInTheDocument();
  });

  it("dispatches quick-choice, dismiss, and focus-reply hotkey actions and syncs active Card choice count", async () => {
    const {
      bridge,
      submitReply,
      dismissAlert,
      expandCard,
      focusOverlayWindow,
      syncActiveCardHotkeys,
      emitAlertCreated,
      emitCardCollapsed,
      emitHotkeyTriggered,
    } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    // Push an input_needed Alert with 2 quick choices
    act(() => {
      emitAlertCreated({
        id: "alert-hotkey-1",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "Choose environment:",
        choices: [
          { id: "c1", label: "Staging", value: "staging" },
          { id: "c2", label: "Production", value: "production" },
        ],
        createdAt: "2026-12-20T09:25:00Z",
      });
    });

    await screen.findByTestId("small-dot-card");
    await waitFor(() =>
      expect(syncActiveCardHotkeys).toHaveBeenLastCalledWith(true, 2)
    );

    // Trigger quick_choice index 1 -> submits 2nd choice Reply and resolves Alert
    await act(async () => {
      emitHotkeyTriggered({ type: "quick_choice", index: 1 });
    });

    expect(submitReply).toHaveBeenCalledWith({
      alertId: "alert-hotkey-1",
      text: "production",
      choiceId: "c2",
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(syncActiveCardHotkeys).toHaveBeenLastCalledWith(false, 0)
    );

    // Push another input_needed Alert, then collapse it so we can test FocusReply expanding + focusing
    act(() => {
      emitAlertCreated({
        id: "alert-hotkey-2",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "What should I name the PR?",
        createdAt: "2026-12-20T09:26:00Z",
      });
    });
    await screen.findByTestId("small-dot-card");

    act(() => {
      emitCardCollapsed();
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();

    // Trigger focus_reply while collapsed -> expands Card, focuses overlay window, and focuses Reply input
    act(() => {
      emitHotkeyTriggered({ type: "focus_reply" });
    });

    expect(expandCard).toHaveBeenCalled();
    expect(focusOverlayWindow).toHaveBeenCalled();
    const replyInput = await screen.findByLabelText(/reply text/i);
    await waitFor(() => expect(replyInput).toHaveFocus());

    // Trigger dismiss hotkey -> dismisses active Alert and collapses back to Dot
    act(() => {
      emitHotkeyTriggered({ type: "dismiss" });
    });

    expect(dismissAlert).toHaveBeenCalledWith("alert-hotkey-2");
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
  });

  it("plays distinct chimes when unmuted and lets the user toggle mute from the Dot", async () => {
    const user = userEvent.setup();
    const { bridge, setChimeMuted, emitChimeRequested } = createStubBridge();
    const chimePlayer = { play: vi.fn() };

    render(<SmallDotShell bridge={bridge} chimePlayer={chimePlayer} />);

    act(() => {
      emitChimeRequested("input_needed");
      emitChimeRequested("task_done");
    });

    expect(chimePlayer.play).toHaveBeenNthCalledWith(1, "input_needed");
    expect(chimePlayer.play).toHaveBeenNthCalledWith(2, "task_done");

    const muteButton = screen.getByTestId("dot-mute-toggle");
    expect(muteButton).toHaveAttribute("aria-pressed", "false");

    await user.click(muteButton);
    expect(setChimeMuted).toHaveBeenCalledWith(true);
    await waitFor(() =>
      expect(muteButton).toHaveAttribute("aria-pressed", "true")
    );
    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-chime-muted",
      "true"
    );

    // Once muted, chime requests do not play audio
    chimePlayer.play.mockClear();
    act(() => {
      emitChimeRequested("input_needed");
    });
    expect(chimePlayer.play).not.toHaveBeenCalled();
  });

  it("suppresses automatic Card expansion and chimes during manual DND while keeping unread Alerts accessible on click", async () => {
    const user = userEvent.setup();
    const {
      bridge,
      emitAlertCreated,
      emitSuppressionChanged,
      emitChimeRequested,
    } = createStubBridge();
    const chimePlayer = { play: vi.fn() };

    render(<SmallDotShell bridge={bridge} chimePlayer={chimePlayer} />);

    act(() => {
      emitSuppressionChanged({
        dndEnabled: true,
        fullscreenActive: false,
        isSuppressed: true,
        chimeMuted: false,
      });
    });

    const dot = screen.getByTestId("small-dot");
    expect(dot).toHaveAttribute("data-dnd", "true");
    expect(dot).toHaveAttribute("data-suppressed", "true");

    act(() => {
      emitAlertCreated({
        id: "alert-dnd-1",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "Queued during DND",
        createdAt: "2026-12-20T09:30:00Z",
      });
      emitChimeRequested("input_needed");
    });

    // Card stays collapsed, unread badge is shown on Dot, and chime does not play
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("dot-unread-badge")).toHaveTextContent("1");
    expect(chimePlayer.play).not.toHaveBeenCalled();

    // Hovering while suppressed does not pop up the Card
    fireEvent.mouseEnter(dot);
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();

    // Explicit click on the Dot still lets the user inspect queued Alerts
    await user.click(dot);
    expect(await screen.findByTestId("small-dot-card")).toBeInTheDocument();
    expect(screen.getByText("Queued during DND")).toBeInTheDocument();
  });

  it("keeps incoming Alerts collapsed and collapses open Cards when full-screen suppression activates", async () => {
    const { bridge, emitAlertCreated, emitSuppressionChanged } =
      createStubBridge();
    const chimePlayer = { play: vi.fn() };

    render(<SmallDotShell bridge={bridge} chimePlayer={chimePlayer} />);

    // First Alert expands normally
    act(() => {
      emitAlertCreated({
        id: "alert-fs-1",
        kind: "task_done",
        source: { id: "orca:codex", name: "Codex", kind: "orca_agent" },
        message: "Initial build done",
        createdAt: "2026-12-20T09:31:00Z",
      });
    });
    expect(await screen.findByTestId("small-dot-card")).toBeInTheDocument();

    // Full-screen app becomes active -> open Card collapses into Dot
    act(() => {
      emitSuppressionChanged({
        dndEnabled: false,
        fullscreenActive: true,
        isSuppressed: true,
        chimeMuted: false,
      });
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("small-dot")).toHaveAttribute(
      "data-suppressed",
      "true"
    );

    // Another Alert arrives during full-screen -> remains collapsed with unread count 2
    act(() => {
      emitAlertCreated({
        id: "alert-fs-2",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "Waiting behind full-screen video",
        createdAt: "2026-12-20T09:32:00Z",
      });
    });
    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    expect(screen.getByTestId("dot-unread-badge")).toHaveTextContent("2");
  });

  it("resizes the overlay window cleanly between collapsed Dot and expanded Card bounds", async () => {
    const { bridge, resizeOverlayWindow, emitAlertCreated, emitCardCollapsed } =
      createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    await waitFor(() =>
      expect(resizeOverlayWindow).toHaveBeenLastCalledWith(
        COLLAPSED_OVERLAY_SIZE.width,
        COLLAPSED_OVERLAY_SIZE.height
      )
    );

    act(() => {
      emitAlertCreated({
        id: "alert-resize-1",
        kind: "input_needed",
        source: { id: "orca:claude", name: "Claude", kind: "orca_agent" },
        message: "Expand overlay window?",
        createdAt: "2026-12-20T09:35:00Z",
      });
    });

    expect(await screen.findByTestId("small-dot-card")).toBeInTheDocument();
    await waitFor(() =>
      expect(resizeOverlayWindow).toHaveBeenLastCalledWith(
        EXPANDED_OVERLAY_SIZE.width,
        EXPANDED_OVERLAY_SIZE.height
      )
    );

    act(() => {
      emitCardCollapsed();
    });

    expect(screen.queryByTestId("small-dot-card")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(resizeOverlayWindow).toHaveBeenLastCalledWith(
        COLLAPSED_OVERLAY_SIZE.width,
        COLLAPSED_OVERLAY_SIZE.height
      )
    );
  });

  it("scales pointer drag deltas by window.devicePixelRatio for HiDPI Windows monitors", async () => {
    const originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 2,
    });

    try {
      const { bridge, setWindowPosition, saveDotPlacement } = createStubBridge({
        placementContext: {
          monitors: DUAL_MONITORS,
          windowWidth: 240,
          windowX: 840,
          windowY: 0,
          placement: { monitorId: "DISPLAY1", normalizedX: 0.5 },
        },
      });

      render(<SmallDotShell bridge={bridge} />);
      const dot = screen.getByTestId("small-dot");
      await waitFor(() =>
        expect(bridge.getPlacementContext).toHaveBeenCalled()
      );

      // Drag 100 logical CSS pixels right at 2x DPI -> 200 physical pixels right (840 + 200 = 1040)
      fireEvent.pointerDown(dot, {
        button: 0,
        pointerId: 1,
        screenX: 500,
        screenY: 10,
      });
      fireEvent.pointerMove(dot, { pointerId: 1, screenX: 600, screenY: 25 });
      fireEvent.pointerUp(dot, { pointerId: 1, screenX: 600, screenY: 25 });

      expect(setWindowPosition).toHaveBeenCalledWith(1040, 0);
      expect(saveDotPlacement).toHaveBeenCalledWith({
        monitorId: "DISPLAY1",
        normalizedX: 1040 / (1920 - 240),
      });
    } finally {
      Object.defineProperty(window, "devicePixelRatio", {
        configurable: true,
        value: originalDpr,
      });
    }
  });

  it("keeps horizontal drag on primary monitor when another monitor is stacked directly above it", async () => {
    const originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 1.5,
    });

    const stackedMonitors = [
      {
        id: "DISPLAY1",
        x: 0,
        y: 0,
        width: 3840,
        height: 2160,
        isPrimary: true,
      },
      {
        id: "DISPLAY2",
        x: 759,
        y: -1440,
        width: 2560,
        height: 1440,
        isPrimary: false,
      },
    ];

    try {
      const { bridge, setWindowPosition, saveDotPlacement } = createStubBridge({
        placementContext: {
          monitors: stackedMonitors,
          windowWidth: 180,
          windowX: 1830,
          windowY: 0,
          placement: { monitorId: "DISPLAY1", normalizedX: 0.5 },
        },
      });

      render(<SmallDotShell bridge={bridge} />);
      const dot = screen.getByTestId("small-dot");
      await waitFor(() =>
        expect(bridge.getPlacementContext).toHaveBeenCalled()
      );

      // Grab inside the Dot pill at clientY = 8 (12px physical) and drag horizontally with slight -2px upward jitter
      fireEvent.pointerDown(dot, {
        button: 0,
        pointerId: 1,
        clientY: 8,
        screenX: 1280,
        screenY: 8,
      });
      fireEvent.pointerMove(dot, {
        pointerId: 1,
        clientY: 6,
        screenX: 1480,
        screenY: 6,
      });
      fireEvent.pointerUp(dot, {
        pointerId: 1,
        clientY: 6,
        screenX: 1480,
        screenY: 6,
      });

      expect(setWindowPosition).toHaveBeenCalledWith(2130, 0);
      expect(saveDotPlacement).toHaveBeenCalledWith({
        monitorId: "DISPLAY1",
        normalizedX: 2130 / (3840 - 180),
      });
    } finally {
      Object.defineProperty(window, "devicePixelRatio", {
        configurable: true,
        value: originalDpr,
      });
    }
  });

  it("renders Jump to Orca only for Orca-sourced Alerts and hides it for webhook Alerts", async () => {
    const { bridge, emitAlertCreated } = createStubBridge();

    render(<SmallDotShell bridge={bridge} />);

    // 1. Webhook Alert -> no Jump to Orca button
    act(() => {
      emitAlertCreated({
        id: "alert-webhook-1",
        kind: "bot_message",
        source: { id: "webhook:ci", name: "CI Bot", kind: "webhook" },
        message: "Deploy succeeded",
        createdAt: "2026-12-20T09:40:00Z",
      });
    });

    expect(await screen.findByTestId("small-dot-card")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /jump to orca/i })
    ).not.toBeInTheDocument();

    // 2. Orca Agent Alert -> Jump to Orca button is rendered
    act(() => {
      emitAlertCreated({
        id: "alert-orca-1",
        kind: "input_needed",
        source: {
          id: "orca:claude",
          name: "Claude",
          kind: "orca_agent",
          terminalId: "term-1",
        },
        message: "Need approval",
        createdAt: "2026-12-20T09:41:00Z",
      });
    });

    expect(
      await screen.findByRole("button", { name: /jump to orca/i })
    ).toBeInTheDocument();
  });
});
