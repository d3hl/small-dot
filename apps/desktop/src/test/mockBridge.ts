import {
  DEFAULT_HOTKEY_BINDINGS,
  DEFAULT_SUPPRESSION_STATE,
  type BridgeSettings,
} from "@small-dot/protocol";
import { vi } from "vitest";
import type { DesktopBridge } from "../bridge/tauriBridge";

const DEFAULT_SETTINGS: BridgeSettings = {
  bindHost: "127.0.0.1",
  port: 19420,
  bearerToken: "mock-token-0123456789abcdef0123456789abcdef",
  allowUnauthenticatedLocalhost: false,
};

const noopUnsub = () => {};

export function createMockBridge(
  overrides: Partial<DesktopBridge> = {}
): DesktopBridge {
  return {
    getActiveAlerts: vi.fn(async () => []),
    getQueueState: vi.fn(async () => ({
      alerts: [],
      expanded: false,
      dotStatus: "idle" as const,
      workingCount: 0,
      suppression: DEFAULT_SUPPRESSION_STATE,
    })),
    getWorkingStatus: vi.fn(async () => ({
      working: false,
      workingSourceIds: [],
    })),
    dismissAlert: vi.fn(async () => {}),
    expandCard: vi.fn(async () => {}),
    collapseCard: vi.fn(async () => {}),
    submitReply: vi.fn(async () => ({ ok: true })),
    jumpToAlert: vi.fn(async () => ({ ok: true })),
    getPlacementContext: vi.fn(async () => ({
      monitors: [],
      windowWidth: 120,
      windowX: 0,
      windowY: 0,
      placement: null,
    })),
    setWindowPosition: vi.fn(async () => {}),
    resizeOverlayWindow: vi.fn(async () => {}),
    saveDotPlacement: vi.fn(async () => {}),
    focusOverlayWindow: vi.fn(async () => {}),
    getBridgeSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
    updateBridgeSettings: vi.fn(async (update) => ({
      settings: { ...DEFAULT_SETTINGS, ...update },
      restartRequired: false,
    })),
    rotateBearerToken: vi.fn(async () => ({
      ...DEFAULT_SETTINGS,
      bearerToken: "rotated-token-fedcba9876543210fedcba9876543210",
    })),
    getHotkeyBindings: vi.fn(async () => ({
      ...DEFAULT_HOTKEY_BINDINGS,
      quickChoices: [...DEFAULT_HOTKEY_BINDINGS.quickChoices] as [
        string,
        string,
        string,
        string,
      ],
    })),
    updateHotkeyBindings: vi.fn(async (bindings) => bindings),
    syncActiveCardHotkeys: vi.fn(async () => {}),
    getSuppressionState: vi.fn(async () => ({ ...DEFAULT_SUPPRESSION_STATE })),
    setDndEnabled: vi.fn(async (enabled) => ({
      ...DEFAULT_SUPPRESSION_STATE,
      dndEnabled: enabled,
      isSuppressed: enabled,
    })),
    setChimeMuted: vi.fn(async (muted) => ({
      ...DEFAULT_SUPPRESSION_STATE,
      chimeMuted: muted,
    })),
    onAlertCreated: () => noopUnsub,
    onAlertDismissed: () => noopUnsub,
    onCardExpanded: () => noopUnsub,
    onCardCollapsed: () => noopUnsub,
    onDotStatusChanged: () => noopUnsub,
    onWorkingStatusChanged: () => noopUnsub,
    onBridgeSettingsUpdated: () => noopUnsub,
    onHotkeyTriggered: () => noopUnsub,
    onHotkeyBindingsUpdated: () => noopUnsub,
    onSuppressionChanged: () => noopUnsub,
    onChimeRequested: () => noopUnsub,
    ...overrides,
  };
}
