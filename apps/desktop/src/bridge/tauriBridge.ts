import type {
  Alert,
  AlertKind,
  BridgeSettings,
  BridgeSettingsSaveResult,
  BridgeSettingsUpdate,
  DotStatus,
  HotkeyAction,
  HotkeyBindings,
  QueueState,
  Reply,
  ReplyResult,
  SuppressionState,
  WorkingStatus,
} from "@small-dot/protocol";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  DotPlacement,
  PlacementContext,
} from "../placement/topEdgePlacement";

export type {
  DotPlacement,
  MonitorBounds,
  PlacementContext,
  SnappedPosition,
} from "../placement/topEdgePlacement";

export type Unsubscribe = () => void;

export interface DotStatusEvent {
  status: DotStatus;
  unreadCount: number;
  workingCount: number;
}

export interface DesktopBridge {
  getActiveAlerts(): Promise<Alert[]>;
  getQueueState(): Promise<QueueState>;
  getWorkingStatus(): Promise<WorkingStatus>;
  dismissAlert(alertId: string): Promise<void>;
  expandCard(): Promise<void>;
  collapseCard(): Promise<void>;
  submitReply(reply: Reply): Promise<ReplyResult>;
  jumpToAlert(alertId: string): Promise<ReplyResult>;
  getPlacementContext(): Promise<PlacementContext>;
  setWindowPosition(x: number, y: number): Promise<void>;
  resizeOverlayWindow(width: number, height: number): Promise<void>;
  saveDotPlacement(placement: DotPlacement): Promise<void>;
  focusOverlayWindow(): Promise<void>;
  getBridgeSettings(): Promise<BridgeSettings>;
  updateBridgeSettings(
    update: BridgeSettingsUpdate
  ): Promise<BridgeSettingsSaveResult>;
  rotateBearerToken(): Promise<BridgeSettings>;
  getHotkeyBindings(): Promise<HotkeyBindings>;
  updateHotkeyBindings(bindings: HotkeyBindings): Promise<HotkeyBindings>;
  syncActiveCardHotkeys(expanded: boolean, choiceCount: number): Promise<void>;
  getSuppressionState(): Promise<SuppressionState>;
  setDndEnabled(enabled: boolean): Promise<SuppressionState>;
  setChimeMuted(muted: boolean): Promise<SuppressionState>;
  onAlertCreated(listener: (alert: Alert) => void): Unsubscribe;
  onAlertDismissed(listener: (alertId: string) => void): Unsubscribe;
  onCardExpanded(listener: () => void): Unsubscribe;
  onCardCollapsed(listener: () => void): Unsubscribe;
  onDotStatusChanged(listener: (event: DotStatusEvent) => void): Unsubscribe;
  onWorkingStatusChanged(
    listener: (status: WorkingStatus) => void
  ): Unsubscribe;
  onBridgeSettingsUpdated(
    listener: (settings: BridgeSettings) => void
  ): Unsubscribe;
  onHotkeyTriggered(listener: (action: HotkeyAction) => void): Unsubscribe;
  onHotkeyBindingsUpdated(
    listener: (bindings: HotkeyBindings) => void
  ): Unsubscribe;
  onSuppressionChanged(
    listener: (state: SuppressionState) => void
  ): Unsubscribe;
  onChimeRequested(listener: (kind: AlertKind) => void): Unsubscribe;
}

function subscribeEvent<T>(
  eventName: string,
  listener: (payload: T) => void
): Unsubscribe {
  let active = true;
  let unlisten: Unsubscribe | undefined;

  void listen<T>(eventName, (event) => {
    if (active) {
      listener(event.payload);
    }
  }).then((fn) => {
    if (active) {
      unlisten = fn;
    } else {
      fn();
    }
  });

  return () => {
    active = false;
    unlisten?.();
  };
}

export function createTauriBridge(): DesktopBridge {
  return {
    async getActiveAlerts() {
      return invoke<Alert[]>("get_active_alerts");
    },

    async getQueueState() {
      return invoke<QueueState>("get_queue_state");
    },

    async getWorkingStatus() {
      return invoke<WorkingStatus>("get_working_status");
    },

    async dismissAlert(alertId: string) {
      await invoke<boolean>("dismiss_alert", { alertId });
    },

    async expandCard() {
      await invoke<boolean>("expand_card");
    },

    async collapseCard() {
      await invoke<boolean>("collapse_card");
    },

    async submitReply(reply: Reply) {
      try {
        await invoke<void>("submit_reply", { reply });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            typeof err === "string"
              ? err
              : err instanceof Error
                ? err.message
                : "Failed to deliver Reply",
        };
      }
    },

    async jumpToAlert(alertId: string) {
      try {
        await invoke<void>("jump_to_alert", { alertId });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            typeof err === "string"
              ? err
              : err instanceof Error
                ? err.message
                : "Failed to jump to Orca",
        };
      }
    },

    async getPlacementContext() {
      return invoke<PlacementContext>("get_placement_context");
    },

    async setWindowPosition(x: number, y: number) {
      await invoke<void>("set_window_position", { x, y });
    },

    async resizeOverlayWindow(width: number, height: number) {
      await invoke<void>("resize_overlay_window", { width, height });
    },

    async saveDotPlacement(placement: DotPlacement) {
      await invoke<void>("save_dot_placement", { placement });
    },

    async focusOverlayWindow() {
      await invoke<void>("focus_overlay_window");
    },

    async getBridgeSettings() {
      return invoke<BridgeSettings>("get_bridge_settings");
    },

    async updateBridgeSettings(update: BridgeSettingsUpdate) {
      return invoke<BridgeSettingsSaveResult>("update_bridge_settings", {
        update,
      });
    },

    async rotateBearerToken() {
      return invoke<BridgeSettings>("rotate_bearer_token");
    },

    async getHotkeyBindings() {
      return invoke<HotkeyBindings>("get_hotkey_bindings");
    },

    async updateHotkeyBindings(bindings: HotkeyBindings) {
      return invoke<HotkeyBindings>("update_hotkey_bindings", { bindings });
    },

    async syncActiveCardHotkeys(expanded: boolean, choiceCount: number) {
      await invoke<void>("sync_active_card_hotkeys", { expanded, choiceCount });
    },

    async getSuppressionState() {
      return invoke<SuppressionState>("get_suppression_state");
    },

    async setDndEnabled(enabled: boolean) {
      return invoke<SuppressionState>("set_dnd_enabled", { enabled });
    },

    async setChimeMuted(muted: boolean) {
      return invoke<SuppressionState>("set_chime_muted", { muted });
    },

    onAlertCreated(listener) {
      return subscribeEvent<Alert>("alert:created", listener);
    },

    onAlertDismissed(listener) {
      return subscribeEvent<{ alertId: string }>(
        "alert:dismissed",
        (payload) => {
          listener(payload.alertId);
        }
      );
    },

    onCardExpanded(listener) {
      return subscribeEvent<unknown>("card:expanded", () => {
        listener();
      });
    },

    onCardCollapsed(listener) {
      return subscribeEvent<unknown>("card:collapsed", () => {
        listener();
      });
    },

    onDotStatusChanged(listener) {
      return subscribeEvent<DotStatusEvent>("dot:status-changed", listener);
    },

    onWorkingStatusChanged(listener) {
      return subscribeEvent<WorkingStatus>("agent:working", listener);
    },

    onBridgeSettingsUpdated(listener) {
      return subscribeEvent<BridgeSettings>("settings:updated", listener);
    },

    onHotkeyTriggered(listener) {
      return subscribeEvent<HotkeyAction>("hotkey:triggered", listener);
    },

    onHotkeyBindingsUpdated(listener) {
      return subscribeEvent<HotkeyBindings>("hotkeys:updated", listener);
    },

    onSuppressionChanged(listener) {
      return subscribeEvent<SuppressionState>("suppression:changed", listener);
    },

    onChimeRequested(listener) {
      return subscribeEvent<{ kind: AlertKind }>("chime:play", (payload) => {
        listener(payload.kind);
      });
    },
  };
}
