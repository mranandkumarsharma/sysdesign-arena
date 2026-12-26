// Queueing maths for multi-server stations (M/M/c), plus a "stage": one
// station with a bounded waiting line, stepped forward in time.

import type { Rng } from "./rng";

/** Erlang C: probability an arrival has to wait, for c servers and offered load a = λ/μ (in Erlangs). */
export function erlangC(c: number, a: number): number {
  if (c <= 0) return 1;
  const rho = a / c;
  if (rho >= 1) return 1;
  if (a <= 0) return 0;
  if (c > 400) return halfinWhitt(c, rho);
  // Erlang B by recursion, then convert to C.
  let b = 1;
  for (let k = 1; k <= c; k++) b = (a * b) / (k + a * b);
  return b / (1 - rho * (1 - b));
}

/** Halfin–Whitt approximation of the waiting probability for large c. */
function halfinWhitt(c: number, rho: number): number {
  const beta = (1 - rho) * Math.sqrt(c);
  if (beta > 8) return 0;
  const phi = Math.exp((-beta * beta) / 2) / Math.sqrt(2 * Math.PI);
  const Phi = normalCdf(beta);
  return 1 / (1 + (beta * Phi) / phi);
}

function normalCdf(x: number): number {
  // Abramowitz–Stegun 7.1.26 via erf.
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Below this, refusals are too rare to matter and are left out. */
const NEGLIGIBLE = 1e-9;

/**
 * M/M/c/K: the steady state of c servers with room for only `room` requests to
 * wait. Returns the share of arrivals refused because the room is full, and the
 * chance that an accepted request has to wait. Works above capacity as well.
 */
export function finiteQueue(c: number, a: number, room: number): { blocked: number; pWait: number } {
  if (a <= 0 || c <= 0) return { blocked: c <= 0 ? 1 : 0, pWait: 0 };
  const rho = a / c;
  let b = 1; // Erlang B: the share refused with no waiting room at all
  for (let k = 1; k <= c; k++) b = (a * b) / (k + a * b);
  const q = Math.max(0, room);
  // Everything relative to the probability of the state "all servers busy, nobody waiting";
  // above capacity, relative to "full" instead, so nothing overflows.
  const geometric = (r: number, n: number) => (Math.abs(1 - r) < 1e-9 ? n : (1 - Math.pow(r, n)) / (1 - r)); // 1 + r + … (n terms)
  let idle: number;
  let full: number;
  let busy: number; // all servers busy and there is still room to wait
  if (rho <= 1) {
    idle = 1 / b - 1;
    full = Math.pow(rho, q);
    busy = geometric(rho, q);
  } else {
    idle = (1 / b - 1) * Math.pow(rho, -q);
    full = 1;
    busy = geometric(1 / rho, q) / rho;
  }
  const total = idle + busy + full;
  return { blocked: full / total, pWait: busy / (idle + busy || 1) };
}

/**
 * A station with `servers` parallel slots (threads, connections), a mean
 * holding time per request and a bounded waiting line. Each call to tick()
 * advances it by dt seconds with an arrival rate λ.
 *
 * Below capacity it behaves as an M/M/c queue (waits from Erlang C); when the
 * waiting line is short enough to matter, as M/M/c/K, which also refuses the
 * arrivals that find it full. Above capacity the waiting line grows at
 * λ − capacity until it is full; then the excess is rejected. The waiting line
 * drains when load falls.
 */
export class Stage {
  servers: number;
  meanServiceS: number;
  maxQueue: number;
  /**
   * How many servers requests really compete for, when that is not `servers`: an
   * app server limited by its CPU has many threads, but they queue for its cores.
   */
  contended?: number;
  /** Places to wait besides the queue: threads that hold a request but no core. */
  extraRoom = 0;
  down = false;

  backlog = 0;
  // results of the last tick
  lambda = 0;
  served = 0;
  dropped = 0;
  dropFrac = 0;
  pressure = 0;
  util = 0;
  pWait = 0;
  waitRate = 0;
  /** Longest possible wait: a full queue ahead of you. */
  maxWaitS = Infinity;
  fluidWaitS = 0;

  constructor(servers: number, meanServiceS: number, maxQueue = Infinity) {
    this.servers = servers;
    this.meanServiceS = meanServiceS;
    this.maxQueue = maxQueue;
  }

  capacity(): number {
    if (this.down || this.servers <= 0 || this.meanServiceS <= 0) return 0;
    return this.servers / this.meanServiceS;
  }

  tick(lambda: number, dt: number): void {
    this.lambda = lambda;
    const cap = this.capacity();
    if (cap <= 0) {
      // Everything queued is lost and new arrivals are refused.
      this.dropped = lambda + this.backlog / dt;
      this.dropFrac = lambda > 0 ? 1 : 0;
      this.backlog = 0;
      this.served = 0;
      this.pressure = lambda > 0 ? Infinity : 0;
      this.util = 0;
      this.pWait = 0;
      this.waitRate = 0;
      this.fluidWaitS = 0;
      return;
    }
    const before = this.backlog;
    this.pressure = lambda / cap;
    let after = before + (lambda - cap) * dt;
    let dropped = 0;
    if (after <= 0) {
      after = 0;
      this.served = lambda + before / dt;
    } else {
      this.served = cap;
      if (after > this.maxQueue) {
        dropped = (after - this.maxQueue) / dt;
        after = this.maxQueue;
      }
    }
    this.backlog = after;
    this.dropped = dropped;
    this.dropFrac = lambda > 0 ? Math.min(1, dropped / lambda) : 0;
    this.util = Math.min(1, this.served / cap);
    // Waiting: draining backlog (fluid) plus random queueing when below capacity.
    this.fluidWaitS = (before + after) / 2 / cap;
    this.pWait = 0;
    this.waitRate = 0;
    const room = this.maxQueue + this.extraRoom;
    const below = this.pressure < 1 && after === 0;
    // Just above capacity a short queue is not always full, so chance still matters.
    const nearFull = this.pressure >= 1 && after === this.maxQueue && before === after && (this.pressure - 1) * room < 30;
    if (!below && !nearFull) return; // the fluid backlog dominates
    const mu = 1 / this.meanServiceS;
    const c = Math.max(1, Math.round(this.contended ?? this.servers));
    const a = this.contended === undefined ? lambda / mu : this.pressure * c;
    this.waitRate = this.servers * mu - lambda;
    this.maxWaitS = room / cap;
    if (below && room * -Math.log(this.pressure || 1e-300) > 30) {
      this.pWait = erlangC(c, a); // the queue practically never fills
      return;
    }
    const f = finiteQueue(c, a, room);
    this.pWait = f.pWait;
    if (nearFull) this.fluidWaitS = 0;
    if (f.blocked > NEGLIGIBLE && f.blocked > this.dropFrac) {
      this.dropFrac = f.blocked;
      this.dropped = lambda * f.blocked;
      this.served = lambda - this.dropped + (below ? before / dt : 0);
      this.util = Math.min(1, this.served / cap);
    }
  }

  /** Mean waiting time in seconds. */
  meanWaitS(): number {
    if (this.pWait <= 0) return this.fluidWaitS;
    const reach = this.waitRate * this.maxWaitS;
    let wait = 1 / this.waitRate;
    if (Math.abs(reach) < 1e-6) wait = this.maxWaitS / 2;
    else if (reach < 30) wait -= this.maxWaitS / (Math.exp(reach) - 1);
    return this.fluidWaitS + this.pWait * wait;
  }

  /** A random waiting time in seconds for one request. */
  sampleWaitS(rng: Rng): number {
    if (this.pWait <= 0 || rng.next() >= this.pWait) return this.fluidWaitS;
    const r = this.waitRate;
    const reach = r * this.maxWaitS;
    if (reach > 30) return this.fluidWaitS + rng.exp(1 / r);
    // Exponential, cut off at the wait a full queue gives. Above capacity r is negative: long waits are the likely ones.
    const u = rng.next();
    return this.fluidWaitS + (Math.abs(reach) < 1e-6 ? u * this.maxWaitS : -Math.log(1 - u * (1 - Math.exp(-reach))) / r);
  }
}
