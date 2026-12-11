// Smooth server clock + interpolation timeline for snapshots (DOM-free; unit-tested in snap-clock.test.ts).
//
// Why: snapshots arrive at SNAPSHOT_RATE (10 Hz) with network jitter. Interpolating from each packet's *arrival* time
// (alpha = (now - arrivedAt) / interval) makes every late packet extrapolate and then snap back, and every early one
// jump forward — ships, swimmers and walkers visibly stutter ten times a second. Here the render time comes from the
// snapshots' own serverTime instead:
//   * offset = arrival − serverTime per packet; the minimum over a short window is the least-delayed path, its
//     spread above the minimum is the jitter we must buffer for;
//   * render time = server-now − (one interval + jitter margin), so the snapshot after it has (almost) always arrived;
//   * both clocks are slewed: they run at 1 ± SLEW speed toward their targets and never step (except a hard resync),
//     so motion stays continuous even when the estimate changes.
export const SNAP_CLOCK = {
  /** Offset samples kept (≈ 3 s at 10 Hz). */
  window: 30,
  /** Max clock rate change while converging (fraction of real time): 0.06 = runs 6 % fast/slow. */
  slew: 0.06,
  /** Estimate further off than this (ms) is a resync (tab was hidden, server restart): jump. */
  resyncMs: 400,
  /** Extra render delay above the measured jitter (ms). */
  marginMs: 12,
  /** Cap on the jitter part of the delay (ms). */
  maxJitterMs: 180,
  /** Extrapolate at most this far past the newest snapshot (ms) before holding. */
  maxExtrapolateMs: 120,
  /** Snapshots kept for interpolation. */
  history: 8,
} as const;

/** A value that follows its target at a rate limited to 1 ± slew of real time (monotonic clocks stay monotonic). */
class Slewed {
  value = 0;
  private ready = false;
  private last = 0;
  step(target: number, now: number): number {
    if (!this.ready || Math.abs(target - this.value) > SNAP_CLOCK.resyncMs) { this.value = target; this.ready = true; this.last = now; return this.value; }
    const dt = Math.max(0, now - this.last);
    this.last = now;
    const max = dt * SNAP_CLOCK.slew;
    this.value += Math.max(-max, Math.min(max, target - this.value));
    return this.value;
  }
  reset(): void { this.ready = false; }
}

export interface Timed { serverTime: number }

export class SnapshotClock {
  /** Measured server interval between snapshots (ms). */
  intervalMs: number;
  private samples: number[] = [];
  private lastServerTime = -1;
  private nowOffset = new Slewed();
  private renderOffset = new Slewed();
  private minOffset = 0;
  private jitter = 0;

  constructor(private nominalIntervalMs: number) { this.intervalMs = nominalIntervalMs; }

  reset(): void {
    this.samples.length = 0; this.lastServerTime = -1; this.intervalMs = this.nominalIntervalMs;
    this.nowOffset.reset(); this.renderOffset.reset();
  }

  get synced(): boolean { return this.samples.length > 0; }

  /** Record a snapshot: its serverTime and the local performance.now() it arrived at. */
  observe(serverTime: number, arrivedAt: number): void {
    if (this.lastServerTime >= 0) {
      const d = serverTime - this.lastServerTime;
      if (d > 0 && d < 1000) this.intervalMs = Math.max(30, Math.min(300, this.intervalMs * 0.9 + d * 0.1));
      else if (d < 0 || d >= 1000) this.samples.length = 0; // server clock jumped: start over
    }
    this.lastServerTime = serverTime;
    this.samples.push(arrivedAt - serverTime);
    if (this.samples.length > SNAP_CLOCK.window) this.samples.shift();
    let min = Infinity;
    for (const s of this.samples) if (s < min) min = s;
    // 90th percentile of delay above the fastest packet: occasional spikes don't inflate the buffer for long.
    const above = this.samples.map(s => s - min).sort((a, b) => a - b);
    this.minOffset = min;
    this.jitter = Math.min(SNAP_CLOCK.maxJitterMs, above[Math.floor((above.length - 1) * 0.9)] ?? 0);
  }

  /** Smoothed server time "as received" now (ms): the newest snapshot's serverTime advanced continuously. */
  serverNow(now: number): number {
    return now - this.nowOffset.step(this.minOffset, now);
  }

  /** Render delay behind serverNow (ms). */
  get delayMs(): number { return this.intervalMs + this.jitter + SNAP_CLOCK.marginMs; }

  /** Server time to draw interpolated entities at (ms); smooth and monotonic between resyncs. */
  renderTime(now: number): number {
    return now - this.renderOffset.step(this.minOffset + this.delayMs, now);
  }
}

/**
 * The two snapshots that bracket `renderT` (history sorted oldest → newest) and the blend factor between them.
 * Past the newest, the last pair extrapolates up to SNAP_CLOCK.maxExtrapolateMs, then holds.
 */
export function bracket<T extends Timed>(history: readonly T[], renderT: number): { prev: T | null; cur: T; alpha: number; spanMs: number } | null {
  const n = history.length;
  if (n === 0) return null;
  if (n === 1) return { prev: null, cur: history[0], alpha: 1, spanMs: 0 };
  let i = 1;
  while (i < n - 1 && history[i].serverTime < renderT) i++;
  const prev = history[i - 1], cur = history[i];
  const span = cur.serverTime - prev.serverTime;
  if (span <= 0) return { prev: null, cur, alpha: 1, spanMs: 0 };
  const maxA = 1 + SNAP_CLOCK.maxExtrapolateMs / span;
  const alpha = Math.max(0, Math.min(maxA, (renderT - prev.serverTime) / span));
  return { prev, cur, alpha, spanMs: span };
}
