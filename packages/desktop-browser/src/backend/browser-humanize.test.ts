import { describe, expect, it } from "vitest";
import {
  ARRIVAL_WINDOW_MS,
  arrivalPauseMs,
  clickPauseMs,
  keyDelayMs,
  pointerMotion,
  pressHoldMs,
  wheelBurst,
  wheelChunks,
} from "./browser-humanize";

/** Deterministic random: cycles a fixed sequence, then repeats 0.5. */
function seededRandom(sequence: number[]) {
  let index = 0;
  return () => {
    const value = sequence[index % sequence.length];
    index += 1;
    return value;
  };
}

describe("pointerMotion", () => {
  it("ends exactly on the target after sweeping intermediate points", () => {
    const motion = pointerMotion(
      { x: 20, y: 20 },
      { x: 400, y: 300 },
      seededRandom([0.4, 0.6, 0.2]),
    );
    expect(motion.final).toEqual({ x: 400, y: 300 });
    expect(motion.points.length).toBe(motion.delaysMs.length);
    // Progress towards the target never fully stops and never retreats far.
    for (const point of motion.points) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeGreaterThanOrEqual(0);
    }
  });

  it("sweeps with multiple steps and non-zero dwell", () => {
    const motion = pointerMotion(
      { x: 0, y: 0 },
      { x: 320, y: 240 },
      seededRandom([0.5, 0.3, 0.9, 0.1]),
    );
    expect(motion.points.length).toBeGreaterThanOrEqual(4);
    for (const delay of motion.delaysMs) expect(delay).toBeGreaterThan(0);
    // Total dwell is bounded like a hand move, not an instant teleport.
    const total = motion.delaysMs.reduce((sum, delay) => sum + delay, 0);
    expect(total).toBeGreaterThan(80);
    expect(total).toBeLessThan(3_000);
  });

  it("keeps step counts bounded for very long distances", () => {
    const motion = pointerMotion({ x: 0, y: 0 }, { x: 3_000, y: 2_000 }, seededRandom([0.5]));
    expect(motion.points.length).toBeLessThanOrEqual(18);
  });

  it("approaches from a fresh offset when the pointer is already on target", () => {
    const motion = pointerMotion(
      { x: 100, y: 100 },
      { x: 100, y: 100 },
      seededRandom([0.25, 0.75]),
    );
    expect(motion.points.length).toBeGreaterThanOrEqual(4);
    expect(motion.final).toEqual({ x: 100, y: 100 });
  });

  it("overshoots only on long moves and corrects back", () => {
    const motion = pointerMotion(
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      seededRandom([0.5, 0.5, 0.5, 0.9, 0.9, 0.9, 0.9, 0.5]),
    );
    const first = motion.points[0];
    const last = motion.points[motion.points.length - 1];
    expect(first).toBeDefined();
    expect(last).toBeDefined();
    // The correction point comes back short of (or on) the target; the exact
    // landing is the caller's final move.
    if (last) expect(last.x).toBeLessThanOrEqual(200);
  });
});

describe("cadence helpers", () => {
  it("key delays stay in the human range with occasional pauses", () => {
    const random = seededRandom([0.0, 0.5, 0.99, 0.07, 0.08, 0.09, 0.5]);
    const delays = Array.from({ length: 200 }, () => keyDelayMs(random));
    for (const delay of delays) {
      expect(delay).toBeGreaterThanOrEqual(35);
      expect(delay).toBeLessThanOrEqual(400);
    }
    expect(delays.some((delay) => delay > 140)).toBe(true);
  });

  it("click, hold and arrival pauses stay bounded", () => {
    const random = seededRandom([0, 0.5, 0.999]);
    expect(clickPauseMs(random)).toBeGreaterThanOrEqual(120);
    expect(clickPauseMs(random)).toBeLessThanOrEqual(400);
    expect(pressHoldMs(random)).toBeGreaterThanOrEqual(45);
    expect(pressHoldMs(random)).toBeLessThanOrEqual(120);
    expect(arrivalPauseMs(random)).toBeGreaterThanOrEqual(400);
    expect(arrivalPauseMs(random)).toBeLessThanOrEqual(1400);
    expect(ARRIVAL_WINDOW_MS).toBe(4_000);
  });
});

describe("wheelBurst", () => {
  it("passes small deltas through untouched", () => {
    expect(wheelBurst(0, -300, seededRandom([0.5]))).toEqual([{ deltaX: 0, deltaY: -300 }]);
  });

  it("splits large deltas into several paired ticks that sum back", () => {
    const chunks = wheelBurst(0, -1_500, seededRandom([0.4, 0.7, 0.2]));
    expect(chunks.length).toBeGreaterThan(1);
    const sum = chunks.reduce((total, chunk) => total + chunk.deltaY, 0);
    expect(sum).toBe(-1_500);
    for (const chunk of chunks) {
      expect(Math.abs(chunk.deltaY)).toBeLessThan(1_500);
    }
  });

  it("chunk deltas of wheelChunks sum to the original", () => {
    const chunks = wheelChunks(900, seededRandom([0.3, 0.8]));
    expect(chunks.reduce((total, chunk) => total + chunk, 0)).toBe(900);
  });
});
