import type { Alert } from '@small-dot/protocol';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import type { DesktopBridge, PlacementContext } from '../bridge/tauriBridge';
import {
  type SnappedPosition,
  restorePlacement,
  snapToTopEdge,
} from '../placement/topEdgePlacement';
import { Card } from './Card';
import { Dot } from './Dot';

interface SmallDotShellProps {
  bridge: DesktopBridge;
}

interface DragSession {
  pointerId: number;
  startScreenX: number;
  startScreenY: number;
  startWindowX: number;
  startWindowY: number;
  moved: boolean;
  latestSnapped: SnappedPosition | null;
}

const DRAG_THRESHOLD_PX = 3;

export function SmallDotShell({ bridge }: SmallDotShellProps) {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const placementContextRef = useRef<PlacementContext | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    let mounted = true;

    void bridge.getActiveAlerts().then((initial) => {
      if (mounted && initial.length > 0) {
        setAlerts(initial);
      }
    });

    void bridge.getPlacementContext().then((ctx) => {
      if (!mounted) {
        return;
      }

      const restored = restorePlacement(ctx.placement, ctx.windowWidth, ctx.monitors);
      if (restored) {
        placementContextRef.current = {
          ...ctx,
          windowX: restored.x,
          windowY: restored.y,
          placement: restored.placement,
        };
        if (restored.x !== ctx.windowX || restored.y !== ctx.windowY) {
          void bridge.setWindowPosition(restored.x, restored.y);
        }
      } else {
        placementContextRef.current = ctx;
      }
    });

    const unsubCreated = bridge.onAlertCreated((incoming) => {
      setAlerts((prev) => [incoming, ...prev.filter((a) => a.id !== incoming.id)]);
    });

    const unsubDismissed = bridge.onAlertDismissed((alertId) => {
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    });

    return () => {
      mounted = false;
      unsubCreated();
      unsubDismissed();
    };
  }, [bridge]);

  const activeAlert = alerts[0] ?? null;

  const handleDismiss = (alertId: string) => {
    setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    void bridge.dismissAlert(alertId);
  };

  const handleCardInteract = () => {
    void bridge.focusOverlayWindow();
  };

  const handleDotPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }

    const ctx = placementContextRef.current;
    if (!ctx || ctx.monitors.length === 0) {
      return;
    }

    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in synthetic test environments without active pointer capture support.
      }
    }

    dragSessionRef.current = {
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      startWindowX: ctx.windowX,
      startWindowY: ctx.windowY,
      moved: false,
      latestSnapped: null,
    };
  };

  const handleDotPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    const ctx = placementContextRef.current;
    if (!session || !ctx || session.pointerId !== event.pointerId) {
      return;
    }

    const dx = event.screenX - session.startScreenX;
    const dy = event.screenY - session.startScreenY;

    if (!session.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
      return;
    }

    if (!session.moved) {
      session.moved = true;
      setIsDragging(true);
    }

    const nextWindowLeft = session.startWindowX + dx;
    const nextCenterX = nextWindowLeft + ctx.windowWidth / 2;
    const nextTargetY = session.startWindowY + dy;

    const snapped = snapToTopEdge(
      nextCenterX,
      nextTargetY,
      ctx.windowWidth,
      ctx.monitors,
    );
    if (!snapped) {
      return;
    }

    const prev = session.latestSnapped;
    if (!prev || prev.x !== snapped.x || prev.y !== snapped.y) {
      session.latestSnapped = snapped;
      ctx.windowX = snapped.x;
      ctx.windowY = snapped.y;
      ctx.placement = snapped.placement;
      void bridge.setWindowPosition(snapped.x, snapped.y);
    }
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    if (typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore if pointer capture was not active.
      }
    }

    dragSessionRef.current = null;
    setIsDragging(false);

    if (session.moved && session.latestSnapped) {
      suppressNextClickRef.current = true;
      void bridge.saveDotPlacement(session.latestSnapped.placement);
    }
  };

  const handleDotClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
  };

  return (
    <main className="flex w-full justify-center bg-transparent">
      {activeAlert ? (
        <Card
          alert={activeAlert}
          onDismiss={handleDismiss}
          onInteract={handleCardInteract}
        />
      ) : (
        <Dot
          hasPendingAlert={false}
          isDragging={isDragging}
          onClick={handleDotClick}
          onPointerDown={handleDotPointerDown}
          onPointerMove={handleDotPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        />
      )}
    </main>
  );
}
