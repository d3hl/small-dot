import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  snapToTopEdge,
  type MonitorBounds,
} from "../placement/topEdgePlacement.js";

const fixturePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/protocol/fixtures/parity-vectors.json"
);

interface PlacementVector {
  name: string;
  targetCenterX: number;
  targetY: number;
  windowWidth: number;
  monitors: MonitorBounds[];
  expectedX: number;
  expectedY: number;
  expectedMonitorId: string;
}

const vectors = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  placement: PlacementVector[];
};

describe("top-edge placement parity vectors", () => {
  it("matches shared Rust/TS parity vectors", () => {
    for (const vec of vectors.placement) {
      const snapped = snapToTopEdge(
        vec.targetCenterX,
        vec.targetY,
        vec.windowWidth,
        vec.monitors
      );
      expect(snapped, vec.name).not.toBeNull();
      expect(snapped!.x, `${vec.name}: x`).toBe(vec.expectedX);
      expect(snapped!.y, `${vec.name}: y`).toBe(vec.expectedY);
      expect(snapped!.placement.monitorId, `${vec.name}: monitorId`).toBe(
        vec.expectedMonitorId
      );
    }
  });
});
