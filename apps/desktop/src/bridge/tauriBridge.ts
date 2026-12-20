import type { Alert } from '@small-dot/protocol';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { DotPlacement, PlacementContext } from '../placement/topEdgePlacement';

export type { DotPlacement, MonitorBounds, PlacementContext, SnappedPosition } from '../placement/topEdgePlacement';

export type Unsubscribe = () => void;

export interface DesktopBridge {
  getActiveAlerts(): Promise<Alert[]>;
  dismissAlert(alertId: string): Promise<void>;
  getPlacementContext(): Promise<PlacementContext>;
  setWindowPosition(x: number, y: number): Promise<void>;
  saveDotPlacement(placement: DotPlacement): Promise<void>;
  focusOverlayWindow(): Promise<void>;
  onAlertCreated(listener: (alert: Alert) => void): Unsubscribe;
  onAlertDismissed(listener: (alertId: string) => void): Unsubscribe;
}

export function createTauriBridge(): DesktopBridge {
  return {
    async getActiveAlerts() {
      return invoke<Alert[]>('get_active_alerts');
    },

    async dismissAlert(alertId: string) {
      await invoke<boolean>('dismiss_alert', { alertId });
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
      let active = true;
      let unlisten: Unsubscribe | undefined;

      void listen<Alert>('alert:created', (event) => {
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
    },

    onAlertDismissed(listener) {
      let active = true;
      let unlisten: Unsubscribe | undefined;

      void listen<{ alertId: string }>('alert:dismissed', (event) => {
        if (active) {
          listener(event.payload.alertId);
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
    },
  };
}
