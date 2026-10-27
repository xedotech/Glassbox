// Explain & fact-check one step, or ask about it, using the person's own Claude or Codex.
// It reads only the record around the step and says which claims the actions support.
import { useEffect, useState } from 'preact/hooks';
import { post } from '../api';
import { Icon } from '../icons';

interface Scene { headline?: string; plain?: string; goal?: string; measuring?: string[]; status?: string; result?: string; claims?: { claim: string; verdict: string; evidence: string }[]; watch_for?: string }

export function Explain({ runId, stepId }: { runId: string; stepId: string }) {
  const [scene, setScene] = useState<{ scene: Scene; via: string } | null>(null);
  const [answer, setAnswer] = useState<{ answer: string; via: string } | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setScene(null); setAnswer(null); setErr(null); setQ(''); }, [stepId]);
  const explain = async () => { setBusy('explain'); setErr(null); try { setScene(await post('/api/explain-step', { id: runId, step: stepId })); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); } };
  const ask = async () => { if (!q.trim()) return; setBusy('ask'); setErr(null); try { setAnswer(await post('/api/explain-step', { id: runId, step: stepId, question: q.trim() })); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); } };
  const s = scene && scene.scene;
  return (
    <div class="explain">
      <div class="explain-actions">
        <button class="btn sm" disabled={!!busy} onClick={explain}><Icon name="lens" size={13} />{busy === 'explain' ? 'Explaining…' : 'Explain & fact-check'}</button>
        <span class="muted small">Uses your own Claude or Codex, once per click.</span>
      </div>
      {s ? (
        <div class="scene">
          {s.headline ? <b>{s.headline}</b> : null}
          {s.plain ? <p>{s.plain}</p> : null}
          {s.goal ? <p class="small"><span class="label">Goal</span>{s.goal}</p> : null}
          {s.result ? <p class="small"><span class="label">So far</span>{s.result}</p> : null}
          {s.claims && s.claims.length ? (
            <ul class="claims">{s.claims.map((c) => <li class={`claim claim-${c.verdict}`}><span class="verdict">{c.verdict === 'supported' ? 'Backed up' : c.verdict === 'contradicted' ? 'Contradicted' : 'Not shown'}</span><span>{c.claim}</span>{c.evidence ? <span class="muted small">{c.evidence}</span> : null}</li>)}</ul>
          ) : null}
          {s.watch_for ? <p class="small"><span class="label">Keep an eye on</span>{s.watch_for}</p> : null}
          <p class="muted small">Written by {scene!.via} from the record above. It can be wrong; the record is what happened.</p>
        </div>
      ) : null}
      <div class="ask-row">
        <input class="text-in" value={q} placeholder="Ask about this step…" aria-label="Ask about this step" onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') ask(); }} />
        <button class="btn sm" disabled={!q.trim() || !!busy} onClick={ask}>{busy === 'ask' ? 'Asking…' : 'Ask'}</button>
      </div>
      {answer ? <div class="answer"><p>{answer.answer}</p><p class="muted small">Answered by {answer.via} from the record.</p></div> : null}
      {err ? <p class="notice bad small">{err}</p> : null}
    </div>
  );
}
