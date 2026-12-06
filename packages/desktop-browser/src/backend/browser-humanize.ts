/**
 * Human-ish pacing and pointer geometry for CDP input dispatch.
 *
 * Anti-bot platforms (TikTok, DataDome, …) score input streams: perfectly
 * linear multi-step pointer paths, instant per-key bursts and zero dwell
 * around clicks all read as automation. These helpers turn one geometric
 * move into a bezier sweep with per-step dwell, and expose jittered delays
 * for typing, clicks and wheel bursts.
 *
 * Everything takes an injectable `random` (repo style, see core's
 * retry-policy jitter) so vitest coverage is deterministic.
 */

export type Random = () => number;

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function randomBetween(random: Random, min: number, max: number): number {
  return min + random() * (max - min);
}

export interface PointerMotion {
  /** Intermediate sweep points, target excluded. */
  readonly points: PointerMotionPoint[];
  /** Dwell before each sweep point, same length as `points`. */
  readonly delaysMs: number[];
  /** The exact destination, sent last without jitter. */
  readonly final: PointerMotionPoint;
}

export interface PointerMotionPoint {
  readonly x: number;
  readonly y: number;
}

const MIN_SWEEP_STEPS = 5;
const MAX_SWEEP_STEPS = 16;
const MAX_SWEEP_DISTANCE = 1600;
const SWEEP_BASE_MS = 150;
const SWEEP_PER_PX_MS = 1.5;
const SWEEP_MIN_MS = 220;
const SWEEP_MAX_MS = 720;
const OVERSHOOT_MIN_DISTANCE = 60;
const OVERSHOOT_CHANCE = 0.35;

/**
 * Build a bezier sweep from `from` (or a fresh approach offset when the
 * pointer is already on target) towards `to`. Points are ordered from the
 * start of the sweep to (almost) the target; the caller sends `final`
 * last so the pointer ends exactly on the destination.
 */
export function pointerMotion(
  from: PointerMotionPoint | undefined,
  to: PointerMotionPoint,
  random: Random,
): PointerMotion {
  const start = from ? { x: from.x, y: from.y } : approachOffset(to, random);
  const dx = to.x - start.x;
  const dy = to.y - start.y;
  const distance = Math.min(Math.hypot(dx, dy), MAX_SWEEP_DISTANCE);
  const steps = Math.max(
    MIN_SWEEP_STEPS,
    Math.min(MAX_SWEEP_STEPS, Math.round(distance / 40) + 3 + Math.floor(random() * 3)),
  );
  const totalMs = Math.max(
    SWEEP_MIN_MS,
    Math.min(SWEEP_MAX_MS, SWEEP_BASE_MS + distance * SWEEP_PER_PX_MS),
  );
  // Control points pull the curve sideways; the sideways component flips
  // between them so the path bows one way then the other. Capped so far
  // targets don't produce wild swings.
  const bend1 = randomBetween(random, -0.14, 0.14);
  const bend2 = randomBetween(random, -0.1, 0.1);
  const overshoot =
    distance > OVERSHOOT_MIN_DISTANCE && random() < OVERSHOOT_CHANCE
      ? randomBetween(random, 3, 9)
      : 0;
  const points: PointerMotionPoint[] = [];
  const delaysMs: number[] = [];
  const sweepCount = overshoot > 0 ? steps : steps - 1;
  for (let step = 1; step <= sweepCount; step += 1) {
    const raw = step / steps;
    const eased = raw * raw * (3 - 2 * raw);
    const bend = Math.max(-60, Math.min(60, bendAt(raw, bend1, bend2) * distance));
    const point = {
      x: start.x + dx * eased + perpendicularX(dx, dy, bend),
      y: start.y + dy * eased + perpendicularY(dx, dy, bend),
    };
    if (overshoot > 0 && step === sweepCount) {
      // Push the last sweep point past the target along the travel line.
      const actual = Math.hypot(dx, dy);
      const unit = actual > 0 ? 1 / actual : 0;
      point.x += dx * unit * overshoot;
      point.y += dy * unit * overshoot;
    }
    points.push({ x: Math.max(0, round2(point.x)), y: Math.max(0, round2(point.y)) });
    // Dwell per step varies ±30% around the eased share; midpoints linger
    // less than the ends, like a hand accelerating through the middle.
    const easeWeight = 0.6 + Math.abs(0.5 - raw);
    delaysMs.push(
      Math.max(8, Math.round((totalMs / steps) * easeWeight * randomBetween(random, 0.7, 1.3))),
    );
  }
  if (overshoot > 0) {
    // Correction sweep back onto the target after overshooting it.
    points.push({
      x: Math.max(
        0,
        round2(to.x - Math.min(2, randomBetween(random, 0.5, 2) * Math.sign(dx || 1))),
      ),
      y: Math.max(
        0,
        round2(to.y - Math.min(2, randomBetween(random, 0.5, 2) * Math.sign(dy || 1))),
      ),
    });
    delaysMs.push(Math.round(randomBetween(random, 60, 140)));
  } else if (points.length > 0) {
    // Final approach jitter: land within ~1.5px, then the caller sends the
    // exact destination as its own move.
    const last = points[points.length - 1];
    if (last) {
      points[points.length - 1] = {
        x: Math.max(0, round2(last.x + randomBetween(random, -1.5, 1.5))),
        y: Math.max(0, round2(last.y + randomBetween(random, -1.5, 1.5))),
      };
    }
  }
  return { points, delaysMs, final: { x: to.x, y: to.y } };
}

function approachOffset(to: PointerMotionPoint, random: Random): PointerMotionPoint {
  const angle = random() * 2 * Math.PI;
  const length = randomBetween(random, 24, 48);
  return { x: to.x + Math.cos(angle) * length, y: to.y + Math.sin(angle) * length };
}

function bendAt(raw: number, bend1: number, bend2: number): number {
  return raw < 0.5 ? bend1 : bend2;
}

function perpendicularX(dx: number, dy: number, offset: number): number {
  const length = Math.hypot(dx, dy);
  if (length < 1) return 0;
  return (-dy / length) * offset;
}

function perpendicularY(dx: number, dy: number, offset: number): number {
  const length = Math.hypot(dx, dy);
  if (length < 1) return 0;
  return (dx / length) * offset;
}

/** Keystroke cadence: 35–110ms per key with occasional think pauses. */
export function keyDelayMs(random: Random): number {
  if (random() < 0.08) return Math.round(randomBetween(random, 150, 400));
  return Math.round(randomBetween(random, 35, 110));
}

/** Reaction pause before a click lands. */
export function clickPauseMs(random: Random): number {
  return Math.round(randomBetween(random, 120, 400));
}

/** Button hold duration between press and release. */
export function pressHoldMs(random: Random): number {
  return Math.round(randomBetween(random, 45, 120));
}

/** Pause after arriving on a fresh document before the first interaction. */
export function arrivalPauseMs(random: Random): number {
  return Math.round(randomBetween(random, 400, 1400));
}

/** Documents younger than this get an arrival pause before the first interaction. */
export const ARRIVAL_WINDOW_MS = 4_000;

/**
 * Split a wheel delta into a human burst. Trackpads never send one huge
 * wheel tick; deltas beyond `WHEEL_CHUNK_DELTA` arrive as 2–4 chunks.
 */
const WHEEL_CHUNK_DELTA = 400;

export function wheelChunks(delta: number, random: Random): number[] {
  const magnitude = Math.abs(delta);
  if (magnitude <= WHEEL_CHUNK_DELTA) return [delta];
  const sign = Math.sign(delta) || 1;
  const chunks = 2 + Math.floor(random() * 3);
  const weights = Array.from({ length: chunks }, () => randomBetween(random, 0.6, 1.4));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  let consumed = 0;
  const parts = weights.map((weight, index) => {
    if (index === chunks - 1) return sign * (magnitude - consumed);
    const part = Math.round((magnitude * weight) / totalWeight);
    consumed += part;
    return sign * part;
  });
  return parts;
}

export function wheelChunkGapMs(random: Random): number {
  return Math.round(randomBetween(random, 40, 100));
}

export interface WheelChunk {
  readonly deltaX: number;
  readonly deltaY: number;
}

/**
 * A wheel burst: paired (deltaX, deltaY) chunks split along the dominant
 * axis so one huge scroll arrives as several trackpad-sized ticks.
 */
export function wheelBurst(deltaX: number, deltaY: number, random: Random): WheelChunk[] {
  const dominantX = Math.abs(deltaX) >= Math.abs(deltaY);
  const dominant = dominantX ? deltaX : deltaY;
  const other = dominantX ? deltaY : deltaX;
  const parts = wheelChunks(dominant, random);
  const dominantSum = parts.reduce((sum, part) => sum + part, 0);
  let assigned = 0;
  return parts.map((part, index) => {
    const otherShare =
      other === 0 || dominantSum === 0
        ? 0
        : index === parts.length - 1
          ? other - assigned
          : (other * part) / dominantSum;
    const rounded = Math.round(otherShare);
    assigned += rounded;
    return dominantX ? { deltaX: part, deltaY: rounded } : { deltaX: rounded, deltaY: part };
  });
}
