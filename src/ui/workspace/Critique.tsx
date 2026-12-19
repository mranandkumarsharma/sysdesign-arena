import { useRef, useState } from "react";
import { askGemini, buildPrompt, type CritiqueInput } from "../../app/critique";
import { ai } from "../../app/storage";
import { Icon } from "../components/Icon";
import { Markdown } from "../components/Markdown";

export function Critique({ input }: { input: CritiqueInput }) {
  const saved = ai.get();
  const [key, setKey] = useState(saved.key);
  const [model, setModel] = useState(saved.model);
  const [remember, setRemember] = useState(saved.remember);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [answer, setAnswer] = useState("");
  const [showPrompt, setShowPrompt] = useState(false);
  const abort = useRef<AbortController | null>(null);

  async function go() {
    if (!key.trim()) {
      setError("Paste your Gemini API key first.");
      return;
    }
    ai.set({ key: key.trim(), model: model.trim(), remember });
    setBusy(true);
    setError("");
    setAnswer("");
    abort.current = new AbortController();
    try {
      setAnswer(await askGemini(buildPrompt(input), key, model, abort.current.signal));
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>
        <Icon name="spark" /> AI interviewer review <span className="muted small">(optional)</span>
      </h2>
      <div className="card critique">
        {answer ? (
          <>
            <Markdown text={answer} />
            <div className="row-gap" style={{ marginTop: 8 }}>
              <button className="btn" onClick={go} disabled={busy}>
                Ask again
              </button>
              <span className="muted small">Written by {model}; it can be wrong. The numbers above come from the simulator.</span>
            </div>
          </>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 0 }}>
              Get an interviewer-style review of this run from Google's Gemini, using your own free API key (from Google AI Studio). Your key and this design go straight from your browser to Google; SysDesign Arena has no server and never sees them.
            </p>
            <div className="grid2">
              <div className="field">
                <label htmlFor="ai-key">Gemini API key</label>
                <input id="ai-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="AIza…" />
              </div>
              <div className="field">
                <label htmlFor="ai-model">Model</label>
                <input id="ai-model" type="text" value={model} onChange={(e) => setModel(e.target.value)} />
              </div>
            </div>
            <div className="row-gap">
              <label className="switch">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                Remember the key in this browser
              </label>
              <button className="btn primary" onClick={go} disabled={busy}>
                {busy ? <span className="spinner" /> : <Icon name="spark" />} {busy ? "Reviewing…" : "Review my design"}
              </button>
              {busy && (
                <button className="btn ghost" onClick={() => abort.current?.abort()}>
                  Cancel
                </button>
              )}
              <button className="btn ghost" onClick={() => setShowPrompt(!showPrompt)}>
                {showPrompt ? "Hide" : "See"} what is sent
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="small" role="alert" style={{ color: "var(--critical-ink)", marginTop: 10 }}>
            {error}
          </p>
        )}
        {showPrompt && <pre className="formula" style={{ whiteSpace: "pre-wrap", maxHeight: 320 }}>{buildPrompt(input)}</pre>}
      </div>
    </>
  );
}
