export interface MonitorBounds {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface DotPlacement {
  monitorId: string;
  normalizedX: number;
}

export interface SnappedPosition {
  x: number;
  y: number;
  placement: DotPlacement;
}

export interface PlacementContext {
  monitors: MonitorBounds[];
  windowWidth: number;
  windowX: number;
  windowY: number;
  placement: DotPlacement | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function selectTargetMonitor(
  targetCenterX: number,
  targetY: number,
  monitors: readonly MonitorBounds[]
): MonitorBounds | null {
  if (monitors.length === 0) {
    return null;
  }

  const horizontalMatches = monitors.filter(
    (m) => targetCenterX >= m.x && targetCenterX < m.x + m.width
  );

  if (horizontalMatches.length > 0) {
    const exact = horizontalMatches.find(
      (m) => targetY >= m.y && targetY < m.y + m.height
    );
    if (exact) {
      return exact;
    }

    return horizontalMatches.reduce((best, candidate) =>
      Math.abs(targetY - candidate.y) < Math.abs(targetY - best.y)
        ? candidate
        : best
    );
  }

  return monitors.reduce((best, candidate) => {
    const bestClampedX = clamp(
      targetCenterX,
      best.x,
      Math.max(best.x, best.x + best.width - 1)
    );
    const bestDx = targetCenterX - bestClampedX;
    const bestDy = targetY - best.y;
    const bestDistSq = bestDx * bestDx + bestDy * bestDy;

    const candClampedX = clamp(
      targetCenterX,
      candidate.x,
      Math.max(candidate.x, candidate.x + candidate.width - 1)
    );
    const candDx = targetCenterX - candClampedX;
    const candDy = targetY - candidate.y;
    const candDistSq = candDx * candDx + candDy * candDy;

    return candDistSq < bestDistSq ? candidate : best;
  });
}

export function snapToTopEdge(
  targetCenterX: number,
  targetY: number,
  windowWidth: number,
  monitors: readonly MonitorBounds[]
): SnappedPosition | null {
  const monitor = selectTargetMonitor(targetCenterX, targetY, monitors);
  if (!monitor) {
    return null;
  }

  const travel = Math.max(0, monitor.width - windowWidth);
  const minX = monitor.x;
  const maxX = monitor.x + travel;
  const desiredLeft = Math.round(targetCenterX - windowWidth / 2);
  const clampedX = clamp(desiredLeft, minX, maxX);
  const normalizedX =
    travel > 0 ? clamp((clampedX - minX) / travel, 0, 1) : 0.5;

  return {
    x: clampedX,
    y: monitor.y,
    placement: {
      monitorId: monitor.id,
      normalizedX,
    },
  };
}

export function restorePlacement(
  saved: DotPlacement | null | undefined,
  windowWidth: number,
  monitors: readonly MonitorBounds[]
): SnappedPosition | null {
  if (monitors.length === 0) {
    return null;
  }

  const matched = saved
    ? monitors.find((m) => m.id === saved.monitorId)
    : undefined;

  let monitor: MonitorBounds;
  let normalizedX: number;

  if (matched && saved) {
    monitor = matched;
    normalizedX = Number.isFinite(saved.normalizedX)
      ? clamp(saved.normalizedX, 0, 1)
      : 0.5;
  } else {
    const fallback = monitors.find((m) => m.isPrimary) ?? monitors[0];
    if (!fallback) {
      return null;
    }
    monitor = fallback;
    normalizedX = 0.5;
  }

  const travel = Math.max(0, monitor.width - windowWidth);
  const x = monitor.x + Math.round(normalizedX * travel);

  return {
    x,
    y: monitor.y,
    placement: {
      monitorId: monitor.id,
      normalizedX,
    },
  };
}
