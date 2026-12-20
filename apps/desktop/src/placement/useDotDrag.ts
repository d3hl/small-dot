import {
  type MutableRefObject,
  type PointerEvent,
  useRef,
  useState,
} from "react";
import type { DesktopBridge, PlacementContext } from "../bridge/tauriBridge";
import { type SnappedPosition, snapToTopEdge } from "./topEdgePlacement";

interface DragSession {
  pointerId: number;
  startScreenX: number;
  startScreenY: number;
  startWindowX: number;
  startWindowY: number;
  startCursorY: number;
  startScale: number;
  startWindowWidth: number;
  latestWindowWidth: number;
  moved: boolean;
  latestSnapped: SnappedPosition | null;
}

const DRAG_THRESHOLD_PX = 3;

function getDevicePixelRatio(): number {
  if (
    typeof window !== "undefined" &&
    Number.isFinite(window.devicePixelRatio) &&
    window.devicePixelRatio > 0
  ) {
    return window.devicePixelRatio;
  }
  return 1;
}

export interface UseDotDragResult {
  isDragging: boolean;
  handleDotPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  handleDotPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  finishDrag: (event: PointerEvent<HTMLButtonElement>) => void;
  consumeSuppressedClick: () => boolean;
}

export function useDotDrag(
  bridge: DesktopBridge,
  placementContextRef: MutableRefObject<PlacementContext | null>
): UseDotDragResult {
  const [isDragging, setIsDragging] = useState(false);
  const dragSessionRef = useRef<DragSession | null>(null);
  const suppressNextClickRef = useRef(false);

  const handleDotPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return;
    }

    const ctx = placementContextRef.current;
    if (!ctx || ctx.monitors.length === 0) {
      return;
    }

    if (typeof event.currentTarget.setPointerCapture === "function") {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in synthetic test environments without active pointer capture support.
      }
    }

    const startScale = getDevicePixelRatio();
    const clientY = Number.isFinite(event.clientY) ? event.clientY : 0;

    dragSessionRef.current = {
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      startWindowX: ctx.windowX,
      startWindowY: ctx.windowY,
      startCursorY: ctx.windowY + clientY * startScale,
      startScale,
      startWindowWidth: ctx.windowWidth,
      latestWindowWidth: ctx.windowWidth,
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

    const dxLogical = event.screenX - session.startScreenX;
    const dyLogical = event.screenY - session.startScreenY;

    if (
      !session.moved &&
      Math.hypot(dxLogical, dyLogical) < DRAG_THRESHOLD_PX
    ) {
      return;
    }

    if (!session.moved) {
      session.moved = true;
      setIsDragging(true);
    }

    const scale = getDevicePixelRatio();
    const dx = dxLogical * scale;
    const dy = dyLogical * scale;
    const effectiveWindowWidth = Math.max(
      1,
      Math.round((session.startWindowWidth * scale) / session.startScale)
    );

    const nextWindowLeft = session.startWindowX + dx;
    const nextCenterX = nextWindowLeft + effectiveWindowWidth / 2;
    const nextTargetY = session.startCursorY + dy;

    const snapped = snapToTopEdge(
      nextCenterX,
      nextTargetY,
      effectiveWindowWidth,
      ctx.monitors
    );
    if (!snapped) {
      return;
    }

    session.latestWindowWidth = effectiveWindowWidth;
    const prev = session.latestSnapped;
    if (!prev || prev.x !== snapped.x || prev.y !== snapped.y) {
      session.latestSnapped = snapped;
      ctx.windowX = snapped.x;
      ctx.windowY = snapped.y;
      ctx.windowWidth = effectiveWindowWidth;
      ctx.placement = snapped.placement;
      void bridge.setWindowPosition(snapped.x, snapped.y);
    }
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    if (typeof event.currentTarget.releasePointerCapture === "function") {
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

  const consumeSuppressedClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return true;
    }
    return false;
  };

  return {
    isDragging,
    handleDotPointerDown,
    handleDotPointerMove,
    finishDrag,
    consumeSuppressedClick,
  };
}
