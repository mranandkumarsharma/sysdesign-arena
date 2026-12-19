import { href } from "../../app/router";
import { progress } from "../../app/storage";
import { PROBLEMS } from "../../problems";
import { ProblemCard } from "./Problems";

/** A static picture of a design mid-run: one healthy path, one overloaded database. */
function HeroArt() {
  const box = (x: number, y: number, label: string, sub: string, color: string, load: number, status: string) => (
    <g transform={`translate(${x},${y})`}>
      <rect width="150" height="74" rx="10" fill="var(--surface)" stroke={status} strokeWidth="2" />
      <rect x="10" y="10" width="24" height="24" rx="6" fill={color} />
      <text x="42" y="22" fontSize="12.5" fontWeight="650" fill="var(--ink)">
        {label}
      </text>
      <text x="42" y="36" fontSize="10.5" fill="var(--ink-3)">
        {sub}
      </text>
      <rect x="10" y="52" width="130" height="6" rx="3" fill="var(--surface-3)" />
      <rect x="10" y="52" width={Math.min(130, 130 * load)} height="6" rx="3" fill={status} />
    </g>
  );
  return (
    <svg viewBox="0 0 560 330" role="img" aria-label="A design being simulated: users, a load balancer, app servers and a cache are healthy; the database is overloaded.">
      <g stroke="var(--ink-3)" strokeWidth="2" fill="none">
        <path d="M118 165 C140 165 140 165 160 165" />
        <path d="M310 165 C330 165 330 90 350 90" />
        <path d="M310 165 C330 165 330 240 350 240" strokeDasharray="7 5" />
        <path d="M235 202 L235 240" />
      </g>
      <g transform="translate(14,128)">
        <rect width="104" height="74" rx="10" fill="var(--surface)" stroke="var(--line-strong)" />
        <rect x="10" y="10" width="24" height="24" rx="6" fill="var(--cat-client)" />
        <text x="42" y="26" fontSize="12.5" fontWeight="650" fill="var(--ink)">
          Users
        </text>
        <text x="10" y="58" fontSize="10.5" fill="var(--ink-3)">
          18k req/s
        </text>
      </g>
      {box(160, 128, "App server", "13 × 50 threads", "var(--cat-compute)", 0.68, "var(--good)")}
      {box(350, 53, "Cache", "4 GB · 95% hits", "var(--cat-cache)", 0.2, "var(--good)")}
      {box(350, 203, "Queue", "12k waiting", "var(--cat-async)", 0.85, "var(--warning)")}
      <text x="318" y="222" fontSize="11" fill="var(--ink-2)">
        async
      </text>
      <g transform="translate(160,240)">
        <rect width="150" height="74" rx="10" fill="var(--surface)" stroke="var(--critical)" strokeWidth="2" />
        <rect x="10" y="10" width="24" height="24" rx="6" fill="var(--cat-data)" />
        <text x="42" y="22" fontSize="12.5" fontWeight="650" fill="var(--ink)">
          Database
        </text>
        <text x="42" y="36" fontSize="10.5" fill="var(--critical-ink)" fontWeight="650">
          Overloaded · 140%
        </text>
        <rect x="10" y="52" width="130" height="6" rx="3" fill="var(--critical)" />
      </g>
      <g transform="translate(14,20)">
        <text fontSize="12" fill="var(--ink-2)" fontWeight="600">
          p99 latency
        </text>
        <path d="M0 52 L40 50 L80 51 L110 49 L130 20 L150 8 L170 14 L200 44 L240 48" stroke="var(--s2)" strokeWidth="2" fill="none" />
        <path d="M0 58 L240 58" stroke="var(--axis)" strokeWidth="1" />
        <path d="M120 10 L120 58" stroke="var(--ink-3)" strokeDasharray="2 3" />
        <text x="124" y="70" fontSize="10" fill="var(--ink-3)">
          primary fails
        </text>
      </g>
    </svg>
  );
}

export function Home() {
  const all = progress.all();
  const solved = PROBLEMS.filter((p) => all[p.id]?.solved).length;
  const next = PROBLEMS.find((p) => !all[p.id]?.solved) ?? PROBLEMS[0];
  return (
    <div className="page">
      <section className="hero">
        <div>
          <h1>
            Learn system design by watching your designs <em>break</em>.
          </h1>
          <p className="lead">
            Drag components onto a canvas, send real traffic through them, and see where they fail: queues fill, caches go cold, databases fail over, retries pile up. Then get graded on latency, errors and cost, like a real interview.
          </p>
          <div className="ctas">
            <a className="btn primary big" href={href("p", next.id)}>
              {solved ? `Continue: ${next.number}. ${next.title}` : "Start with problem 1"}
            </a>
            <a className="btn big" href={href("sandbox")}>
              Open the sandbox
            </a>
          </div>
          <p className="muted small" style={{ marginTop: 12 }}>
            Free. No account. Runs entirely in your browser.
            {solved > 0 && ` You have solved ${solved} of ${PROBLEMS.length}.`}
          </p>
        </div>
        <div className="card hero-art">
          <HeroArt />
        </div>
      </section>

      <div className="steps">
        <div className="card step">
          <div className="num">1</div>
          <h3>Build</h3>
          <p className="muted">Load balancers, app servers, caches, databases with replicas and shards, queues, workers, CDNs, rate limiters. Each has the settings that matter: threads, connections, memory, TTLs, timeouts.</p>
        </div>
        <div className="card step">
          <div className="num">2</div>
          <h3>Run</h3>
          <p className="muted">Traffic flows through your design second by second, with spikes, failures and retries. Replay the run and watch each component's load turn from green to red.</p>
        </div>
        <div className="card step">
          <div className="num">3</div>
          <h3>Get graded</h3>
          <p className="muted">Each problem has targets: p99 latency, error rate, cost, how long jobs wait. You see which you met, what broke first and why, and what an interviewer would ask next.</p>
        </div>
      </div>

      <h2 className="section-title">What the simulator models</h2>
      <ul className="feature-list">
        <li>Queueing delay that explodes near capacity, from queueing theory, checked against an exact simulation.</li>
        <li>Thread and connection pools: a slow database ties up app-server threads.</li>
        <li>Caches whose hit ratio depends on memory, key popularity and TTL, and that go cold when flushed.</li>
        <li>Hot keys: the most popular key always lands on one shard or cache node.</li>
        <li>Timeouts, retries with or without backoff, and the retry storms they cause.</li>
        <li>Primary failure and replica promotion, instance loss and health checks.</li>
        <li>Queues and workers, backlogs, batching, autoscaling that takes time to boot.</li>
        <li>Circuit breakers, optional calls, rate limiters, CDNs and network distance.</li>
      </ul>
      <p className="muted small">
        It is a model, not a copy of production: <a href={href("learn") + "?s=simulator"}>here is exactly what it does and does not simulate</a>.
      </p>

      <h2 className="section-title">Start here</h2>
      <div className="problem-grid">
        {PROBLEMS.slice(0, 6).map((p) => (
          <ProblemCard key={p.id} p={p} />
        ))}
      </div>
      <p style={{ marginTop: 16 }}>
        <a className="btn" href={href("problems")}>
          All {PROBLEMS.length} problems →
        </a>
      </p>
    </div>
  );
}
