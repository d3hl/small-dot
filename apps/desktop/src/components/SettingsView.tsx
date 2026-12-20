import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
  DEFAULT_HOTKEY_BINDINGS,
  normalizeHotkeyAccelerator,
  validateBindHost,
  validateHotkeyBindings,
  validatePort,
  type BridgeSettings,
  type HotkeyBindings,
  type HotkeyFieldKey,
} from "@small-dot/protocol";
import { useEffect, useMemo, useState } from "react";
import type { DesktopBridge } from "../bridge/tauriBridge";

interface SettingsViewProps {
  bridge: DesktopBridge;
}

const QUICK_CHOICE_FIELDS: ReadonlyArray<{
  label: string;
  fieldKey: HotkeyFieldKey;
}> = [
  { label: "Quick Choice 1", fieldKey: "quickChoices.0" },
  { label: "Quick Choice 2", fieldKey: "quickChoices.1" },
  { label: "Quick Choice 3", fieldKey: "quickChoices.2" },
  { label: "Quick Choice 4", fieldKey: "quickChoices.3" },
];

export function SettingsView({ bridge }: SettingsViewProps) {
  const [savedSettings, setSavedSettings] = useState<BridgeSettings | null>(
    null
  );
  const [bindHost, setBindHost] = useState(DEFAULT_BRIDGE_HOST);
  const [portInput, setPortInput] = useState(String(DEFAULT_BRIDGE_PORT));
  const [bearerToken, setBearerToken] = useState("");
  const [allowUnauthLocalhost, setAllowUnauthLocalhost] = useState(false);

  const [savingBridge, setSavingBridge] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedWsUrl, setCopiedWsUrl] = useState(false);
  const [bridgeMessage, setBridgeMessage] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);

  const [savedHotkeys, setSavedHotkeys] = useState<HotkeyBindings>(
    DEFAULT_HOTKEY_BINDINGS
  );
  const [hotkeys, setHotkeys] = useState<HotkeyBindings>(
    DEFAULT_HOTKEY_BINDINGS
  );
  const [savingHotkeys, setSavingHotkeys] = useState(false);
  const [hotkeysMessage, setHotkeysMessage] = useState<string | null>(null);
  const [hotkeysError, setHotkeysError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    void bridge.getBridgeSettings().then((settings) => {
      if (!mounted) {
        return;
      }
      setSavedSettings(settings);
      setBindHost(settings.bindHost);
      setPortInput(String(settings.port));
      setBearerToken(settings.bearerToken);
      setAllowUnauthLocalhost(settings.allowUnauthenticatedLocalhost);
    });

    void bridge.getHotkeyBindings().then((bindings) => {
      if (!mounted) {
        return;
      }
      setSavedHotkeys(bindings);
      setHotkeys(bindings);
    });

    const unsubSettings = bridge.onBridgeSettingsUpdated((settings) => {
      setSavedSettings(settings);
      setBearerToken(settings.bearerToken);
    });

    const unsubHotkeys = bridge.onHotkeyBindingsUpdated((bindings) => {
      setSavedHotkeys(bindings);
      setHotkeys(bindings);
    });

    return () => {
      mounted = false;
      unsubSettings();
      unsubHotkeys();
    };
  }, [bridge]);

  const parsedPort = useMemo(() => {
    const trimmed = portInput.trim();
    if (!/^\d+$/.test(trimmed)) {
      return Number.NaN;
    }
    return Number(trimmed);
  }, [portInput]);

  const hostError = useMemo(() => validateBindHost(bindHost), [bindHost]);
  const portError = useMemo(() => validatePort(parsedPort), [parsedPort]);

  const bridgeDirty = useMemo(() => {
    if (!savedSettings) {
      return false;
    }
    return (
      bindHost.trim() !== savedSettings.bindHost ||
      parsedPort !== savedSettings.port ||
      allowUnauthLocalhost !== savedSettings.allowUnauthenticatedLocalhost
    );
  }, [savedSettings, bindHost, parsedPort, allowUnauthLocalhost]);

  const canSaveBridge =
    !savingBridge && hostError === null && portError === null && bridgeDirty;

  const hotkeyErrors = useMemo(
    () => validateHotkeyBindings(hotkeys),
    [hotkeys]
  );
  const hasHotkeyErrors = Object.keys(hotkeyErrors).length > 0;

  const hotkeysDirty = useMemo(() => {
    return (
      hotkeys.dismiss !== savedHotkeys.dismiss ||
      hotkeys.focusReply !== savedHotkeys.focusReply ||
      hotkeys.quickChoices.some(
        (val, idx) => val !== savedHotkeys.quickChoices[idx]
      )
    );
  }, [hotkeys, savedHotkeys]);

  const canSaveHotkeys = !savingHotkeys && !hasHotkeyErrors && hotkeysDirty;

  const displayHost = useMemo(() => {
    const trimmed = bindHost.trim();
    if (!trimmed) {
      return DEFAULT_BRIDGE_HOST;
    }
    return trimmed.includes(":") ? `[${trimmed}]` : trimmed;
  }, [bindHost]);

  const displayPort =
    Number.isInteger(parsedPort) && parsedPort > 0
      ? parsedPort
      : DEFAULT_BRIDGE_PORT;
  const pairingWsUrl = `ws://${displayHost}:${displayPort}/ws`;

  const handleSaveBridgeSettings = async () => {
    if (!canSaveBridge) {
      return;
    }
    setSavingBridge(true);
    setBridgeError(null);
    setBridgeMessage(null);
    try {
      const result = await bridge.updateBridgeSettings({
        bindHost: bindHost.trim(),
        port: parsedPort,
        allowUnauthenticatedLocalhost: allowUnauthLocalhost,
      });
      setSavedSettings(result.settings);
      setBindHost(result.settings.bindHost);
      setPortInput(String(result.settings.port));
      setAllowUnauthLocalhost(result.settings.allowUnauthenticatedLocalhost);
      setBridgeMessage(
        result.restartRequired
          ? "Settings saved. Restart Small Dot to bind the new address or port."
          : "Bridge settings saved."
      );
    } catch (err) {
      setBridgeError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Failed to save bridge settings"
      );
    } finally {
      setSavingBridge(false);
    }
  };

  const handleCopyToken = async () => {
    if (!bearerToken) {
      return;
    }
    try {
      await navigator.clipboard?.writeText(bearerToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1800);
    } catch {
      setBridgeError("Unable to copy bearer token to clipboard");
    }
  };

  const handleCopyWsUrl = async () => {
    try {
      await navigator.clipboard?.writeText(pairingWsUrl);
      setCopiedWsUrl(true);
      setTimeout(() => setCopiedWsUrl(false), 1800);
    } catch {
      setBridgeError("Unable to copy WebSocket URL to clipboard");
    }
  };

  const handleRotateToken = async () => {
    if (rotatingToken) {
      return;
    }
    setRotatingToken(true);
    setBridgeError(null);
    setBridgeMessage(null);
    try {
      const updated = await bridge.rotateBearerToken();
      setSavedSettings(updated);
      setBearerToken(updated.bearerToken);
      setCopiedToken(false);
      setBridgeMessage(
        "Bearer token rotated. Existing clients must reconnect with the new token."
      );
    } catch (err) {
      setBridgeError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Failed to rotate bearer token"
      );
    } finally {
      setRotatingToken(false);
    }
  };

  const handleQuickChoiceChange = (index: number, value: string) => {
    setHotkeysError(null);
    setHotkeysMessage(null);
    setHotkeys((prev) => {
      const nextChoices = [...prev.quickChoices] as [
        string,
        string,
        string,
        string,
      ];
      nextChoices[index] = value;
      return {
        ...prev,
        quickChoices: nextChoices,
      };
    });
  };

  const handleSaveHotkeys = async () => {
    if (!canSaveHotkeys) {
      return;
    }
    setSavingHotkeys(true);
    setHotkeysError(null);
    setHotkeysMessage(null);

    const normalizedQuickChoices = hotkeys.quickChoices.map((raw) => {
      const res = normalizeHotkeyAccelerator(raw);
      return res.ok ? res.normalized : raw.trim();
    }) as [string, string, string, string];
    const dismissRes = normalizeHotkeyAccelerator(hotkeys.dismiss);
    const focusRes = normalizeHotkeyAccelerator(hotkeys.focusReply);

    const payload: HotkeyBindings = {
      quickChoices: normalizedQuickChoices,
      dismiss: dismissRes.ok ? dismissRes.normalized : hotkeys.dismiss.trim(),
      focusReply: focusRes.ok ? focusRes.normalized : hotkeys.focusReply.trim(),
    };

    try {
      const updated = await bridge.updateHotkeyBindings(payload);
      setSavedHotkeys(updated);
      setHotkeys(updated);
      setHotkeysMessage("Global hotkeys updated.");
    } catch (err) {
      setHotkeysError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : "Failed to update global hotkeys"
      );
    } finally {
      setSavingHotkeys(false);
    }
  };

  const handleResetHotkeys = () => {
    setHotkeysError(null);
    setHotkeysMessage(null);
    setHotkeys({
      quickChoices: [...DEFAULT_HOTKEY_BINDINGS.quickChoices] as [
        string,
        string,
        string,
        string,
      ],
      dismiss: DEFAULT_HOTKEY_BINDINGS.dismiss,
      focusReply: DEFAULT_HOTKEY_BINDINGS.focusReply,
    });
  };

  return (
    <div
      data-testid="settings-view"
      className="h-screen w-full overflow-y-auto bg-zinc-950 px-6 py-5 text-zinc-100 select-text"
    >
      <header className="mb-5 border-b border-zinc-800 pb-3">
        <h1 className="text-lg font-semibold tracking-tight text-white">
          Small Dot Settings
        </h1>
        <p className="mt-0.5 text-xs text-zinc-400">
          Configure bridge pairing, authentication, and global hotkeys.
        </p>
      </header>

      <section
        aria-labelledby="bridge-settings-heading"
        className="mb-6 space-y-4"
      >
        <h2
          id="bridge-settings-heading"
          className="text-xs font-semibold tracking-wider text-zinc-400 uppercase"
        >
          Bridge &amp; Pairing
        </h2>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label
              htmlFor="bind-host"
              className="mb-1 block text-xs font-medium text-zinc-300"
            >
              Bind Address
            </label>
            <input
              id="bind-host"
              type="text"
              value={bindHost}
              onChange={(e) => {
                setBindHost(e.target.value);
                setBridgeMessage(null);
                setBridgeError(null);
              }}
              placeholder="127.0.0.1 or 0.0.0.0"
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-sm text-zinc-100 focus:border-sky-500 focus:outline-none"
            />
            {hostError && (
              <p role="alert" className="mt-1 text-xs text-rose-400">
                {hostError}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="bind-port"
              className="mb-1 block text-xs font-medium text-zinc-300"
            >
              Port
            </label>
            <input
              id="bind-port"
              type="number"
              min={1}
              max={65535}
              value={portInput}
              onChange={(e) => {
                setPortInput(e.target.value);
                setBridgeMessage(null);
                setBridgeError(null);
              }}
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-sm text-zinc-100 focus:border-sky-500 focus:outline-none"
            />
            {portError && (
              <p role="alert" className="mt-1 text-xs text-rose-400">
                {portError}
              </p>
            )}
          </div>
        </div>

        <div>
          <label
            htmlFor="pairing-ws-url"
            className="mb-1 block text-xs font-medium text-zinc-300"
          >
            WebSocket Pairing URL
          </label>
          <div className="flex gap-2">
            <input
              id="pairing-ws-url"
              type="text"
              readOnly
              value={pairingWsUrl}
              className="w-full rounded-md border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 font-mono text-xs text-zinc-300"
            />
            <button
              type="button"
              onClick={() => {
                void handleCopyWsUrl();
              }}
              className="shrink-0 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              {copiedWsUrl ? "Copied" : "Copy URL"}
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="bearer-token"
            className="mb-1 block text-xs font-medium text-zinc-300"
          >
            Bearer Token
          </label>
          <div className="flex gap-2">
            <input
              id="bearer-token"
              data-testid="bearer-token-value"
              type="text"
              readOnly
              value={bearerToken}
              className="w-full rounded-md border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 font-mono text-xs text-zinc-200"
            />
            <button
              type="button"
              onClick={() => {
                void handleCopyToken();
              }}
              disabled={!bearerToken}
              className="shrink-0 rounded-md border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 disabled:opacity-50"
            >
              {copiedToken ? "Copied" : "Copy Token"}
            </button>
            <button
              type="button"
              onClick={() => {
                void handleRotateToken();
              }}
              disabled={rotatingToken}
              className="shrink-0 rounded-md border border-amber-700/70 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/70 disabled:opacity-50"
            >
              {rotatingToken ? "Rotating…" : "Rotate Token"}
            </button>
          </div>
          <p className="mt-1 text-[11px] text-zinc-400">
            Required via{" "}
            <code className="text-zinc-300">
              Authorization: Bearer &lt;token&gt;
            </code>{" "}
            on all non-loopback HTTP and WebSocket connections.
          </p>
        </div>

        <label className="flex items-start gap-2.5 rounded-md border border-zinc-800 bg-zinc-900/40 p-3">
          <input
            id="allow-unauth-localhost"
            type="checkbox"
            checked={allowUnauthLocalhost}
            onChange={(e) => {
              setAllowUnauthLocalhost(e.target.checked);
              setBridgeMessage(null);
              setBridgeError(null);
            }}
            className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-sky-500"
          />
          <span className="text-xs leading-relaxed text-zinc-200">
            Allow unauthenticated localhost (
            <code className="text-zinc-300">127.0.0.1</code>) webhook requests
            <span className="block text-[11px] text-zinc-400">
              Permits local scripts to POST to <code>/alerts</code> without a
              bearer token. Non-loopback and WebSocket connections always
              require the bearer token.
            </span>
          </span>
        </label>

        {bridgeError && (
          <p role="alert" className="text-xs text-rose-400">
            {bridgeError}
          </p>
        )}
        {bridgeMessage && (
          <p role="status" className="text-xs text-emerald-400">
            {bridgeMessage}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={!canSaveBridge}
            onClick={() => {
              void handleSaveBridgeSettings();
            }}
            className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {savingBridge ? "Saving…" : "Save Bridge Settings"}
          </button>
        </div>
      </section>

      <section
        aria-labelledby="hotkeys-settings-heading"
        className="space-y-3 border-t border-zinc-800 pt-5"
      >
        <div className="flex items-center justify-between">
          <h2
            id="hotkeys-settings-heading"
            className="text-xs font-semibold tracking-wider text-zinc-400 uppercase"
          >
            Global Hotkeys
          </h2>
          <button
            type="button"
            onClick={handleResetHotkeys}
            className="text-xs text-zinc-400 hover:text-zinc-200"
          >
            Reset Defaults
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {QUICK_CHOICE_FIELDS.map(({ label, fieldKey }, index) => {
            const error = hotkeyErrors[fieldKey];
            const inputId = `hotkey-choice-${index + 1}`;
            return (
              <div key={inputId}>
                <label
                  htmlFor={inputId}
                  className="mb-1 block text-xs font-medium text-zinc-300"
                >
                  {label}
                </label>
                <input
                  id={inputId}
                  type="text"
                  value={hotkeys.quickChoices[index]}
                  onChange={(e) =>
                    handleQuickChoiceChange(index, e.target.value)
                  }
                  className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500 focus:outline-none"
                />
                {error && (
                  <p role="alert" className="mt-1 text-[11px] text-rose-400">
                    {error}
                  </p>
                )}
              </div>
            );
          })}

          <div>
            <label
              htmlFor="hotkey-dismiss"
              className="mb-1 block text-xs font-medium text-zinc-300"
            >
              Dismiss / Collapse
            </label>
            <input
              id="hotkey-dismiss"
              type="text"
              value={hotkeys.dismiss}
              onChange={(e) => {
                setHotkeysError(null);
                setHotkeysMessage(null);
                setHotkeys((prev) => ({ ...prev, dismiss: e.target.value }));
              }}
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500 focus:outline-none"
            />
            {hotkeyErrors.dismiss && (
              <p role="alert" className="mt-1 text-[11px] text-rose-400">
                {hotkeyErrors.dismiss}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="hotkey-focus-reply"
              className="mb-1 block text-xs font-medium text-zinc-300"
            >
              Focus Inline Reply
            </label>
            <input
              id="hotkey-focus-reply"
              type="text"
              value={hotkeys.focusReply}
              onChange={(e) => {
                setHotkeysError(null);
                setHotkeysMessage(null);
                setHotkeys((prev) => ({ ...prev, focusReply: e.target.value }));
              }}
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-sky-500 focus:outline-none"
            />
            {hotkeyErrors.focusReply && (
              <p role="alert" className="mt-1 text-[11px] text-rose-400">
                {hotkeyErrors.focusReply}
              </p>
            )}
          </div>
        </div>

        {hotkeysError && (
          <p role="alert" className="text-xs text-rose-400">
            {hotkeysError}
          </p>
        )}
        {hotkeysMessage && (
          <p role="status" className="text-xs text-emerald-400">
            {hotkeysMessage}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={!canSaveHotkeys}
            onClick={() => {
              void handleSaveHotkeys();
            }}
            className="rounded-md bg-sky-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {savingHotkeys ? "Saving…" : "Save Hotkeys"}
          </button>
        </div>
      </section>
    </div>
  );
}
