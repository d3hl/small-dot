import {
  DEFAULT_HOTKEY_BINDINGS,
  type BridgeSettings,
  type BridgeSettingsSaveResult,
  type BridgeSettingsUpdate,
  type HotkeyBindings,
} from '@small-dot/protocol';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { DesktopBridge } from '../bridge/tauriBridge';
import { SettingsView } from '../components/SettingsView';

const INITIAL_SETTINGS: BridgeSettings = {
  bindHost: '127.0.0.1',
  port: 19420,
  bearerToken: 'initial-token-0123456789abcdef0123456789abcdef',
  allowUnauthenticatedLocalhost: false,
};

function createSettingsStubBridge(options?: {
  initialSettings?: BridgeSettings;
  initialHotkeys?: HotkeyBindings;
  onUpdateSettings?: (update: BridgeSettingsUpdate) => Promise<BridgeSettingsSaveResult>;
  onRotateToken?: () => Promise<BridgeSettings>;
  onUpdateHotkeys?: (bindings: HotkeyBindings) => Promise<HotkeyBindings>;
}) {
  let currentSettings = options?.initialSettings ?? { ...INITIAL_SETTINGS };
  let currentHotkeys = options?.initialHotkeys ?? {
    ...DEFAULT_HOTKEY_BINDINGS,
    quickChoices: [...DEFAULT_HOTKEY_BINDINGS.quickChoices] as [string, string, string, string],
  };

  const getBridgeSettings = vi.fn(async () => currentSettings);
  const updateBridgeSettings = vi.fn(
    async (update: BridgeSettingsUpdate): Promise<BridgeSettingsSaveResult> => {
      if (options?.onUpdateSettings) {
        return options.onUpdateSettings(update);
      }
      const restartRequired =
        update.bindHost !== currentSettings.bindHost || update.port !== currentSettings.port;
      currentSettings = {
        ...currentSettings,
        ...update,
      };
      return { settings: currentSettings, restartRequired };
    },
  );
  const rotateBearerToken = vi.fn(async (): Promise<BridgeSettings> => {
    if (options?.onRotateToken) {
      return options.onRotateToken();
    }
    currentSettings = {
      ...currentSettings,
      bearerToken: 'rotated-token-fedcba9876543210fedcba9876543210',
    };
    return currentSettings;
  });
  const getHotkeyBindings = vi.fn(async () => currentHotkeys);
  const updateHotkeyBindings = vi.fn(async (bindings: HotkeyBindings) => {
    if (options?.onUpdateHotkeys) {
      return options.onUpdateHotkeys(bindings);
    }
    currentHotkeys = bindings;
    return bindings;
  });

  const bridge: DesktopBridge = {
    getActiveAlerts: vi.fn(async () => []),
    dismissAlert: vi.fn(async () => {}),
    submitReply: vi.fn(async () => ({ ok: true })),
    jumpToAlert: vi.fn(async () => ({ ok: true })),
    getPlacementContext: vi.fn(async () => ({
      monitors: [],
      windowWidth: 420,
      windowX: 0,
      windowY: 0,
      placement: null,
    })),
    setWindowPosition: vi.fn(async () => {}),
    saveDotPlacement: vi.fn(async () => {}),
    focusOverlayWindow: vi.fn(async () => {}),
    getBridgeSettings,
    updateBridgeSettings,
    rotateBearerToken,
    getHotkeyBindings,
    updateHotkeyBindings,
    onAlertCreated: () => () => {},
    onAlertDismissed: () => () => {},
  };

  return {
    bridge,
    getBridgeSettings,
    updateBridgeSettings,
    rotateBearerToken,
    getHotkeyBindings,
    updateHotkeyBindings,
  };
}

describe('SettingsView (Seam 3 — Pairing, Auth & Hotkey Settings UI)', () => {
  it('loads bridge settings, validates bind address/port live, and saves updated settings', async () => {
    const user = userEvent.setup();
    const { bridge, updateBridgeSettings } = createSettingsStubBridge();

    render(<SettingsView bridge={bridge} />);

    const hostInput = await screen.findByLabelText(/bind address/i);
    const portInput = screen.getByLabelText(/port/i);
    const localhostToggle = screen.getByLabelText(/allow unauthenticated localhost/i);
    const saveButton = screen.getByRole('button', { name: /save bridge settings/i });

    expect(hostInput).toHaveValue('127.0.0.1');
    expect(portInput).toHaveValue(19420);
    expect(localhostToggle).not.toBeChecked();

    // Invalid bind address shows live validation error and disables Save
    await user.clear(hostInput);
    await user.type(hostInput, 'not-an-ip');
    expect(screen.getByText(/valid ipv4\/ipv6 address/i)).toBeInTheDocument();
    expect(saveButton).toBeDisabled();

    // Fix bind address to 0.0.0.0, change port to 20420, and enable localhost webhook toggle
    await user.clear(hostInput);
    await user.type(hostInput, '0.0.0.0');
    await user.clear(portInput);
    await user.type(portInput, '20420');
    await user.click(localhostToggle);

    expect(saveButton).toBeEnabled();
    await user.click(saveButton);

    await waitFor(() =>
      expect(updateBridgeSettings).toHaveBeenCalledWith({
        bindHost: '0.0.0.0',
        port: 20420,
        allowUnauthenticatedLocalhost: true,
      }),
    );

    // Since bind host/port changed, UI indicates restart is required
    expect(await screen.findByText(/restart/i)).toBeInTheDocument();
  });

  it('copies and rotates the bearer token live', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const { bridge, rotateBearerToken } = createSettingsStubBridge();

    render(<SettingsView bridge={bridge} />);

    const tokenField = await screen.findByTestId('bearer-token-value');
    expect(tokenField).toHaveValue(INITIAL_SETTINGS.bearerToken);

    // Copy bearer token
    await user.click(screen.getByRole('button', { name: /copy token/i }));
    expect(writeText).toHaveBeenCalledWith(INITIAL_SETTINGS.bearerToken);
    expect(screen.getByRole('button', { name: /copied/i })).toBeInTheDocument();

    // Rotate bearer token updates displayed token immediately
    await user.click(screen.getByRole('button', { name: /rotate token/i }));
    await waitFor(() => expect(rotateBearerToken).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('bearer-token-value')).toHaveValue(
      'rotated-token-fedcba9876543210fedcba9876543210',
    );
  });

  it('remaps global hotkeys with live validation for invalid and duplicate bindings', async () => {
    const user = userEvent.setup();
    const { bridge, updateHotkeyBindings } = createSettingsStubBridge();

    render(<SettingsView bridge={bridge} />);

    const dismissInput = await screen.findByLabelText(/dismiss \/ collapse/i);
    const focusReplyInput = screen.getByLabelText(/focus inline reply/i);
    const saveHotkeysButton = screen.getByRole('button', { name: /save hotkeys/i });

    expect(dismissInput).toHaveValue('Ctrl+Alt+X');
    expect(focusReplyInput).toHaveValue('Ctrl+Alt+R');

    // Invalid accelerator (missing modifier) shows live validation error and disables Save
    await user.clear(dismissInput);
    await user.type(dismissInput, 'X');
    expect(screen.getByText(/at least one modifier/i)).toBeInTheDocument();
    expect(saveHotkeysButton).toBeDisabled();

    // Duplicate accelerator (collides with Quick Choice 1: Ctrl+Alt+1) shows live duplicate error
    await user.clear(dismissInput);
    await user.type(dismissInput, 'Ctrl+Alt+1');
    expect(screen.getByText(/duplicate hotkey/i)).toBeInTheDocument();
    expect(saveHotkeysButton).toBeDisabled();

    // Valid unique accelerator enables Save and invokes updateHotkeyBindings
    await user.clear(dismissInput);
    await user.type(dismissInput, 'Ctrl+Shift+D');
    expect(saveHotkeysButton).toBeEnabled();

    await user.click(saveHotkeysButton);
    await waitFor(() =>
      expect(updateHotkeyBindings).toHaveBeenCalledWith({
        quickChoices: ['Ctrl+Alt+1', 'Ctrl+Alt+2', 'Ctrl+Alt+3', 'Ctrl+Alt+4'],
        dismiss: 'Ctrl+Shift+D',
        focusReply: 'Ctrl+Alt+R',
      }),
    );
  });
});
