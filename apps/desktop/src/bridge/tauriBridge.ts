import type { Alert, DotStatus, QueueState } from '@small-dot/protocol';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { DotPlacement, PlacementContext } from '../placement/topEdgePlacement';

export type { DotPlacement, MonitorBounds, PlacementContext, SnappedPosition } from '../placement/topEdgePlacement';

export type Unsubscribe = () => void;

export interface DotStatusEvent {
  status: DotStatus;
  unreadCount: number;
  workingCount: number;
}

export interface DesktopBridge {
  getActiveAlerts(): Promise<Alert[]>;
  getQueueState?(): Promise<QueueState>;
  dismissAlert(alertId: string): Promise<void>;
  expandCard?(): Promise<void>;
  collapseCard?(): Promise<void>;
  getPlacementContext(): Promise<PlacementContext>;
  setWindowPosition(x: number, y: number): Promise<void>;
  saveDotPlacement(placement: DotPlacement): Promise<void>;
  focusOverlayWindow(): Promise<void>;
  onAlertCreated(listener: (alert: Alert) => void): Unsubscribe;
  onAlertDismissed(listener: (alertId: string) => void): Unsubscribe;
  onCardExpanded?(listener: () => void): Unsubscribe;
  onCardCollapsed?(listener: () => void): Unsubscribe;
  onDotStatusChanged?(listener: (event: DotStatusEvent) => void): Unsubscribe;
}

function subscribeEvent<T>(eventName: string, listener: (payload: T) => void): Unsubscribe {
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
      return invoke<Alert[]>('get_active_alerts');
    },

    async getQueueState() {
      return invoke<QueueState>('get_queue_state');
    },

    async dismissAlert(alertId: string) {
      await invoke<boolean>('dismiss_alert', { alertId });
    },

    async expandCard() {
      await invoke<boolean>('expand_card');
    },

    async collapseCard() {
      await invoke<boolean>('collapse_card');
    },

    async getPlacementContext() {
      return invoke<PlacementContext>('get_placement_context');
    },

    async setWindowPosition(x: number, y: number) {
      await invoke<void>('set_window_position', { x, y });
    },

    async saveDotPlacement(placement: DotPlacement) {
      await invoke<void>('save_dot_placement', { placement });
    },

    async focusOverlayWindow() {
      await invoke<void>('focus_overlay_window');
    },

    onAlertCreated(listener) {
      return subscribeEvent<Alert>('alert:created', listener);
    },

    onAlertDismissed(listener) {
      return subscribeEvent<{ alertId: string }>('alert:dismissed', (payload) => {
        listener(payload.alertId);
      });
    },

    onCardExpanded(listener) {
      return subscribeEvent<unknown>('card:expanded', () => {
        listener();
      });
    },

    onCardCollapsed(listener) {
      return subscribeEvent<unknown>('card:collapsed', () => {
        listener();
      });
    },

    onDotStatusChanged(listener) {
      return subscribeEvent<DotStatusEvent>('dot:status-changed', listener);
    },
  };
}
