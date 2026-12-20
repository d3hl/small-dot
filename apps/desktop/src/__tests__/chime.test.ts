import { describe, expect, it, vi } from "vitest";
import { createWebAudioChimePlayer } from "../audio/chime";

function createFakeAudioContext() {
  const scheduledOscillators: Array<{
    type: OscillatorType;
    frequencies: number[];
    startedAt: number | null;
    stoppedAt: number | null;
  }> = [];

  const ctx = {
    currentTime: 10,
    state: "running" as AudioContextState,
    destination: {},
    resume: vi.fn(async () => {}),
    createOscillator: vi.fn(() => {
      const record = {
        type: "sine" as OscillatorType,
        frequencies: [] as number[],
        startedAt: null as number | null,
        stoppedAt: null as number | null,
      };
      scheduledOscillators.push(record);
      return {
        get type() {
          return record.type;
        },
        set type(value: OscillatorType) {
          record.type = value;
        },
        frequency: {
          setValueAtTime: vi.fn((freq: number) => {
            record.frequencies.push(freq);
          }),
        },
        connect: vi.fn(),
        start: vi.fn((when = 0) => {
          record.startedAt = when;
        }),
        stop: vi.fn((when = 0) => {
          record.stoppedAt = when;
        }),
      };
    }),
    createGain: vi.fn(() => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    })),
  };

  return { ctx: ctx as unknown as AudioContext, scheduledOscillators };
}

describe("createWebAudioChimePlayer", () => {
  it("plays distinct soft tones for input_needed versus task_done and bot_message", () => {
    const fake = createFakeAudioContext();
    const player = createWebAudioChimePlayer(() => fake.ctx);

    player.play("input_needed");
    const inputCount = fake.scheduledOscillators.length;
    const inputFreqs = fake.scheduledOscillators.flatMap(
      (osc) => osc.frequencies
    );

    player.play("task_done");
    const doneOscs = fake.scheduledOscillators.slice(inputCount);
    const doneFreqs = doneOscs.flatMap((osc) => osc.frequencies);

    player.play("bot_message");
    const botOscs = fake.scheduledOscillators.slice(
      inputCount + doneOscs.length
    );
    const botFreqs = botOscs.flatMap((osc) => osc.frequencies);

    expect(inputCount).toBeGreaterThanOrEqual(2);
    expect(doneOscs.length).toBe(1);
    expect(botOscs.length).toBe(1);
    expect(inputFreqs).not.toEqual(doneFreqs);
    expect(doneFreqs).toEqual(botFreqs);
  });

  it("no-ops gracefully when AudioContext is unavailable", () => {
    const player = createWebAudioChimePlayer(() => null);
    expect(() => player.play("input_needed")).not.toThrow();
  });
});
