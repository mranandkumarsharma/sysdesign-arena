// The simulator. Time advances in small steps (0.2 s). In each step:
//
//  1. Forward pass, in topological order: traffic flows from Users through the
//     design. Each component turns its incoming rate into load on its stages
//     (thread pools, connection pools, cache nodes), works out how much it
//     must refuse, and passes the rest on.
//  2. Backward pass, in reverse order: each component draws sample requests,
//     built from its own queueing delay and work plus samples drawn from the
//     components it calls. A sample carries a latency, the probability it
//     succeeded and how long it takes to fail. Users' samples are what people
//     experience.
//  3. Users time out and retry failed requests later; queues hold jobs for
//     workers; autoscalers react; failures and recoveries happen on schedule.
//
// Waiting times come from M/M/c queueing theory below capacity and from a
// growing backlog above it, so overload behaves like a real system: queues
// fill, then requests are refused. The same design and seed always give the
// same result.

import { CacheContents, topKeyShare, zipfBuckets } from "./cacheModel";
import { COMPONENTS, PRICES, SECONDS_PER_MONTH, defaultParams } from "./components";
import { nodeLabel, topoOrder, validate } from "./design";
import { Stage } from "./queueing";
import { ReplicaLag, staleShare } from "./replication";
import { Rng } from "./rng";
import type {
  Design,
  DesignEdge,
  EdgeKind,
  ErrorType,
  NodeSecond,
  NodeSummary,
  NodeType,
  ParamValue,
  Scenario,
  SecondStats,
  SimEvent,
  SimResult,
  Summary,
} from "./types";

export const CONSTANTS = {
  dt: 0.2,
  samples: 64,
  clientSamples: 256,
  coresPerInstance: 4,
  originRttMs: 40,
  edgeRttMs: 10,
  edgeToOriginMs: 30,
  lbCapacity: 200_000,
  cacheOpsPerNode: 100_000,
  cacheOpMs: 0.5,
  failMs: 1,
  scaleDownAfterS: 30,
  circuitOpenS: 5,
  noLbHealthCheckS: 10,
  replicationMs: 5, // for a write to reach a replica
  replayCost: 0.1, // time to replay a write, as a share of the time to make it
};

export type FixedParams = Partial<Record<NodeType, Record<string, ParamValue>>>;

export interface SimOptions {
  /** Settings the problem decides, applied over every node of that type. */
  fixed?: FixedParams;
  dt?: number;
}

export class SimError extends Error {
  constructor(public problems: string[]) {
    super(problems.join(" "));
  }
}

const ERROR_TYPES: ErrorType[] = ["overloaded", "down", "timeout", "dependency", "rateLimited"];
const CLS = [0, 1, 2] as const; // cacheable reads, other reads, writes

class Flow {
  c = [0, 0, 0];
  hr = 0; // Σ hot-key share × reads
  hw = 0; // Σ hot-key share × writes
  rc = 0; // reads as they were before any cache answered some of them
  op = 0; // requests whose failure does not matter (an optional call further up)
  reset(): void {
    this.c[0] = this.c[1] = this.c[2] = 0;
    this.hr = this.hw = this.rc = this.op = 0;
  }
  add(f: Flow): void {
    for (const c of CLS) this.c[c] += f.c[c];
    this.hr += f.hr;
    this.hw += f.hw;
    this.rc += f.rc;
    this.op += f.op;
  }
  reads(): number {
    return this.c[0] + this.c[1];
  }
  total(): number {
    return this.c[0] + this.c[1] + this.c[2];
  }
}

interface EdgeState {
  e: DesignEdge;
  from: number;
  to: number;
  kind: EdgeKind;
  async: boolean;
  optional: boolean;
  sync: Flow;
  job: Flow;
  open: boolean;
  openUntil: number;
  failEwma: number;
  failSum: number;
  failN: number;
  rateAcc: number;
}

interface Cohort {
  t: number;
  n: number;
}

/** Age of the oldest waiting job (retried jobs keep the time they first arrived). */
function oldestAge(cohorts: Cohort[], head: number, now: number): number {
  let t = Infinity;
  for (let i = head; i < cohorts.length; i++) if (cohorts[i].n > 1e-9 && cohorts[i].t < t) t = cohorts[i].t;
  return isFinite(t) ? now - t : 0;
}

interface DbState {
  shareR: number;
  shareW: number;
  repHotN: number;
  repHot: Stage;
  repRest: Stage;
  primHot: Stage;
  primRest: Stage;
  useRepHot: boolean;
  useRepRest: boolean;
  primaryDown: boolean;
  failoverAt: number;
  repairAt: number;
  /** How far the replicas of the hot shard, and of each other shard, are behind. */
  lagHot: ReplicaLag;
  lagRest: ReplicaLag;
  lagS: number; // now, 0 when no replica serves reads
  lagging: boolean; // noted in the timeline
  secLag: number;
  maxLag: number;
  stale: number; // reads that returned an old value
  reads: number;
}

interface NS {
  i: number;
  id: string;
  type: NodeType;
  label: string;
  p: Record<string, ParamValue>;
  out: EdgeState[];
  inE: EdgeState[];
  inSync: Flow;
  inJob: Flow;
  lat: Float64Array[];
  w: Float64Array[];
  /** How long a request that fails takes to fail. */
  fl: Float64Array[];
  /** Edges a request of each class may take (split mode) or calls it makes (fan-out). */
  route: EdgeState[][];
  d: number[]; // drop fraction per class this step
  down: boolean;
  downSince: number;
  syncDrops: Record<ErrorType, number>; // sync requests refused per second, by reason
  dropsPerS: number;
  pressure: number;
  hit: number;
  // services and workers
  stage?: Stage;
  inst: number;
  pending: { at: number; n: number }[];
  lowSince: number;
  killFrac: number;
  killUntil: number;
  holdS: number;
  holdVar: number;
  /** Requests per second that did not come from a queue, last step. */
  direct: number;
  mix: number[];
  scaleAcc: number;
  scaleN: number;
  // cache
  cHot?: Stage;
  cRest?: Stage;
  cShare: number;
  contents?: CacheContents;
  // database
  db?: DbState;
  slow: number;
  // rate limiter
  tokens: number;
  // queue
  cohorts: Cohort[];
  head: number;
  depth: number;
  reenq: number;
  reenqT: number;
  servedT: number;
  served: number;
  jobDelay: number;
  qMix: number[];
  published: number;
  rejected: number;
  // per-second and whole-run accumulators
  secPressure: number;
  secHit: number;
  secDrops: number;
  sumPressure: number;
  maxPressure: number;
  sumInst: number;
  sumHit: number;
  drops: number;
  maxBacklog: number;
  sumRate: number; // requests per second through the node, summed per step (for usage costs)
  sumLat: number; // flow-weighted mean sample latency, summed over measured steps
  sumLatW: number;
  measured: number;
}

const num = (n: NS, k: string): number => Number(n.p[k] ?? 0);
const bool = (n: NS, k: string): boolean => Boolean(n.p[k]);
const servesFromReplicas = (n: NS) => num(n, "replicas") >= 1 && bool(n, "readFromReplicas");

function eligible(kind: EdgeKind, c: number): boolean {
  return kind === "all" || (kind === "reads" ? c < 2 : c === 2);
}

/** Linear-interpolated weighted percentile of (value, weight) pairs. */
function weightedPercentile(vals: number[], weights: number[], q: number): number {
  const n = vals.length;
  if (!n) return 0;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => vals[a] - vals[b]);
  let total = 0;
  for (const i of idx) total += weights[i];
  if (total <= 0) return 0;
  let acc = 0;
  for (const i of idx) {
    acc += weights[i];
    if (acc >= q * total) return vals[i];
  }
  return vals[idx[n - 1]];
}

/** Log-scale latency histogram, 0.1 ms to about 150 s. */
class Histogram {
  static readonly base = 1.024;
  bins = new Float64Array(600);
  total = 0;
  add(ms: number, w: number): void {
    if (w <= 0) return;
    const b = Math.min(599, Math.max(0, Math.floor(Math.log(Math.max(ms, 0.1) / 0.1) / Math.log(Histogram.base))));
    this.bins[b] += w;
    this.total += w;
  }
  percentile(q: number): number {
    if (this.total <= 0) return 0;
    let acc = 0;
    for (let b = 0; b < 600; b++) {
      acc += this.bins[b];
      if (acc >= q * this.total) return 0.1 * Math.pow(Histogram.base, b + 0.5);
    }
    return 0.1 * Math.pow(Histogram.base, 600);
  }
}

export function mergeParams(design: Design, fixed: FixedParams = {}): Design {
  return {
    ...design,
    nodes: design.nodes.map((n) => ({ ...n, params: { ...defaultParams(n.type), ...n.params, ...(fixed[n.type] ?? {}) } })),
  };
}

export function simulate(input: Design, scenario: Scenario, opts: SimOptions = {}): SimResult {
  const errors = validate(input).filter((i) => i.level === "error");
  if (errors.length) throw new SimError(errors.map((e) => e.message));
  const design = mergeParams(input, opts.fixed);
  const dt = opts.dt ?? CONSTANTS.dt;
  const K = CONSTANTS.samples;
  const KC = CONSTANTS.clientSamples;
  const rng = new Rng(scenario.seed);
  const tr = scenario.traffic;
  const order = topoOrder(design)!;
  const byId = new Map(design.nodes.map((n) => [n.id, n]));
  const index = new Map(order.map((id, i) => [id, i]));
  const ticksPerSecond = Math.round(1 / dt);
  const totalTicks = Math.round(scenario.durationS / dt);
  const warmTick = Math.round(scenario.warmupS / dt);
  const log: SimEvent[] = [];
  const say = (t: number, text: string) => log.push({ t: Math.round(t * 10) / 10, text });

  // ---- build state ----
  const N: NS[] = order.map((id, i) => {
    const node = byId.get(id)!;
    const s: NS = {
      i,
      id,
      type: node.type,
      label: nodeLabel(node),
      p: node.params,
      out: [],
      inE: [],
      inSync: new Flow(),
      inJob: new Flow(),
      lat: CLS.map(() => new Float64Array(K)),
      w: CLS.map(() => new Float64Array(K).fill(1)),
      fl: CLS.map(() => new Float64Array(K).fill(CONSTANTS.failMs / 1000)),
      route: [[], [], []],
      d: [0, 0, 0],
      down: false,
      downSince: 0,
      syncDrops: { overloaded: 0, down: 0, timeout: 0, dependency: 0, rateLimited: 0 },
      dropsPerS: 0,
      pressure: 0,
      hit: 0,
      inst: 0,
      pending: [],
      lowSince: -1,
      killFrac: 0,
      killUntil: -1,
      holdS: 0,
      holdVar: 0,
      direct: 0,
      mix: [1 / 3, 1 / 3, 1 / 3],
      scaleAcc: 0,
      scaleN: 0,
      cShare: 1,
      slow: 1,
      tokens: 0,
      cohorts: [],
      head: 0,
      depth: 0,
      reenq: 0,
      reenqT: 0,
      servedT: 0,
      served: 0,
      jobDelay: 0,
      qMix: [0, 0, 1],
      published: 0,
      rejected: 0,
      secPressure: 0,
      secHit: 0,
      secDrops: 0,
      sumPressure: 0,
      maxPressure: 0,
      sumInst: 0,
      sumHit: 0,
      drops: 0,
      maxBacklog: 0,
      sumRate: 0,
      sumLat: 0,
      sumLatW: 0,
      measured: 0,
    };
    return s;
  });
  const edges: EdgeState[] = design.edges.map((e) => {
    const es: EdgeState = {
      e,
      from: index.get(e.from)!,
      to: index.get(e.to)!,
      kind: e.kind ?? "all",
      async: Boolean(e.async),
      optional: Boolean(e.optional),
      sync: new Flow(),
      job: new Flow(),
      open: false,
      openUntil: 0,
      failEwma: 0,
      failSum: 0,
      failN: 0,
      rateAcc: 0,
    };
    N[es.from].out.push(es);
    N[es.to].inE.push(es);
    return es;
  });
  const client = N.find((n) => n.type === "client")!;

  for (const n of N) {
    switch (n.type) {
      case "service":
      case "worker": {
        const inst = num(n, "instances");
        n.inst = bool(n, "autoscale") ? Math.min(num(n, "maxInstances"), Math.max(num(n, "minInstances"), inst)) : inst;
        n.stage = new Stage(1, 0.01, 0);
        n.holdS = num(n, "cpuMs") / 1000;
        break;
      }
      case "loadBalancer":
        n.stage = new Stage(CONSTANTS.lbCapacity * 0.0005, 0.0005, CONSTANTS.lbCapacity * 0.05);
        break;
      case "cache": {
        const unit = CONSTANTS.cacheOpsPerNode * (CONSTANTS.cacheOpMs / 1000);
        const nodes = Math.max(1, Math.round(num(n, "nodes")));
        n.cHot = new Stage(unit, CONSTANTS.cacheOpMs / 1000, 2000);
        n.cRest = new Stage(unit * Math.max(0, nodes - 1), CONSTANTS.cacheOpMs / 1000, 2000 * Math.max(1, nodes - 1));
        n.contents = new CacheContents(tr.keys, tr.zipf, dt);
        break;
      }
      case "database": {
        const pool = num(n, "poolSize");
        const shards = Math.max(1, Math.round(num(n, "shards")));
        const reps = Math.max(0, Math.round(num(n, "replicas")));
        const q = num(n, "maxQueue");
        n.db = {
          shareR: 1,
          shareW: 1,
          repHotN: reps,
          primHot: new Stage(pool, 0.005, q),
          primRest: new Stage(pool * (shards - 1), 0.005, q * Math.max(1, shards - 1)),
          repHot: new Stage(pool * reps, 0.005, q * Math.max(1, reps)),
          repRest: new Stage(pool * reps * (shards - 1), 0.005, q * Math.max(1, reps * (shards - 1))),
          useRepHot: false,
          useRepRest: false,
          primaryDown: false,
          failoverAt: Infinity,
          repairAt: Infinity,
          lagHot: new ReplicaLag(num(n, "replayWorkers"), CONSTANTS.replicationMs / 1000, dt),
          lagRest: new ReplicaLag(num(n, "replayWorkers"), CONSTANTS.replicationMs / 1000, dt),
          lagS: 0,
          lagging: false,
          secLag: 0,
          maxLag: 0,
          stale: 0,
          reads: 0,
        };
        break;
      }
      case "rateLimiter":
        n.tokens = num(n, "limitRps") * Math.max(dt, num(n, "burstS"));
        break;
    }
  }

  const readHot = topKeyShare(tr.keys, tr.zipf);
  const writeHot = tr.writeZipf ? topKeyShare(tr.keys, tr.writeZipf) : 0;
  const originRttS = (tr.originRttMs ?? CONSTANTS.originRttMs) / 1000;
  // A CDN's own connection back to the origin is shorter than the users' (it sits on a fast backbone).
  const edgeToOriginS = Math.max(CONSTANTS.edgeToOriginMs / 1000, originRttS * 0.75 - CONSTANTS.edgeRttMs / 1000);
  const clientMix = [tr.readRatio * tr.cacheableRatio, tr.readRatio * (1 - tr.cacheableRatio), 1 - tr.readRatio];
  const timeoutS = num(client, "timeoutMs") / 1000;
  const retries = Math.max(0, Math.round(num(client, "retries")));
  const backoffS = num(client, "backoffMs") / 1000;
  const exponential = bool(client, "exponential");
  const retryOn429 = bool(client, "retryOn429");

  // ---- helpers ----
  const unhealthy = (n: NS, now: number, hc: number) => n.down && now - n.downSince >= hc;

  /** The most popular key's share of all the reads (or writes) arriving at a node. */
  const hotReads = (n: NS) => {
    const r = n.inSync.reads() + n.inJob.reads();
    return r > 0 ? Math.min(1, (n.inSync.hr + n.inJob.hr) / r) : 0;
  };
  const hotWrites = (n: NS) => {
    const w = n.inSync.c[2] + n.inJob.c[2];
    return w > 0 ? Math.min(1, (n.inSync.hw + n.inJob.hw) / w) : 0;
  };

  /** Pass a node's accepted inflow on to its children. */
  function emit(n: NS, scale: number[], mode: "split" | "fanout", now: number, hotROverride?: number): void {
    const hotR = hotROverride ?? hotReads(n);
    const hotW = hotWrites(n);
    const reads = n.inSync.reads() + n.inJob.reads();
    // Each read passed on stands for this many reads before any cache.
    const perRead = reads > 0 ? ((n.inSync.rc + n.inJob.rc) / reads) * (n.type === "cache" ? 1 / Math.max(1e-9, 1 - n.hit) : 1) : 1;
    const tot = n.inSync.total() + n.inJob.total();
    const spare = tot > 0 ? (n.inSync.op + n.inJob.op) / tot : 0;
    const hc = n.type === "loadBalancer" ? num(n, "healthCheckS") : Infinity;
    for (const c of CLS) {
      let use = n.out.filter((e) => eligible(e.kind, c));
      if (mode === "split" && n.type === "loadBalancer") {
        const healthy = use.filter((e) => !unhealthy(N[e.to], now, hc));
        if (healthy.length) use = healthy;
      }
      n.route[c] = use;
      const s = n.inSync.c[c] * scale[c];
      const j = n.inJob.c[c] * scale[c];
      if (!use.length) {
        // Forwarding components need somewhere to send requests; an app server may call nothing.
        if (mode === "split" && s > 0) n.syncDrops.down += s;
        continue;
      }
      const targets = mode === "fanout" ? use.filter((e) => !e.open) : use;
      const share = mode === "split" ? 1 / use.length : 1;
      for (const e of targets) {
        e.sync.c[c] += s * share;
        e.job.c[c] += j * share;
        const op = e.optional ? 1 : spare;
        e.sync.op += s * share * op;
        e.job.op += j * share * op;
        if (c < 2) {
          e.sync.hr += s * share * hotR;
          e.job.hr += j * share * hotR;
          e.sync.rc += s * share * perRead;
          e.job.rc += j * share * perRead;
        } else {
          e.sync.hw += s * share * hotW;
          e.job.hw += j * share * hotW;
        }
      }
    }
  }

  /** Mean time a call along this edge holds the caller, from the child's latest samples. */
  function callCost(e: EdgeState, c: number, timeout: number): number {
    if (e.open) return 0;
    const ch = N[e.to];
    const lat = ch.lat[c];
    const w = ch.w[c];
    const fl = ch.fl[c];
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < K; i++) {
      const l = timeout > 0 ? Math.min(lat[i], timeout) : lat[i];
      const f = timeout > 0 ? Math.min(fl[i], timeout) : fl[i];
      const t = w[i] * l + (1 - w[i]) * f;
      sum += t;
      sq += t * t;
    }
    callVar = Math.max(0, sq / K - (sum / K) ** 2) / K;
    return sum / K;
  }
  let callVar = 0; // squared standard error of the last callCost
  let holdVar = 0; // and of the last holding

  /** Mean time a service or worker holds a thread per request. */
  function holding(n: NS): number {
    holdVar = 0;
    const cpu = num(n, "cpuMs") / 1000;
    const timeout = num(n, "callTimeoutMs") / 1000;
    const tot = n.inSync.total() + n.inJob.total();
    if (tot > 0) for (const c of CLS) n.mix[c] = (n.inSync.c[c] + n.inJob.c[c]) / tot;
    const batch = n.type === "worker" ? Math.max(1, num(n, "batchSize")) : 1;
    let h = 0;
    for (const c of CLS) {
      if (n.mix[c] <= 0) continue;
      let hc = cpu;
      for (const e of n.out) {
        if (!eligible(e.kind, c)) continue;
        hc += callCost(e, c, timeout) / batch;
        if (!e.open) holdVar += callVar * (n.mix[c] / batch) ** 2;
      }
      h += n.mix[c] * hc;
    }
    return h > 0 ? h : cpu;
  }

  /** Requests per second a service or worker can complete. */
  function capacity(n: NS): number {
    const cpu = num(n, "cpuMs") / 1000;
    const threadsEff = Math.min(num(n, "threads"), (CONSTANTS.coresPerInstance * n.holdS) / Math.max(cpu, 1e-6));
    return n.holdS > 0 ? (n.inst * threadsEff) / n.holdS : 0;
  }

  /** Jobs per second a queue may hand a consumer: what direct requests leave free. */
  const jobCapacity = (n: NS) => Math.max(0, capacity(n) - n.direct);

  /** Takes all its work from queues, so it never has more than it can do. */
  const onlyPulls = (n: NS) => n.direct <= 0 && n.inE.some((e) => N[e.from].type === "queue");

  /** Follow real changes in holding time at once, but average out the noise of random samples. */
  function updateHolding(n: NS): void {
    const h = holding(n);
    n.holdVar = 0.95 * n.holdVar + 0.05 * holdVar;
    const a = Math.abs(h - n.holdS) > 4 * Math.sqrt(Math.max(holdVar, n.holdVar)) ? 0.5 : 0.05;
    n.holdS = (1 - a) * n.holdS + a * h;
  }

  function lbHealthCheck(n: NS): number {
    const lb = n.inE.map((e) => N[e.from]).find((p) => p.type === "loadBalancer");
    return lb ? num(lb, "healthCheckS") : CONSTANTS.noLbHealthCheckS;
  }

  function stagePressure(s: Stage): number {
    const cap = s.capacity();
    return cap > 0 ? s.lambda / cap : s.lambda > 0 ? 10 : 0;
  }

  // ---- forward pass ----
  function forward(n: NS, now: number): void {
    for (const k of ERROR_TYPES) n.syncDrops[k] = 0;
    n.dropsPerS = 0;
    n.d[0] = n.d[1] = n.d[2] = 0;
    const lam = n.inSync.total() + n.inJob.total();
    // Refusals explain users' failures only if users were waiting and needed the answer.
    const syncShare = lam > 0 ? (n.inSync.total() - n.inSync.op) / lam : 0;
    const refuse = (rate: number, type: ErrorType) => {
      n.dropsPerS += rate;
      n.syncDrops[type] += rate * syncShare;
    };
    switch (n.type) {
      case "client":
        emit(n, [1, 1, 1], "split", now);
        break;
      case "cdn": {
        const h = num(n, "hitRatio");
        n.hit = h;
        emit(n, [1 - h, 1, 1], "split", now);
        break;
      }
      case "loadBalancer": {
        const s = n.stage!;
        s.tick(lam, dt);
        n.pressure = stagePressure(s);
        n.d.fill(s.dropFrac);
        refuse(s.dropped, "overloaded");
        // Downstream sees what actually gets through: arrivals that queue here reach the next hop later.
        const thru = lam > 0 ? s.served / lam : 0;
        emit(n, [thru, thru, thru], "split", now);
        break;
      }
      case "rateLimiter": {
        const limit = num(n, "limitRps");
        const cap = limit * Math.max(dt, num(n, "burstS"));
        n.tokens = Math.min(cap, n.tokens + limit * dt);
        const want = lam * dt;
        const allowed = Math.min(want, n.tokens);
        n.tokens -= allowed;
        const d = want > 0 ? 1 - allowed / want : 0;
        n.d.fill(d);
        n.pressure = limit > 0 ? lam / limit : 0;
        refuse(lam * d, "rateLimited");
        emit(n, [1 - d, 1 - d, 1 - d], "split", now);
        break;
      }
      case "service":
      case "worker": {
        const s = n.stage!;
        updateHolding(n);
        const cpu = num(n, "cpuMs") / 1000;
        const threads = num(n, "threads");
        const threadsEff = Math.min(threads, (CONSTANTS.coresPerInstance * n.holdS) / Math.max(cpu, 1e-6));
        s.servers = n.inst * threadsEff;
        s.meanServiceS = n.holdS;
        // With threads to spare, requests wait for a core, holding a thread while they do.
        s.contended = threadsEff < threads ? n.inst * CONSTANTS.coresPerInstance : undefined;
        s.extraRoom = n.inst * (threads - threadsEff);
        const fedByQueue = n.inE.some((e) => N[e.from].type === "queue");
        n.direct = 0;
        for (const e of n.inE) if (N[e.from].type !== "queue") n.direct += e.sync.total() + e.job.total();
        // A queue only hands workers what they can take, so they never refuse work.
        s.maxQueue = onlyPulls(n) ? Infinity : n.inst * num(n, "maxQueue");
        const kill = now < n.killUntil ? n.killFrac : 0;
        s.tick(lam * (1 - kill), dt);
        const d = 1 - (1 - kill) * (1 - s.dropFrac);
        n.d.fill(d);
        n.down = n.inst <= 0;
        if (kill > 0) refuse(lam * kill, "down");
        refuse(s.dropped, n.inst <= 0 ? "down" : "overloaded");
        n.pressure = stagePressure(s);
        if (fedByQueue) {
          const q = n.inE.map((e) => N[e.from]).find((p) => p.type === "queue")!;
          n.pressure = Math.max(n.pressure, q.pressure);
        }
        const thru = lam > 0 ? s.served / lam : 0;
        const per = thru / (n.type === "worker" ? Math.max(1, num(n, "batchSize")) : 1);
        emit(n, [per, per, per], "fanout", now);
        break;
      }
      case "cache": {
        const reads = n.inSync.reads() + n.inJob.reads();
        const writes = n.inSync.c[2] + n.inJob.c[2];
        const nodes = Math.max(1, Math.round(num(n, "nodes")));
        const items = (nodes * num(n, "memoryGB") * 1048576) / Math.max(0.01, tr.itemKB);
        const hotR = hotReads(n);
        const contents = n.contents!;
        // Only a read that succeeds behind the cache puts its item in.
        let stored = 0;
        for (const c of [0, 1]) {
          const to = n.out.filter((e) => eligible(e.kind, c));
          const share = reads > 0 ? (n.inSync.c[c] + n.inJob.c[c]) / reads : 0;
          for (const e of to) stored += (share / to.length) * N[e.to].w[c].reduce((t, w) => t + w / K, 0);
        }
        // Behind another cache only that cache's misses arrive, for keys it does not hold. Two caches
        // in a row holding the same keys answer about as much as the better of them alone.
        const before = Math.max(reads, n.inSync.rc + n.inJob.rc);
        contents.step(before, items, num(n, "ttlS"), stored > 1 - 1e-9 ? 1 : stored);
        const upstream = reads > 0 ? 1 - reads / before : 0;
        const past = (x: number) => (upstream > 1e-6 ? Math.max(0, 1 - (1 - x) / (1 - upstream)) : x);
        const h = reads > 0 ? past(contents.hitRatio()) : 0;
        const topHit = reads > 0 ? past(contents.topKey()) : 0;
        n.hit = h;
        const ops = reads + writes;
        const hot = ops > 0 ? (reads * hotR + writes * hotWrites(n)) / ops : 0;
        n.cShare = nodes > 1 ? hot + (1 - hot) / nodes : 1;
        n.cHot!.tick(ops * n.cShare, dt);
        n.cRest!.tick(ops * (1 - n.cShare), dt);
        const dropped = n.cHot!.dropped + n.cRest!.dropped;
        const d = ops > 0 ? dropped / ops : 0;
        n.d.fill(d);
        refuse(dropped, "overloaded");
        n.pressure = Math.max(stagePressure(n.cHot!), nodes > 1 ? stagePressure(n.cRest!) : 0);
        const missHot = h < 1 ? Math.min(1, (hotR * (1 - topHit)) / (1 - h)) : 0;
        emit(n, [(1 - h) * (1 - d), (1 - h) * (1 - d), 1 - d], "split", now, missHot);
        break;
      }
      case "queue": {
        const inflow = lam + n.reenq / dt;
        const maxDepth = num(n, "maxDepth");
        // Failed jobs go back first, keeping the time they first arrived.
        if (n.reenq > 0) {
          const back = Math.min(n.reenq, Math.max(0, maxDepth - n.depth));
          n.cohorts.push({ t: n.reenqT, n: back });
          n.depth += back;
        }
        const want = lam * dt;
        const acc = Math.min(want, Math.max(0, maxDepth - n.depth));
        const rej = want - acc;
        n.published += want;
        n.rejected += rej;
        if (acc > 0) {
          n.cohorts.push({ t: now, n: acc });
          n.depth += acc;
          if (lam > 0) for (const c of CLS) n.qMix[c] = 0.8 * n.qMix[c] + 0.2 * ((n.inSync.c[c] + n.inJob.c[c]) / lam);
        }
        const d = want > 0 ? rej / want : 0;
        n.d.fill(d);
        refuse(lam * d, "overloaded");
        n.reenq = 0;
        const consumers = n.out.map((e) => ({ e, cap: jobCapacity(N[e.to]) }));
        const capTotal = consumers.reduce((t, x) => t + x.cap, 0);
        let serve = Math.min(n.depth, capTotal * dt);
        n.served = serve;
        n.depth -= serve;
        while (serve > 1e-12 && n.head < n.cohorts.length) {
          const h = n.cohorts[n.head];
          const take = Math.min(h.n, serve);
          h.n -= take;
          serve -= take;
          n.servedT = h.t;
          if (h.n <= 1e-12) n.head++;
        }
        if (n.head > 1024) {
          n.cohorts = n.cohorts.slice(n.head);
          n.head = 0;
        }
        if (n.depth < 1e-9) n.depth = 0;
        const oldest = n.depth > 0 ? oldestAge(n.cohorts, n.head, now) : n.served > 0 ? now - n.servedT : 0;
        let proc = 0;
        for (const { e, cap } of consumers) if (capTotal > 0) proc += (cap / capTotal) * N[e.to].holdS;
        n.jobDelay = oldest + proc;
        const direct = n.out.reduce((t, e) => t + N[e.to].direct, 0);
        const capAll = n.out.reduce((t, e) => t + capacity(N[e.to]), 0);
        n.pressure = capAll > 0 ? (inflow + direct + n.depth / 60) / capAll : inflow > 0 || n.depth > 0 ? 10 : 0;
        const mixTot = n.qMix[0] + n.qMix[1] + n.qMix[2] || 1;
        for (const { e, cap } of consumers) {
          if (capTotal <= 0) continue;
          const rate = (n.served / dt) * (cap / capTotal);
          for (const c of CLS) e.job.c[c] += rate * (n.qMix[c] / mixTot);
          e.job.rc += rate * ((n.qMix[0] + n.qMix[1]) / mixTot);
          e.job.hw += rate * (n.qMix[2] / mixTot) * writeHot;
          e.job.hr += rate * ((n.qMix[0] + n.qMix[1]) / mixTot) * readHot;
        }
        for (const c of CLS) n.route[c] = n.out;
        break;
      }
      case "database": {
        const db = n.db!;
        const shards = Math.max(1, Math.round(num(n, "shards")));
        const reps = Math.max(0, Math.round(num(n, "replicas")));
        const pool = num(n, "poolSize");
        const readS = (num(n, "readMs") / 1000) * n.slow;
        const writeS = (num(n, "writeMs") / 1000) * n.slow;
        const reads = n.inSync.reads() + n.inJob.reads();
        const writes = n.inSync.c[2] + n.inJob.c[2];
        const hotR = hotReads(n);
        const hotW = hotWrites(n);
        db.shareR = shards > 1 ? hotR + (1 - hotR) / shards : 1;
        db.shareW = shards > 1 ? hotW + (1 - hotW) / shards : 1;
        const fromRep = bool(n, "readFromReplicas");
        db.useRepHot = fromRep && db.repHotN > 0;
        db.useRepRest = fromRep && reps > 0 && shards > 1;
        const setPrimary = (s: Stage, r: number, w: number, servers: number) => {
          s.servers = servers;
          s.meanServiceS = r + w > 0 ? (r * readS + w * writeS) / (r + w) : writeS;
          s.tick(r + w, dt);
        };
        const rHot = reads * db.shareR;
        const rRest = reads - rHot;
        const wHot = writes * db.shareW;
        const wRest = writes - wHot;
        db.primHot.down = db.primaryDown;
        setPrimary(db.primHot, db.useRepHot ? 0 : rHot, wHot, pool);
        setPrimary(db.primRest, db.useRepRest || shards === 1 ? 0 : rRest, wRest, pool * (shards - 1));
        db.repHot.servers = pool * db.repHotN;
        db.repHot.meanServiceS = readS;
        db.repHot.tick(db.useRepHot ? rHot : 0, dt);
        db.repRest.servers = pool * reps * (shards - 1);
        db.repRest.meanServiceS = readS;
        db.repRest.tick(db.useRepRest ? rRest : 0, dt);
        const stages = [db.primHot, db.primRest, db.repHot, db.repRest];
        const dropped = stages.reduce((t, s) => t + s.dropped, 0);
        const ops = reads + writes;
        n.d.fill(ops > 0 ? dropped / ops : 0);
        refuse(db.primHot.down ? db.primHot.dropped : 0, "down");
        refuse(dropped - (db.primHot.down ? db.primHot.dropped : 0), "overloaded");
        n.down = db.primaryDown;
        n.pressure = Math.max(...stages.map(stagePressure));
        if (reps > 0) replicate(n, db, shards, reads, writes, writeS, now);
        break;
      }
      case "externalApi": {
        const limit = num(n, "rateLimitRps");
        const dRl = lam > limit ? 1 - limit / lam : 0;
        const err = num(n, "errorPct") / 100;
        const d = 1 - (1 - dRl) * (1 - err);
        n.d.fill(d);
        n.pressure = limit > 0 ? lam / limit : 0;
        refuse(lam * d, "dependency");
        break;
      }
      case "objectStorage":
        n.pressure = 0;
        break;
    }
    n.sumRate += lam;
  }

  /** Replicas replay what their primary accepted; reads they answer meanwhile may be old. */
  function replicate(n: NS, db: DbState, shards: number, reads: number, writes: number, writeS: number, now: number): void {
    const accepted = (s: Stage, w: number, r: number) => (w > 0 && !s.down ? (s.served * w) / (w + r) : 0);
    const wHot = writes * db.shareW;
    const rHot = reads * db.shareR;
    const replayS = writeS * CONSTANTS.replayCost;
    db.lagHot.step(accepted(db.primHot, wHot, db.useRepHot ? 0 : rHot), replayS);
    if (shards > 1) db.lagRest.step(accepted(db.primRest, writes - wHot, db.useRepRest ? 0 : reads - rHot) / (shards - 1), replayS);
    db.lagS = Math.max(db.useRepHot ? db.lagHot.behindS : 0, db.useRepRest ? db.lagRest.behindS : 0);
    const measured = now >= warmTick * dt;
    if (measured) db.reads += reads * dt;
    if (measured && reads > 0 && db.lagS > 0) {
      // Which items these reads want: behind a cache, only what it does not hold.
      const plain = zipfBuckets(tr.keys, tr.zipf);
      const mix = new Float64Array(plain.length);
      for (const e of n.inE) {
        const r = e.sync.reads() + e.job.reads();
        if (r <= 0) continue;
        const from = N[e.from];
        const m = from.contents?.misses();
        const all = m ? m.reduce((a, b) => a + b, 0) : 1;
        for (let i = 0; i < mix.length; i++) mix[i] += m && all > 0 ? (r * m[i]) / all : r * plain[i].count * plain[i].p;
      }
      const share = staleShare({
        keys: tr.keys,
        writeSkew: tr.writeZipf ?? 0,
        reads: mix,
        shards,
        hotWriteShare: db.shareW,
        hot: db.useRepHot ? db.lagHot.missing : null,
        rest: db.useRepRest ? db.lagRest.missing * (shards - 1) : null,
      });
      db.stale += share * reads * dt;
    }
    if (!db.lagging && db.lagS > 1) {
      db.lagging = true;
      say(now, `${n.label}: writes arrive faster than its replicas can replay them; they are more than 1 s behind.`);
    } else if (db.lagging && db.lagS < 0.5) {
      db.lagging = false;
      say(now, `${n.label}: its replicas have caught up.`);
    }
  }

  // ---- backward pass: sample requests ----
  /** Mean time to fail when a request is first accepted with probability w1 (else fails after f1), then succeeds with probability w2 (else fails after f2). */
  function failTime(w1: number, f1: number, w2: number, f2: number): number {
    const p1 = 1 - w1;
    const p2 = w1 * (1 - w2);
    return p1 + p2 > 1e-12 ? (p1 * f1 + p2 * f2) / (p1 + p2) : f1;
  }
  const pickSample = (_e: EdgeState, _c: number): number => rng.int(K);

  function sampleNode(n: NS): void {
    for (const c of CLS) {
      const L = n.lat[c];
      const W = n.w[c];
      const F = n.fl[c];
      for (let i = 0; i < K; i++) {
        let lat = 0;
        let w = 1;
        let fail = CONSTANTS.failMs / 1000; // a refusal is quick
        switch (n.type) {
          case "client":
            break;
          case "cdn": {
            if (c === 0 && rng.next() < n.hit) {
              lat = (CONSTANTS.edgeRttMs * (0.8 + 0.4 * rng.next())) / 1000;
              break;
            }
            const r = n.route[c];
            if (!r.length) {
              w = 0;
              break;
            }
            const e = r[rng.int(r.length)];
            const j = pickSample(e, c);
            const trip = CONSTANTS.edgeRttMs / 1000 + edgeToOriginS;
            lat = trip + N[e.to].lat[c][j];
            w = N[e.to].w[c][j];
            fail = trip + N[e.to].fl[c][j];
            break;
          }
          case "loadBalancer":
          case "rateLimiter": {
            lat = n.type === "loadBalancer" ? n.stage!.sampleWaitS(rng) + 0.0005 : 0.0003;
            w = 1 - n.d[c];
            const r = n.route[c];
            if (!r.length) {
              w = 0;
              break;
            }
            const e = r[rng.int(r.length)];
            const j = pickSample(e, c);
            fail = failTime(w, fail, N[e.to].w[c][j], lat + N[e.to].fl[c][j]);
            lat += N[e.to].lat[c][j];
            w *= N[e.to].w[c][j];
            break;
          }
          case "service":
          case "worker": {
            const s = n.stage!;
            lat = (onlyPulls(n) ? 0 : s.sampleWaitS(rng)) + rng.exp(num(n, "cpuMs") / 1000);
            const accepted = 1 - n.d[c];
            w = 1;
            let spent = lat; // expected time, whether the calls succeed or not
            const timeout = num(n, "callTimeoutMs") / 1000;
            for (const e of n.route[c]) {
              if (e.open) {
                if (!e.optional) w = 0;
                continue;
              }
              const j = pickSample(e, c);
              let cl = N[e.to].lat[c][j];
              let cw = N[e.to].w[c][j];
              let cf = N[e.to].fl[c][j];
              if (timeout > 0) {
                if (cl > timeout) {
                  cl = timeout;
                  cw = 0;
                }
                if (cw === 0 || cf > timeout) cf = Math.min(timeout, Math.max(cf, cw === 0 ? cl : 0));
              }
              // The breaker sees the calls this traffic really makes.
              e.failSum += (1 - cw) * n.mix[c];
              e.failN += n.mix[c];
              spent += cw * cl + (1 - cw) * cf;
              if (e.optional) lat += cw > 0 && cw < 1 ? (rng.next() < cw ? cl : cf) : cw > 0 ? cl : cf;
              else {
                lat += cl;
                w *= cw;
              }
            }
            if (w < 1) fail = Math.max(fail, (spent - w * lat) / (1 - w));
            fail = failTime(accepted, CONSTANTS.failMs / 1000, w, fail);
            w *= accepted;
            break;
          }
          case "cache": {
            const hot = rng.next() < n.cShare;
            const st = hot ? n.cHot! : n.cRest!;
            lat = st.sampleWaitS(rng) + CONSTANTS.cacheOpMs / 1000;
            w = 1 - st.dropFrac;
            if (c < 2 && rng.next() < n.hit) break;
            const r = n.route[c];
            if (!r.length) {
              w = 0;
              break;
            }
            const e = r[rng.int(r.length)];
            const j = pickSample(e, c);
            fail = failTime(w, fail, N[e.to].w[c][j], lat + N[e.to].fl[c][j]);
            lat += N[e.to].lat[c][j];
            w *= N[e.to].w[c][j];
            break;
          }
          case "queue":
            lat = rng.exp(num(n, "ackMs") / 1000);
            w = 1 - n.d[c];
            break;
          case "database": {
            const db = n.db!;
            const readS = (num(n, "readMs") / 1000) * n.slow;
            const writeS = (num(n, "writeMs") / 1000) * n.slow;
            let st: Stage;
            if (c < 2) {
              const hot = rng.next() < db.shareR;
              st = hot ? (db.useRepHot ? db.repHot : db.primHot) : db.useRepRest ? db.repRest : db.primRest;
              lat = st.sampleWaitS(rng) + rng.exp(readS);
            } else {
              st = rng.next() < db.shareW ? db.primHot : db.primRest;
              lat = st.sampleWaitS(rng) + rng.exp(writeS);
            }
            w = st.down ? 0 : 1 - st.dropFrac;
            break;
          }
          case "externalApi": {
            const m = (num(n, "latencyMs") / 1000) * n.slow;
            lat = 0.6 * m + rng.exp(0.4 * m);
            w = 1 - n.d[c];
            // Their errors take as long as their answers; only a refusal over the rate limit is quick.
            const ok = 1 - num(n, "errorPct") / 100;
            fail = failTime(ok > 0 ? w / ok : 0, fail, ok, lat);
            break;
          }
          case "objectStorage": {
            const m = num(n, "latencyMs") / 1000;
            lat = 0.6 * m + rng.exp(0.4 * m);
            break;
          }
        }
        L[i] = lat;
        W[i] = w;
        F[i] = fail;
      }
    }
  }

  // Prime samples with an idle system so the first step has latencies to use.
  for (let i = N.length - 1; i >= 0; i--) sampleNode(N[i]);
  for (const n of N) if (n.type === "service" || n.type === "worker") {
    n.holdS = holding(n);
    n.holdVar = holdVar;
  }

  // ---- events ----
  const evs = scenario.events.map((e) => ({ ...e, startTick: Math.round(e.at / dt), endTick: "duration" in e ? Math.round((e.at + e.duration) / dt) : -1 }));
  type LiveEvent = (typeof evs)[number];
  /** Instances each event took away, to be replaced by hand when it ends. */
  const killed = new Map<LiveEvent, Map<NS, number>>();
  /** Events of a kind that are under way; two that overlap both count. */
  const active = <T extends LiveEvent["type"]>(type: T, tick: number) => evs.filter((e) => e.type === type && tick >= e.startTick && tick < e.endTick) as Extract<LiveEvent, { type: T }>[];
  const slowness = (type: "slowDependency" | "slowDatabase", tick: number) => active(type, tick).reduce((f, e) => f * e.factor, 1);

  function trafficFactor(now: number): number {
    let f = 1;
    for (const e of scenario.events) {
      if (e.type === "spike" && now >= e.at && now < e.at + e.duration) f *= e.factor;
      if (e.type === "ramp" && now >= e.at) f *= 1 + (e.factor - 1) * Math.min(1, (now - e.at) / Math.max(dt, e.duration));
    }
    return f;
  }

  function applyEvents(tick: number, now: number): void {
    for (const e of evs) {
      if (tick === e.startTick) {
        switch (e.type) {
          case "spike":
            say(now, e.label ?? `Traffic jumps to ${e.factor}× for ${e.duration} s.`);
            break;
          case "ramp":
            say(now, e.label ?? `Traffic starts climbing to ${e.factor}× over ${e.duration} s.`);
            break;
          case "failPrimary":
            for (const n of N) {
              if (n.type !== "database") continue;
              const db = n.db!;
              db.primaryDown = true;
              n.downSince = now;
              if (db.repHotN > 0) {
                db.failoverAt = now + num(n, "failoverS");
                say(now, `${n.label}: the primary fails. A replica will be promoted in ${num(n, "failoverS")} s; writes fail until then.`);
              } else {
                db.repairAt = now + e.duration;
                say(now, `${n.label}: the primary fails and there is no replica to promote. It is down until repaired in ${e.duration} s.`);
              }
            }
            break;
          case "flushCache":
            for (const n of N) if (n.type === "cache") {
              n.contents!.flush();
              say(now, `${n.label} is flushed (restart or bad deploy): it starts empty.`);
            }
            break;
          case "killInstances":
            for (const n of N) {
              if (n.type !== "service" && n.type !== "worker") continue;
              const lost = Math.round(n.inst * e.fraction);
              if (lost <= 0) continue;
              n.killFrac = lost / n.inst;
              n.killUntil = n.type === "service" ? now + lbHealthCheck(n) : now;
              n.inst -= lost;
              if (!bool(n, "autoscale")) killed.set(e, (killed.get(e) ?? new Map<NS, number>()).set(n, lost));
              say(now, `${n.label}: ${lost} instance${lost > 1 ? "s" : ""} die${lost > 1 ? "" : "s"}${n.type === "service" ? "; requests sent to them fail until health checks notice" : ""}.`);
            }
            break;
          case "slowDependency":
            for (const n of N) if (n.type === "externalApi") {
              n.slow = slowness(e.type, tick);
              say(now, e.label ?? `${n.label} becomes ${e.factor}× slower.`);
            }
            break;
          case "slowDatabase":
            for (const n of N) if (n.type === "database") {
              n.slow = slowness(e.type, tick);
              say(now, e.label ?? `${n.label} queries become ${e.factor}× slower.`);
            }
            break;
        }
      }
      if (e.endTick >= 0 && tick === e.endTick) {
        switch (e.type) {
          case "spike":
            say(now, "Traffic returns to normal.");
            break;
          case "failPrimary":
            if (active("failPrimary", tick).length) break; // another failure is still being repaired
            for (const n of N) {
              if (n.type !== "database") continue;
              const db = n.db!;
              db.repHotN = Math.max(0, Math.round(num(n, "replicas")));
              if (db.primaryDown) {
                db.primaryDown = false;
                db.repairAt = Infinity;
                say(now, `${n.label}: the primary is repaired.`);
              }
            }
            break;
          case "killInstances":
            for (const [n, lost] of killed.get(e) ?? []) {
              n.inst += lost;
              say(now, `${n.label}: the lost instances are replaced by hand.`);
            }
            break;
          case "slowDependency":
            for (const n of N) if (n.type === "externalApi") n.slow = slowness(e.type, tick);
            if (slowness(e.type, tick) === 1) say(now, "The dependency is back to normal speed.");
            break;
          case "slowDatabase":
            for (const n of N) if (n.type === "database") n.slow = slowness(e.type, tick);
            if (slowness(e.type, tick) === 1) say(now, "Database queries are back to normal speed.");
            break;
        }
      }
    }
    for (const n of N) {
      if (n.type !== "database") continue;
      const db = n.db!;
      if (db.primaryDown && now >= db.failoverAt) {
        db.primaryDown = false;
        db.failoverAt = Infinity;
        db.repHotN = Math.max(0, db.repHotN - 1);
        say(now, `${n.label}: a replica is promoted to primary; writes work again.`);
      }
    }
  }

  // ---- retries ----
  const retryBuf = new Map<number, Float64Array>();
  function schedule(tick: number, amount: number, attempt: number, delayS: number, afterS = 0): void {
    if (amount <= 0) return;
    const spread = exponential && delayS > 0;
    const lo = afterS + (spread ? 0.5 * delayS : delayS);
    const hi = afterS + (spread ? 1.5 * delayS : delayS);
    const t0 = Math.max(tick + 1, Math.round(lo / dt) + tick);
    const t1 = Math.max(t0, Math.round(hi / dt) + tick);
    const per = amount / (t1 - t0 + 1);
    for (let t = t0; t <= t1; t++) {
      let b = retryBuf.get(t);
      if (!b) retryBuf.set(t, (b = new Float64Array(retries + 2)));
      b[attempt] += per;
    }
  }
  const backoffFor = (attempt: number) => Math.min(60, exponential ? backoffS * Math.pow(2, attempt - 1) : backoffS);

  // ---- accumulators ----
  const hist = new Histogram();
  const seconds: SecondStats[] = [];
  const errorsByType: Record<ErrorType, number> = { overloaded: 0, down: 0, timeout: 0, dependency: 0, rateLimited: 0 };
  let totOrig = 0;
  let totAttempts = 0;
  let totSucc = 0;
  let totFinalErr = 0;
  let totFinalRl = 0;
  let totTimeouts = 0;
  let jobDelayMax = 0;
  let measuredTicks = 0;
  let sec = { orig: 0, att: 0, succ: 0, err: 0, rl: 0, vals: [] as number[], wts: [] as number[], jobDelay: 0 };
  const clientEdgesByClass = CLS.map((c) => client.out.filter((e) => eligible(e.kind, c)));
  const downTicksNoted = new Set<string>();

  for (let tick = 0; tick < totalTicks; tick++) {
    const now = tick * dt;
    const measuring = tick >= warmTick;
    applyEvents(tick, now);

    // instances finishing start-up
    for (const n of N) {
      if (!n.pending.length) continue;
      const ready = n.pending.filter((p) => p.at <= now);
      if (!ready.length) continue;
      n.pending = n.pending.filter((p) => p.at > now);
      const add = ready.reduce((t, p) => t + p.n, 0);
      n.inst += add;
      say(now, `Autoscaler: ${add} new instance${add > 1 ? "s" : ""} of ${n.label} ready (${n.inst} running).`);
    }

    // traffic for this step
    const orig = tr.rps * trafficFactor(now) * dt;
    const due = retryBuf.get(tick);
    retryBuf.delete(tick);
    const amounts = new Float64Array(retries + 2);
    amounts[0] = orig;
    if (due) for (let k = 1; k <= retries; k++) amounts[k] = due[k];
    let attempts = 0;
    for (let k = 0; k <= retries; k++) attempts += amounts[k];
    const attemptRate = attempts / dt;

    // forward pass
    for (const e of edges) {
      e.sync.reset();
      e.job.reset();
    }
    for (const n of N) {
      if (n.type === "client") {
        n.inSync.reset();
        for (const c of CLS) n.inSync.c[c] = attemptRate * clientMix[c];
        n.inSync.rc = n.inSync.reads();
        n.inSync.hr = n.inSync.reads() * readHot;
        n.inSync.hw = n.inSync.c[2] * writeHot;
      } else {
        n.inSync.reset();
        n.inJob.reset();
        for (const e of n.inE) {
          n.inSync.add(e.sync);
          n.inJob.add(e.job);
        }
      }
      const wasDown = n.down;
      forward(n, now);
      if (n.down && !wasDown) n.downSince = now;
      if (n.down && n.type === "service" && !downTicksNoted.has(n.id)) {
        downTicksNoted.add(n.id);
        say(now, `${n.label} has no running instances: every request to it fails.`);
      }
      if (!n.down) downTicksNoted.delete(n.id);
    }

    // backward pass
    for (const e of edges) {
      e.failSum = 0;
      e.failN = 0;
    }
    for (let i = N.length - 1; i >= 0; i--) if (N[i].type !== "client") sampleNode(N[i]);

    // what users experience
    let sumW = 0;
    let sumSucc = 0;
    let sumTO = 0;
    let sumFailS = 0;
    const tickVals: number[] = [];
    const tickW: number[] = [];
    for (let i = 0; i < KC; i++) {
      const u = rng.next();
      const c = u < clientMix[0] ? 0 : u < clientMix[0] + clientMix[1] ? 1 : 2;
      const r = clientEdgesByClass[c];
      if (!r.length) continue;
      const e = r[rng.int(r.length)];
      const ch = N[e.to];
      const j = rng.int(K);
      const lat = (ch.type === "cdn" ? 0 : originRttS) + ch.lat[c][j];
      const w = ch.w[c][j];
      sumW += w;
      if (lat > timeoutS) {
        sumTO += w;
        tickVals.push(timeoutS * 1000);
      } else {
        sumSucc += w;
        tickVals.push(lat * 1000);
      }
      tickW.push(w);
      if (w < 1) {
        const failS = (ch.type === "cdn" ? 0 : originRttS) + ch.fl[c][j];
        if (failS > timeoutS) {
          // It would have failed, but the user gave up first.
          sumW += 1 - w;
          sumTO += 1 - w;
          tickVals.push(timeoutS * 1000);
          tickW.push(1 - w);
        } else sumFailS += (1 - w) * failS;
      }
    }
    const fFast = 1 - sumW / KC;
    // Users retry once they learn of a failure; refusals come back within a step.
    const meanFailS = fFast > 1e-9 ? sumFailS / (fFast * KC) : 0;
    const failDelayS = meanFailS >= dt ? meanFailS : 0;
    const fTO = sumTO / KC;
    const fSucc = sumSucc / KC;

    // why attempts failed fast
    const reasons: Record<ErrorType, number> = { overloaded: 0, down: 0, timeout: 0, dependency: 0, rateLimited: 0 };
    let explained = 0;
    for (const n of N) for (const k of ERROR_TYPES) {
      reasons[k] += n.syncDrops[k];
      explained += n.syncDrops[k];
    }
    const fastRate = fFast * attemptRate;
    if (fastRate > explained) {
      reasons.dependency += fastRate - explained;
      explained = fastRate;
    }
    const rlShare = explained > 0 ? Math.min(1, reasons.rateLimited / explained) : 0;

    // retries and final outcomes
    let finalErr = 0;
    let finalRl = 0;
    for (let k = 0; k <= retries; k++) {
      const a = amounts[k];
      if (a <= 0) continue;
      const fast = a * fFast * (1 - rlShare);
      const rl = a * fFast * rlShare;
      const to = a * fTO;
      if (k < retries) {
        const b = backoffFor(k + 1);
        schedule(tick, fast, k + 1, b, failDelayS);
        if (retryOn429) schedule(tick, rl, k + 1, b);
        else finalRl += rl;
        schedule(tick, to, k + 1, timeoutS + b);
      } else {
        finalErr += fast + to;
        finalRl += rl;
      }
    }
    const succ = attempts * fSucc;

    // queues: failed jobs go back in the queue
    for (const n of N) {
      if (n.type !== "queue" || n.served <= 0) continue;
      const capTot = n.out.reduce((t, e) => t + jobCapacity(N[e.to]), 0);
      let fail = 0;
      for (const e of n.out) {
        const ch = N[e.to];
        const share = capTot > 0 ? jobCapacity(ch) / capTot : 0;
        let f = 0;
        const mixTot = n.qMix[0] + n.qMix[1] + n.qMix[2] || 1;
        for (const c of CLS) {
          let m = 0;
          for (let i = 0; i < K; i++) m += 1 - ch.w[c][i];
          f += (n.qMix[c] / mixTot) * (m / K);
        }
        fail += share * f;
      }
      n.reenq = n.served * fail;
      n.reenqT = n.servedT;
    }

    // circuit breakers
    for (const e of edges) {
      const from = N[e.from];
      if (!bool(from, "circuitBreaker")) continue;
      if (e.open && now >= e.openUntil) {
        e.open = false;
        e.failEwma = 0.25;
        say(now, `${from.label}: circuit to ${N[e.to].label} closes; trying again.`);
      }
      if (e.failN > 0 && !e.open) {
        e.failEwma = 0.9 * e.failEwma + 0.1 * (e.failSum / e.failN); // weighted by how often each kind of call is made
        if (e.failEwma > 0.5) {
          e.open = true;
          e.openUntil = now + CONSTANTS.circuitOpenS;
          say(now, `${from.label}: circuit to ${N[e.to].label} opens; calls fail fast for ${CONSTANTS.circuitOpenS} s.`);
        }
      }
    }

    // autoscaling, once a second
    for (const n of N) {
      if ((n.type !== "service" && n.type !== "worker") || !bool(n, "autoscale")) continue;
      n.scaleAcc += Math.min(n.pressure, 10);
      n.scaleN += 1;
      if ((tick + 1) % ticksPerSecond !== 0) continue;
      const util = n.scaleAcc / n.scaleN;
      n.scaleAcc = n.scaleN = 0;
      const target = num(n, "targetUtil");
      const lo = num(n, "minInstances");
      const hi = num(n, "maxInstances");
      const running = Math.max(n.inst, 1);
      const desired = Math.min(hi, Math.max(lo, Math.ceil((running * util) / target)));
      const pendingN = n.pending.reduce((t, p) => t + p.n, 0);
      if (desired > n.inst + pendingN) {
        const add = desired - n.inst - pendingN;
        n.pending.push({ at: now + num(n, "scaleDelayS"), n: add });
        say(now, `Autoscaler: ${n.label} at ${Math.round(util * 100)}% utilisation; starting ${add} more instance${add > 1 ? "s" : ""} (${num(n, "scaleDelayS")} s to boot).`);
        n.lowSince = -1;
      } else if (desired < n.inst && pendingN === 0) {
        if (n.lowSince < 0) n.lowSince = now;
        else if (now - n.lowSince >= CONSTANTS.scaleDownAfterS) {
          say(now, `Autoscaler: ${n.label} scales in from ${n.inst} to ${desired} instances.`);
          n.inst = desired;
          n.lowSince = -1;
        }
      } else n.lowSince = -1;
    }

    // statistics
    let jobDelayNow = 0;
    for (const n of N) if (n.type === "queue") jobDelayNow = Math.max(jobDelayNow, n.jobDelay);
    sec.orig += orig;
    sec.att += attempts;
    sec.succ += succ;
    sec.err += finalErr;
    sec.rl += finalRl;
    sec.jobDelay = Math.max(sec.jobDelay, jobDelayNow);
    const wScale = attempts / KC;
    for (let i = 0; i < tickVals.length; i++) {
      sec.vals.push(tickVals[i]);
      sec.wts.push(tickW[i] * wScale);
    }
    for (const n of N) {
      n.secPressure = Math.max(n.secPressure, n.pressure);
      if (n.db) n.db.secLag = Math.max(n.db.secLag, n.db.lagS);
      n.secHit += n.hit;
      n.secDrops += n.dropsPerS * dt;
    }
    for (const e of edges) e.rateAcc += e.sync.total() + e.job.total();
    if (measuring) {
      measuredTicks++;
      totOrig += orig;
      totAttempts += attempts;
      totSucc += succ;
      totFinalErr += finalErr;
      totFinalRl += finalRl;
      totTimeouts += attempts * fTO;
      jobDelayMax = Math.max(jobDelayMax, jobDelayNow);
      for (let i = 0; i < tickVals.length; i++) hist.add(tickVals[i], tickW[i] * wScale);
      const scale = attempts > 0 ? 1 : 0;
      if (scale && explained > 0) {
        const fastAmt = fFast * attempts;
        for (const k of ERROR_TYPES) errorsByType[k] += (reasons[k] / explained) * fastAmt;
      }
      errorsByType.timeout += attempts * fTO;
      for (const n of N) {
        n.measured++;
        n.sumPressure += Math.min(n.pressure, 10);
        n.maxPressure = Math.max(n.maxPressure, Math.min(n.pressure, 10));
        if (n.db) n.db.maxLag = Math.max(n.db.maxLag, n.db.lagS);
        n.sumInst += n.inst;
        n.sumHit += n.hit;
        n.drops += n.dropsPerS * dt;
        const backlog = n.type === "queue" ? n.depth : n.stage ? n.stage.backlog : 0;
        n.maxBacklog = Math.max(n.maxBacklog, backlog);
        if (n.type !== "client") {
          for (const c of CLS) {
            const f = n.inSync.c[c] + n.inJob.c[c];
            if (f <= 0) continue;
            let m = 0;
            for (let i = 0; i < K; i++) m += n.lat[c][i];
            n.sumLat += (m / K) * f;
            n.sumLatW += f;
          }
        }
      }
    }
    if ((tick + 1) % ticksPerSecond === 0) {
      const t = Math.round((tick + 1) * dt);
      const nodes: Record<string, NodeSecond> = {};
      for (const n of N) {
        const ns: NodeSecond = { pressure: Math.round(Math.min(n.secPressure, 10) * 1000) / 1000, dropsPerS: Math.round(n.secDrops), down: n.down };
        if (n.type === "service" || n.type === "worker") ns.instances = n.inst;
        if (n.type === "queue") ns.backlog = Math.round(n.depth);
        else if (n.stage) ns.backlog = Math.round(n.stage.backlog);
        if (n.type === "cache" || n.type === "cdn") ns.hitRatio = Math.round((n.secHit / ticksPerSecond) * 1000) / 1000;
        if (n.db && servesFromReplicas(n)) {
          ns.lagS = Math.round(n.db.secLag * 1000) / 1000;
          n.db.secLag = 0;
        }
        nodes[n.id] = ns;
        n.secPressure = 0;
        n.secHit = 0;
        n.secDrops = 0;
      }
      const edgeRates: Record<string, number> = {};
      for (const e of edges) {
        edgeRates[e.e.id] = Math.round(e.rateAcc / ticksPerSecond);
        e.rateAcc = 0;
      }
      seconds.push({
        t,
        offeredRps: Math.round(sec.orig),
        attemptRps: Math.round(sec.att),
        successRps: Math.round(sec.succ),
        errorPct: sec.orig > 0 ? round2((sec.err / sec.orig) * 100) : 0,
        rateLimitedPct: sec.orig > 0 ? round2((sec.rl / sec.orig) * 100) : 0,
        p50Ms: round1(weightedPercentile(sec.vals, sec.wts, 0.5)),
        p99Ms: round1(weightedPercentile(sec.vals, sec.wts, 0.99)),
        jobDelayS: round2(sec.jobDelay),
        nodes,
        edges: edgeRates,
      });
      sec = { orig: 0, att: 0, succ: 0, err: 0, rl: 0, vals: [], wts: [], jobDelay: 0 };
    }
  }

  // ---- summary and costs ----
  const measuredS = Math.max(dt, measuredTicks * dt);
  const nodeSummaries: NodeSummary[] = N.map((n) => {
    const m = Math.max(1, n.measured);
    const avgInst = n.sumInst / m;
    const avgRate = n.sumRate / Math.max(1, totalTicks);
    const s: NodeSummary = {
      id: n.id,
      label: n.label,
      type: n.type,
      maxPressure: round2(n.maxPressure),
      avgPressure: round2(n.sumPressure / m),
      drops: Math.round(n.drops),
      avgLatencyMs: n.type === "client" ? round1(hist.percentile(0.5)) : round1(n.sumLatW > 0 ? (n.sumLat / n.sumLatW) * 1000 : 0),
      costPerMonth: Math.round(nodeCost(n, avgInst, avgRate)),
    };
    if (n.type === "service" || n.type === "worker") s.avgInstances = round1(avgInst);
    if (n.type === "queue" || n.stage) s.maxBacklog = Math.round(n.maxBacklog);
    if (n.type === "cache" || n.type === "cdn") s.avgHitRatio = round2(n.sumHit / m);
    if (n.db && servesFromReplicas(n)) {
      s.maxLagS = round3(n.db.maxLag);
      s.staleReadPct = n.db.reads > 0 ? round3((n.db.stale / n.db.reads) * 100) : 0;
    }
    return s;
  });
  let published = 0;
  let rejected = 0;
  for (const n of N) if (n.type === "queue") {
    published += n.published;
    rejected += n.rejected;
  }
  let dbReads = 0;
  let dbStale = 0;
  for (const n of N) if (n.db) {
    dbReads += n.db.reads;
    dbStale += n.db.stale;
  }
  const summary: Summary = {
    offeredRps: Math.round(totOrig / measuredS),
    successRps: Math.round(totSucc / measuredS),
    p50Ms: round1(hist.percentile(0.5)),
    p95Ms: round1(hist.percentile(0.95)),
    p99Ms: round1(hist.percentile(0.99)),
    errorRatePct: totOrig > 0 ? round3((totFinalErr / totOrig) * 100) : 0,
    rateLimitedPct: totOrig > 0 ? round3((totFinalRl / totOrig) * 100) : 0,
    timeoutPct: totAttempts > 0 ? round3((totTimeouts / totAttempts) * 100) : 0,
    amplification: totOrig > 0 ? round2(totAttempts / totOrig) : 1,
    jobDelayMaxS: round2(jobDelayMax),
    jobLossPct: published > 0 ? round3((rejected / published) * 100) : 0,
    replicaLagMaxS: Math.max(0, ...nodeSummaries.map((n) => n.maxLagS ?? 0)),
    staleReadPct: dbReads > 0 ? round3((dbStale / dbReads) * 100) : 0,
    costPerMonth: nodeSummaries.reduce((t, n) => t + n.costPerMonth, 0),
  };
  for (const k of ERROR_TYPES) errorsByType[k] = Math.round(errorsByType[k]);
  return { summary, seconds, nodes: nodeSummaries, events: log, errorsByType };
}

function nodeCost(n: NS, avgInst: number, avgRate: number): number {
  const p = (k: string) => Number(n.p[k] ?? 0);
  switch (n.type) {
    case "service":
    case "worker":
      return avgInst * PRICES.instance;
    case "loadBalancer":
      return PRICES.loadBalancer;
    case "rateLimiter":
      return PRICES.rateLimiter;
    case "cache":
      return Math.max(1, Math.round(p("nodes"))) * (PRICES.cacheNodeBase + PRICES.cachePerGB * p("memoryGB"));
    case "database": {
      const nodes = Math.max(1, Math.round(p("shards"))) * (1 + Math.max(0, Math.round(p("replicas"))));
      return nodes * PRICES.dbNode * Math.max(1, Math.ceil(p("poolSize") / 100));
    }
    case "queue":
      return PRICES.queueBase + ((avgRate * SECONDS_PER_MONTH) / 1e6) * PRICES.queuePerMillion;
    case "cdn":
      return PRICES.cdnBase + ((avgRate * SECONDS_PER_MONTH) / 1e6) * PRICES.cdnPerMillion;
    case "externalApi":
      return ((avgRate * SECONDS_PER_MONTH) / 1000) * p("costPer1k");
    case "objectStorage":
      return PRICES.objectStorageBase + ((avgRate * SECONDS_PER_MONTH) / 1e6) * PRICES.objectStoragePerMillion;
    default:
      return 0;
  }
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;
const round3 = (x: number) => Math.round(x * 1000) / 1000;

export { COMPONENTS };
