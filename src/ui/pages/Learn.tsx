import { useEffect } from "react";
import { href } from "../../app/router";
import { COMPONENTS, PRICES } from "../../engine/components";
import { METRICS } from "../../engine/grade";
import { CONSTANTS } from "../../engine/sim";
import type { NodeType } from "../../engine/types";
import { PROBLEMS } from "../../problems";
import { Chip } from "../components/Icon";

const ORDER: NodeType[] = ["client", "cdn", "loadBalancer", "rateLimiter", "service", "cache", "database", "queue", "worker", "externalApi", "objectStorage"];

const link = (s: string) => `${href("learn")}?s=${s}`;
const problemsFor = (concept: string) => PROBLEMS.filter((p) => p.concepts.some((c) => c.includes(concept)));

function Practice({ concept }: { concept: string }) {
  const ps = problemsFor(concept);
  if (!ps.length) return null;
  return (
    <p className="small muted">
      Practise:{" "}
      {ps.map((p, i) => (
        <span key={p.id}>
          {i > 0 && ", "}
          <a href={href("p", p.id)}>
            {p.number}. {p.title}
          </a>
        </span>
      ))}
    </p>
  );
}

const SECTIONS: { group: string; items: { id: string; title: string }[] }[] = [
  {
    group: "Using the arena",
    items: [
      { id: "start", title: "How it works" },
      { id: "results", title: "Reading the results" },
    ],
  },
  { group: "Components", items: [{ id: "components", title: "All components" }] },
  {
    group: "Concepts",
    items: [
      { id: "latency", title: "Latency and percentiles" },
      { id: "queueing", title: "Capacity and queueing" },
      { id: "threads", title: "Threads, cores and slow calls" },
      { id: "caching", title: "Caching" },
      { id: "replication", title: "Replicas and failover" },
      { id: "sharding", title: "Sharding and hot keys" },
      { id: "async", title: "Queues and async work" },
      { id: "retries", title: "Retries and backoff" },
      { id: "resilience", title: "Timeouts and circuit breakers" },
      { id: "ratelimit", title: "Rate limiting" },
      { id: "autoscaling", title: "Autoscaling and headroom" },
      { id: "cdn", title: "CDNs and distance" },
    ],
  },
  {
    group: "Under the hood",
    items: [
      { id: "simulator", title: "How the simulator works" },
      { id: "limits", title: "What it does not model" },
      { id: "prices", title: "Prices" },
    ],
  },
];

export function Learn({ section }: { section?: string | null }) {
  useEffect(() => {
    if (!section) return;
    const el = document.getElementById(section);
    if (el) setTimeout(() => el.scrollIntoView({ block: "start" }), 30);
  }, [section]);

  return (
    <div className="page">
      <h1>Learn</h1>
      <p className="muted" style={{ maxWidth: 700 }}>
        Short explanations of the ideas the problems test, with the numbers behind them. Each concept links to problems where you can see it happen.
      </p>
      <div className="learn">
        <nav aria-label="Sections">
          {SECTIONS.map((g) => (
            <div key={g.group} style={{ display: "contents" }}>
              <div className="group">{g.group}</div>
              {g.items.map((i) => (
                <a key={i.id} href={link(i.id)}>
                  {i.title}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <article className="article">
          <section id="start">
            <h2>How it works</h2>
            <p>
              Each problem gives you a system to design: the traffic it receives, facts you cannot change (how long a database query takes, how much CPU a request needs), and targets to meet. You build a design on the canvas, press <b>Run</b>, and the simulator plays a few minutes of traffic through it, including whatever goes wrong in that problem: spikes, failures, slow dependencies.
            </p>
            <ol>
              <li>Add components from the rail beside the canvas (above it on a phone), by clicking or dragging.</li>
              <li>Connect them by dragging from a component's right edge to another's left edge. Requests flow left to right.</li>
              <li>Select a component to change its settings. Settings with a lock are facts of the problem.</li>
              <li>Run, read what happened, change something, run again. Your design is saved in this browser as you go.</li>
            </ol>
            <p>
              How requests move depends on the component. Users, load balancers, rate limiters and CDNs <i>forward</i> each request to one of the components they connect to, splitting traffic evenly. App servers and workers <i>call</i> every component they connect to, one after another, so a request to an app server connected to a cache and a queue goes to both. A connection can carry all requests, only reads or only writes; that is how you send reads to a cache and writes to a queue.
            </p>
          </section>

          <section id="results">
            <h2>Reading the results</h2>
            <table className="param-table">
              <tbody>
                {(Object.keys(METRICS) as (keyof typeof METRICS)[]).map((m) => (
                  <tr key={m}>
                    <td>{METRICS[m].label}</td>
                    <td>{METRICS[m].explain}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              <b>Load</b> on a component is what arrives divided by what it can handle. Below 70% it is comfortable; between 70% and 100% requests start to wait noticeably; above 100% work piles up in its queue, and once the queue is full new requests are refused. After a run, the timeline under the canvas replays it so you can watch each component's load change. The first seconds of each run are warm-up and are not scored.
            </p>
          </section>

          <section id="components">
            <h2>Components</h2>
            {ORDER.map((t) => {
              const c = COMPONENTS[t];
              return (
                <div key={t} id={`c-${t}`} style={{ marginBottom: 22 }}>
                  <h3 className="comp-head">
                    <Chip type={t} size={24} /> {c.label}
                  </h3>
                  <p>{c.explain}</p>
                  <table className="param-table">
                    <tbody>
                      {c.params.map((p) => (
                        <tr key={p.key}>
                          <td>{p.label}</td>
                          <td>
                            {p.help}{" "}
                            <span className="muted">
                              Default {typeof p.default === "boolean" ? (p.default ? "on" : "off") : `${p.default}${p.unit ? ` ${p.unit}` : ""}`}.
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </section>

          <section id="latency">
            <h2>Latency and percentiles</h2>
            <p>
              An average hides the requests people complain about. Percentiles describe the spread: the median (p50) is the typical request, p99 is the slowest 1%. A page that makes 20 backend calls is slowed by the slowest of them, so most users meet your p99 regularly.
            </p>
            <p>
              Latency is the sum of everything on the path: the network to your servers (40 ms round trip by default), waiting in queues, the work itself, and every call made along the way. Service times are not constant; in the simulator, work and query times are random with a long tail, so the p99 of a 10 ms operation is around 46 ms even with no waiting at all.
            </p>
            <p>
              A request that times out counts at the timeout: if users give up after 1 s, a run where many time out has a p99 of exactly 1 s, and those requests also count as errors unless a retry succeeds.
            </p>
            <Practice concept="tail latency" />
          </section>

          <section id="queueing">
            <h2>Capacity and queueing</h2>
            <p>A server that takes S seconds per request can do 1/S requests a second per worker thread or core. That is its capacity. The surprise is how waiting grows as you approach it. For a single server with random arrivals (the M/M/1 queue):</p>
            <div className="formula">average wait = S × ρ / (1 − ρ), where ρ = arrivals ÷ capacity</div>
            <table className="data-table" style={{ maxWidth: 420, marginBottom: 12 }}>
              <thead>
                <tr>
                  <th>Utilisation</th>
                  <th>Average wait (10 ms work)</th>
                </tr>
              </thead>
              <tbody>
                {[0.5, 0.8, 0.9, 0.95, 0.99].map((r) => (
                  <tr key={r}>
                    <td>{Math.round(r * 100)}%</td>
                    <td>{Math.round((10 * r) / (1 - r))} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Many servers sharing one queue (M/M/c) do much better at the same utilisation, which is why big pools can run hotter than small ones; the simulator uses the Erlang C formula for this. Above 100%, no formula saves you: the queue grows by the difference every second until it is full, and then the excess is refused. That is why the targets in this arena are usually met at 60 to 80% utilisation, not 99%.
            </p>
            <Practice concept="capacity" />
          </section>

          <section id="threads">
            <h2>Threads, cores and slow calls</h2>
            <p>Little's law connects throughput, time and concurrency for any stable system:</p>
            <div className="formula">requests in flight = requests per second × seconds each one takes</div>
            <p>
              An app server request holds a thread for its own CPU work <i>and</i> for every downstream call. At 2,000 requests a second and 50 ms per request, 100 threads are busy at any moment. If the database slows from 5 ms to 500 ms, the same traffic needs 1,000 threads, so a slow dependency quietly turns into thread exhaustion upstream.
            </p>
            <p>
              Threads only help while there is CPU to spare. Each simulated instance has {CONSTANTS.coresPerInstance} cores: with 10 ms of CPU per request it can never do more than 400 requests a second, however many threads it has. Work that mostly waits (calling APIs, uploading) needs many threads; work that mostly computes (hashing passwords, resizing images) needs more cores, which here means more instances.
            </p>
            <Practice concept="CPU-bound" />
            <Practice concept="thread pools" />
          </section>

          <section id="caching">
            <h2>Caching</h2>
            <p>
              A cache answers repeated reads from memory in about a millisecond. How many reads it answers (its hit ratio) depends on three things: how much it can hold, how skewed popularity is, and how long items may stay (the TTL). Real traffic is skewed: a few keys get most requests (a Zipf distribution). With skew around 1, caching just the most popular 10% of keys can answer most reads.
            </p>
            <p>
              The simulator computes the hit ratio of an LRU cache with the Che approximation, which is accurate to within a couple of percent of an exact LRU cache (the tests check this). Each key lives on one cache node, so a single very hot key can overload one node while the others idle.
            </p>
            <p>
              When a cache is flushed (a restart or bad deploy), every read goes to the database until popular keys are back. If the database was only able to cope <i>because</i> of the cache, it falls over: a <b>cache stampede</b>. Defences include read replicas sized for a cold cache, request coalescing, a CDN in front, and warming the cache before sending traffic.
            </p>
            <Practice concept="cache" />
          </section>

          <section id="replication">
            <h2>Replicas and failover</h2>
            <p>
              Read replicas are copies of the database that serve reads, multiplying read capacity, and stand by to replace the primary. Writes still go to one primary. When the primary fails, promoting a replica takes time (the failover time); writes fail until it finishes. Reads keep working if they go to replicas. After a promotion you have one replica fewer.
            </p>
            <p>
              Replicas are always a little behind: a write reaches them a few milliseconds after the primary has it, and a read in between returns the old value. The primary makes many writes at once, but a replica replays them only a few at a time (its replay workers), so under heavy writes it can fall minutes behind a primary that looks healthy. That is <b>replication lag</b>; the results show it, with the share of reads that were stale.
            </p>
            <div className="formula">writes a replica can replay per second = replay workers ÷ time to replay one</div>
            <p>
              More replay workers, batched writes or more shards let replicas keep up. Reads that must be current, such as someone's own order just after they placed it, should go to the primary whatever the lag. A cache can keep a stale value from a replica for its whole TTL.
            </p>
            <p>Without a replica, a primary failure means the database is down until it is repaired. Durable queues and well-spaced retries can carry writes through a failover so users never notice.</p>
            <Practice concept="failover" />
          </section>

          <section id="sharding">
            <h2>Sharding and hot keys</h2>
            <p>
              Sharding splits data across several primaries so writes are spread over them. It helps exactly as much as the data is spread: the shard holding the most popular key always gets that key's whole share, plus its slice of everything else. The simulator models this: with a quarter of all writes on one key, adding shards never takes that shard below a quarter of the load.
            </p>
            <p>When one key is the problem, the fixes are different: combine updates before writing them (batching or counters in memory), split the key itself (sub-counters), or cache reads of it.</p>
            <Practice concept="sharding" />
            <Practice concept="hot keys" />
          </section>

          <section id="async">
            <h2>Queues and async work</h2>
            <p>
              If users do not need to wait for some work (sending email, fan-out, resizing images), put it in a queue and answer immediately. Workers take messages at their own pace. A burst then becomes a backlog instead of errors, at the cost of delay; the delay is what “job wait” measures.
            </p>
            <div className="formula">time to clear a backlog = backlog ÷ (worker capacity − arrival rate)</div>
            <p>
              Workers must have more capacity than the <i>average</i> arrival rate, or the backlog grows forever. Failed jobs go back in the queue and are tried again, which makes queues a natural place to ride out failures. Workers can also batch: one database write for 100 messages divides the load on the database by 100.
            </p>
            <Practice concept="queue" />
            <Practice concept="batching" />
          </section>

          <section id="retries">
            <h2>Retries and backoff</h2>
            <p>If failures are independent, retries are powerful: with a 2% failure rate, two retries leave 0.02³, about one request in 125,000, failing.</p>
            <p>
              But when failures come from overload, retries add load to a system that is already over capacity. More requests fail, more are retried, and the system can stay overloaded long after the original spike is gone: a <b>retry storm</b>. The traffic chart shows this as attempts rising well above what users sent. Defences: few retries, exponential backoff with jitter (wait 0.2 s, then 0.4, 0.8…, randomised), not retrying requests refused by a rate limiter, and retry budgets.
            </p>
            <p>Retries are only safe for operations that can be repeated without harm, which for payments and orders means idempotency keys.</p>
            <Practice concept="retries" />
            <Practice concept="backoff" />
          </section>

          <section id="resilience">
            <h2>Timeouts, circuit breakers and graceful degradation</h2>
            <p>
              A <b>call timeout</b> stops a slow dependency from holding a thread forever; the call fails after the timeout instead. A <b>circuit breaker</b> goes further: after most recent calls to a dependency have failed, it stops calling it for a few seconds and fails immediately, which frees threads entirely. Marking a call <b>optional</b> means the request succeeds without it, perhaps showing a page without recommendations.
            </p>
            <p>The three work together: optional says what you can live without, the timeout bounds how long you wait, and the breaker stops you waiting at all while the dependency is broken.</p>
            <Practice concept="circuit" />
          </section>

          <section id="ratelimit">
            <h2>Rate limiting and load shedding</h2>
            <p>
              A rate limiter refuses requests above a set rate with a fast 429 answer, which costs almost nothing, instead of letting them queue and fail slowly. A token bucket refills at the limit and allows short bursts. Set the limit above normal traffic and below what the system behind can handle. The limiter here is global; real systems usually limit per user, API key or IP address, so that one abuser does not lock everyone out.
            </p>
            <Practice concept="rate limiting" />
          </section>

          <section id="autoscaling">
            <h2>Autoscaling and headroom</h2>
            <p>
              Autoscaling adds instances when utilisation rises above a target and removes them when it falls. New instances take time to boot (the scale-up delay), so it handles gradual ramps well and sudden spikes badly. A lower target utilisation keeps more headroom for the minute before help arrives.
            </p>
            <p>The same thinking applies to failures: if a zone outage can take half your machines, each must run below about 50% so the other half can carry the load.</p>
            <Practice concept="autoscaling" />
            <Practice concept="headroom" />
          </section>

          <section id="cdn">
            <h2>CDNs and distance</h2>
            <p>
              Light in fibre takes time: a user on another continent may be 150 ms from your servers, and no amount of server capacity changes that. A CDN keeps copies of cacheable responses at edges close to users ({CONSTANTS.edgeRttMs} ms away here) and answers them there. Only responses that are the same for everyone can be cached this way, so the share of cacheable traffic decides how much it helps.
            </p>
            <Practice concept="CDN" />
          </section>

          <section id="simulator">
            <h2>How the simulator works</h2>
            <p>
              Time advances in steps of {CONSTANTS.dt} s. In each step, traffic flows forward through your design: each component turns what arrives into load on its thread pools, connection pools or cache nodes, decides how much it must refuse, and passes the rest on. Then the simulator works backwards from the last components to the first, drawing sample requests: each sample's latency is built from queueing delay, random work time and samples drawn from whatever the component calls, and it carries the probability that it succeeded. Users' samples give latency percentiles and error rates.
            </p>
            <ul>
              <li>Waiting below capacity follows M/M/c queueing (Erlang C), or M/M/c/K when the queue is short enough to fill by chance. Above capacity, a backlog grows at the excess rate until the queue is full, then requests are refused.</li>
              <li>Cache hit ratios use the Che approximation for LRU caches under Zipf popularity, with TTLs counted from when an item was stored. Only reads that succeed behind the cache fill it, so it warms up slowly behind a struggling database and runs empty behind a dead one.</li>
              <li>The most popular key's share goes to one shard or cache node; the rest is spread evenly.</li>
              <li>Read replicas replay each write in {CONSTANTS.replayCost * 100}% of the time it took to make, {CONSTANTS.replicationMs} ms after the primary has it, as many at a time as they have replay workers. The {CONSTANTS.replayCost * 100}% is an assumption: real databases vary a great deal.</li>
              <li>Users time out and retry with the backoff you set; retries are scheduled into later steps, so retry storms emerge on their own.</li>
              <li>Failovers, instance loss with health checks, slowdowns, autoscaling with boot delays and circuit breakers all happen on the timeline.</li>
              <li>Runs are deterministic: the same design and problem always produce the same numbers, which makes grading fair.</li>
            </ul>
            <p>
              The engine is tested against theory and against exact request-by-request simulations: a single server matches M/M/1 response-time percentiles within 8%, a pool of eight servers matches an exact simulation within 10% at 50% and 85% load, a server with a short queue matches one within 12% up to 99.9% load, the cache model matches an exact LRU cache within 2 percentage points (1 point with a TTL), and overload refuses exactly the excess. Every problem's reference design is checked to pass, and its starting design to fail, on every build.
            </p>
          </section>

          <section id="limits">
            <h2>What it does not model</h2>
            <ul>
              <li>Network partitions, packet loss and multiple regions; distance is a fixed round trip.</li>
              <li>Data consistency beyond replica lag: conflicts, transactions, stale values kept in caches, and writes lost on failover are not simulated (they are good follow-up questions, which is why the problems ask them).</li>
              <li>Per-user rate limits, fairness between customers, and priorities.</li>
              <li>Memory, disk and garbage collection; instances have {CONSTANTS.coresPerInstance} cores and as many threads as you give them.</li>
              <li>Exact cloud pricing: costs are rough and only for comparing designs.</li>
            </ul>
            <p>
              Models are useful because they are simpler than reality. If a result surprises you, the timeline and the component table usually explain it; if they do not, that may be a limit of the model, and the <a href="#/about">source code</a> is open.
            </p>
          </section>

          <section id="prices">
            <h2>Prices</h2>
            <p>Monthly cost is estimated as if the run's traffic continued all month. The prices are simplified on purpose.</p>
            <table className="param-table">
              <tbody>
                <tr>
                  <td>App server or worker</td>
                  <td>${PRICES.instance} per instance (average running count)</td>
                </tr>
                <tr>
                  <td>Load balancer / rate limiter</td>
                  <td>
                    ${PRICES.loadBalancer} / ${PRICES.rateLimiter}
                  </td>
                </tr>
                <tr>
                  <td>Cache</td>
                  <td>
                    ${PRICES.cacheNodeBase} per node + ${PRICES.cachePerGB} per GB
                  </td>
                </tr>
                <tr>
                  <td>Database</td>
                  <td>${PRICES.dbNode} per node (primaries and replicas) per 100 connections</td>
                </tr>
                <tr>
                  <td>Queue</td>
                  <td>
                    ${PRICES.queueBase} + ${PRICES.queuePerMillion} per million messages
                  </td>
                </tr>
                <tr>
                  <td>CDN</td>
                  <td>
                    ${PRICES.cdnBase} + ${PRICES.cdnPerMillion} per million requests
                  </td>
                </tr>
                <tr>
                  <td>Object storage</td>
                  <td>
                    ${PRICES.objectStorageBase} + ${PRICES.objectStoragePerMillion} per million requests
                  </td>
                </tr>
                <tr>
                  <td>External API</td>
                  <td>Its price per 1,000 calls, set by the problem</td>
                </tr>
              </tbody>
            </table>
          </section>
        </article>
      </div>
    </div>
  );
}
