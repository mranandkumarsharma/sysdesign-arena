import { href } from "../../app/router";
import { progress } from "../../app/storage";
import { REPO_URL } from "../App";

export function About() {
  return (
    <div className="page article">
      <h1>About SysDesign Arena</h1>
      <p>
        System design is usually learned by reading and drawing boxes. You rarely get to see a design fail: the queue that fills, the cache that goes cold, the retry storm after a short outage. SysDesign Arena lets you build a design, run traffic through it, and see what happens, with graded problems modelled on common interview questions.
      </p>
      <h2>Privacy</h2>
      <ul>
        <li>Everything runs in your browser. There is no server, no account and no analytics.</li>
        <li>Your designs and progress are stored in this browser's local storage. Clearing site data removes them.</li>
        <li>Shared links contain the design itself, compressed. Anyone with a link can see that design.</li>
        <li>
          The optional AI review sends your design and run summary, with your own Gemini API key, directly from your browser to Google. The key is stored only if you tick “Remember”. See <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">Google's terms</a> for how they handle requests.
        </li>
      </ul>
      <h2>Open source</h2>
      <p>
        The simulator, problems and site are open source under the MIT licence: <a href={REPO_URL}>{REPO_URL.replace("https://", "")}</a>. The canvas uses React Flow (MIT). <a href={`${href("learn")}?s=simulator`}>How the simulator works</a> describes the model and how it is tested.
      </p>
      <h2>Reset</h2>
      <p>
        <button
          className="btn danger"
          onClick={() => {
            if (!confirm("Forget all solved problems and stars in this browser? Saved designs are kept.")) return;
            progress.reset();
            location.hash = "#/problems";
          }}
        >
          Reset my progress
        </button>
      </p>
    </div>
  );
}
