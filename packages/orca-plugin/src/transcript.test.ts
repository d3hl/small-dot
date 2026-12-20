import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanLines,
  extractDoneSummary,
  extractPromptAndChoices,
  stripAnsi,
} from "./transcript.ts";

describe("transcript parsing", () => {
  it("strips ANSI CSI and OSC escape sequences", () => {
    const raw =
      "\u001b[1;32mSuccess:\u001b[0m \u001b]0;title\u0007All checks passed";
    assert.equal(stripAnsi(raw), "Success: All checks passed");
  });

  it("cleans and splits multiline transcript entries", () => {
    const lines = cleanLines([
      "  \u001b[33mLine 1\u001b[0m\r\n\n  Line 2  ",
      "   ",
    ]);
    assert.deepEqual(lines, ["Line 1", "Line 2"]);
  });

  it("extracts done summary from the last 3 non-empty lines or falls back when empty", () => {
    assert.equal(extractDoneSummary([], "Task finished"), "Task finished");
    assert.equal(
      extractDoneSummary(["Step 1", "Step 2", "Step 3", "Step 4"], "Fallback"),
      "Step 2\nStep 3\nStep 4"
    );
  });

  it("extracts numbered quick choices capped at 4 options", () => {
    const extracted = extractPromptAndChoices(
      [
        "How should we deploy?",
        "1. Staging first",
        "2. Production directly",
        "3. Dry run",
        "4. Cancel",
        "5. Ignored fifth option",
      ],
      "Waiting for input"
    );

    assert.equal(extracted.message, "How should we deploy?");
    assert.deepEqual(extracted.choices, [
      { id: "1", label: "Staging first", value: "1" },
      { id: "2", label: "Production directly", value: "2" },
      { id: "3", label: "Dry run", value: "3" },
      { id: "4", label: "Cancel", value: "4" },
    ]);
  });

  it("extracts Yes/No quick choices for confirmation prompts", () => {
    const extracted = extractPromptAndChoices(
      ["Delete unused snapshots? [y/N]"],
      "Waiting for input"
    );

    assert.equal(extracted.message, "Delete unused snapshots? [y/N]");
    assert.deepEqual(extracted.choices, [
      { id: "yes", label: "Yes", value: "y" },
      { id: "no", label: "No", value: "n" },
    ]);
  });

  it("returns plain message without choices when no options are detected", () => {
    const extracted = extractPromptAndChoices(
      ["Please paste your API key:"],
      "Fallback"
    );
    assert.equal(extracted.message, "Please paste your API key:");
    assert.equal(extracted.choices, undefined);
  });
});
