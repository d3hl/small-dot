import type { Alert, Reply, ReplyResult, WorkingStatus } from '@small-dot/protocol';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { DotPlacement, PlacementContext } from '../placement/topEdgePlacement';

export type { DotPlacement, MonitorBounds, PlacementContext, SnappedPosition } from '../placement/topEdgePlacement';

export type Unsubscribe = () => void;

export interface DesktopBridge {
  getActiveAlerts(): Promise<Alert[]>;
  getWorkingStatus(): Promise<WorkingStatus>;
  dismissAlert(alertId: string): Promise<void>;
  submitReply(reply: Reply): Promise<ReplyResult>;
  jumpToAlert(alertId: string): Promise<ReplyResult>;
  getPlacementContext(): Promise<PlacementContext>;
  setWindowPosition(x: number, y: number): Promise<void>;
  saveDotPlacement(placement: DotPlacement): Promise<void>;
  focusOverlayWindow(): Promise<void>;
  onAlertCreated(listener: (alert: Alert) => void): Unsubscribe;
  onAlertDismissed(listener: (alertId: string) => void): Unsubscribe;
  onWorkingStatusChanged(listener: (status: WorkingStatus) => void): Unsubscribe;
}

export function createTauriBridge(): DesktopBridge {
  return {
    async getActiveAlerts() {
      return invoke<Alert[]>('get_active_alerts');
    },

    async getWorkingStatus() {
      return invoke<WorkingStatus>('get_working_status');
    },

    async dismissAlert(alertId: string) {
      await invoke<boolean>('dismiss_alert', { alertId });
    },

    async submitReply(reply: Reply) {
      try {
        await invoke<void>('submit_reply', { reply });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: typeof err === 'string' ? err : err instanceof Error ? err.message : 'Failed to deliver Reply',
        };
      }
    },

    async jumpToAlert(alertId: string) {
      try {
        await invoke<void>('jump_to_alert', { alertId });
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: typeof err === 'string' ? err : err instanceof Error ? err.message : 'Failed to jump to Orca',
        };
      }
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

    onWorkingStatusChanged(listener) {
      let active = true;
      let unlisten: Unsubscribe | undefined;

      void listen<WorkingStatus>('agent:working', (event) => {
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
  };
}
