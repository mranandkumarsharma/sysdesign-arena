// How far a database's replicas are behind its primary, and how often a read
// from one returns an old value.
//
// The primary commits many writes at once. A replica receives them a moment
// later and replays them in order, only a few at a time, so it can fall behind
// a primary that is itself comfortable. Replaying a write is cheaper than
// making it: there is no client, no lock to wait for, no separate commit.

import { zipfBuckets } from "./cacheModel";
import { erlangC } from "./queueing";

/** The replicas of one shard. They all replay the same writes, so they are equally far behind. */
export class ReplicaLag {
  /** Writes received by the end of each step, counted from the start. */
  private readonly received: number[] = [];
  private total = 0;
  private replayed = 0;
  private head = 0;
  /** Age of the newest write a reader can see. */
  behindS = 0;
  /** Writes the primary has and the replica does not. */
  missing = 0;

  constructor(
    private readonly appliers: number,
    private readonly shipS: number,
    private readonly dt: number,
  ) {}

  /** Advance one step with `writes` a second reaching this shard, each taking `replayS` to replay. */
  step(writes: number, replayS: number): void {
    const { dt } = this;
    const capacity = this.appliers / replayS;
    this.total += writes * dt;
    this.received.push(this.total);
    this.replayed = Math.min(this.total, this.replayed + capacity * dt);
    const backlog = this.total - this.replayed;
    const now = this.received.length * dt;
    let age = 0;
    if (backlog > 1e-9) {
      while (this.received[this.head] < this.replayed) this.head++;
      const from = this.head > 0 ? this.received[this.head - 1] : 0;
      age = now - (this.head + (this.replayed - from) / (this.received[this.head] - from)) * dt;
    }
    // Writes also wait because they arrive unevenly. Near full load that wait builds up slowly,
    // like a random walk, so it cannot be longer than the time so far allows.
    let uneven = 0;
    if (writes > 0 && (backlog <= 1e-9 || writes >= capacity)) {
      const steady = writes < capacity ? erlangC(this.appliers, writes * replayS) / (capacity - writes) : 1 / (writes - capacity);
      uneven = Math.min(steady, Math.sqrt((4 * writes * now) / Math.PI) / capacity);
    }
    const transit = this.shipS + replayS + uneven;
    this.behindS = writes > 0 || backlog > 1e-9 ? age + transit : 0;
    this.missing = backlog + writes * transit;
  }
}

/**
 * Share of replica reads that return an old value: the item has a write the
 * replica has not replayed. The most popular item sits on the "hot" shard and
 * the others are spread evenly, as everywhere in the engine.
 */
export function staleShare(o: {
  keys: number;
  /** Skew of writes over keys; the most written item is taken to be the most read one too. */
  writeSkew: number;
  /** Reads of each popularity group (see zipfBuckets). */
  reads: ArrayLike<number>;
  shards: number;
  /** Share of the writes that go to the hot shard. */
  hotWriteShare: number;
  /** Unreplayed writes on the hot shard, or null when it does not serve reads from replicas. */
  hot: number | null;
  /** Unreplayed writes on all other shards together. */
  rest: number | null;
}): number {
  const buckets = zipfBuckets(o.keys, o.writeSkew);
  const hot = o.hot === null ? 0 : o.hot / Math.max(1e-12, o.hotWriteShare);
  const rest = o.rest === null || o.shards <= 1 ? 0 : o.rest / Math.max(1e-12, 1 - o.hotWriteShare);
  let stale = 0;
  let all = 0;
  for (let i = 0; i < buckets.length; i++) {
    const r = o.reads[i];
    if (!(r > 0)) continue;
    const onHot = i === 0 ? 1 : 1 / o.shards;
    all += r;
    stale += r * (onHot * -Math.expm1(-buckets[i].p * hot) + (1 - onHot) * -Math.expm1(-buckets[i].p * rest));
  }
  return all > 0 ? stale / all : 0;
}
