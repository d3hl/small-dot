import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normalizeHotkeyAccelerator } from "./index.js";

const fixturePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../fixtures/parity-vectors.json"
);

interface HotkeyVector {
  input: string;
  ok: boolean;
  normalized?: string;
}

const vectors = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  hotkeys: HotkeyVector[];
};

describe("hotkey accelerator parity vectors", () => {
  it("matches shared Rust/TS parity vectors", () => {
    for (const vec of vectors.hotkeys) {
      const result = normalizeHotkeyAccelerator(vec.input);
      expect(result.ok, `input=${JSON.stringify(vec.input)}`).toBe(vec.ok);
      if (vec.ok && result.ok) {
        expect(result.normalized).toBe(vec.normalized);
      }
    }
  });
});
