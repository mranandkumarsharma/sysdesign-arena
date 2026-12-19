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

/**
 * A station with `servers` parallel slots (threads, connections), a mean
 * holding time per request and a bounded waiting line. Each call to tick()
 * advances it by dt seconds with an arrival rate λ.
 *
 * Below capacity it behaves as an M/M/c queue (waits from Erlang C). Above
 * capacity the waiting line grows at λ − capacity until it is full; then the
 * excess is rejected. The waiting line drains when load falls.
 */
export class Stage {
  servers: number;
  meanServiceS: number;
  maxQueue: number;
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
    if (this.pressure < 1 && after === 0) {
      const mu = 1 / this.meanServiceS;
      this.pWait = erlangC(Math.max(1, Math.round(this.servers)), lambda / mu);
      this.waitRate = Math.max(1e-9, this.servers * mu - lambda);
    } else {
      this.pWait = 0; // overloaded: the fluid backlog dominates
      this.waitRate = 0;
    }
  }

  /** Mean waiting time in seconds. */
  meanWaitS(): number {
    return this.fluidWaitS + (this.pWait > 0 ? this.pWait / this.waitRate : 0);
  }

  /** A random waiting time in seconds for one request. */
  sampleWaitS(rng: Rng): number {
    let w = this.fluidWaitS;
    if (this.pWait > 0 && rng.next() < this.pWait) w += rng.exp(1 / this.waitRate);
    return w;
  }
}
