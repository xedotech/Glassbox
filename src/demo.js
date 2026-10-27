'use strict';
// A built-in, scripted session so Glassbox can be tried before any agent runs. It is
// written in the same transcript format Claude Code uses and goes through the same parser,
// and it responds to Pause, Step, Block and messages exactly like a real session.
const P = require('./parsers');
const { describeTool } = require('./tools');
const { IS_WIN } = require('./util');

const ID = 'demo';

const NORM_PY = `import torch

class RunningStats:
    """Keeps a running mean and variance of activations."""
    def __init__(self, dim):
        self.n = 0
        self.s1 = torch.zeros(dim)
        self.s2 = torch.zeros(dim)
        self.mean = torch.zeros(dim)
        self.var = torch.ones(dim)

    def update(self, h):
        self.n += h.shape[0]
        self.s1 += h.sum(0)
        self.s2 += (h * h).sum(0)
        self.mean = self.s1 / self.n
        self.var = self.s2 / self.n - self.mean ** 2

def exact_stats(h_seen, step):
    """Recompute mean and variance from every activation seen so far."""
    allh = torch.cat(h_seen[-step:])
    return allh.mean(0), allh.var(0, unbiased=False)`;

const COMPARE_PY = `"""Does the incremental statistics rule match fresh recomputation?"""
import argparse, torch
from norm import RunningStats, exact_stats
from schedules import make_schedule
from data import batch

def build(seed):
    torch.manual_seed(seed)
    return torch.nn.Sequential(torch.nn.Linear(32, 64), torch.nn.ReLU(), torch.nn.Linear(64, 1))

def run(arm, seed, steps):
    model = build(seed)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3)
    sched = make_schedule(opt, warmup=50, total=steps)   # same schedule for both arms
    stats, seen = RunningStats(64), []
    for step in range(1, steps + 1):
        x, y = batch(step)
        h = model[1](model[0](x)); seen.append(h.detach())
        if arm == "rule":
            stats.update(h.detach())                      # incremental rule
            mean, var = stats.mean, stats.var
        else:
            mean, var = exact_stats(seen, step)           # fresh recomputation
        loss = ((model[2]((h - mean) / (var + 1e-5).sqrt()) - y) ** 2).mean()
        opt.zero_grad(); loss.backward(); opt.step(); sched.step()
        if step % 50 == 0:
            gap = (stats.var - exact_stats(seen, step)[1]).abs().max().item() if arm == "rule" else 0.0
            print(f"step {step} | arm={arm} loss={loss.item():.4f} var_gap={gap:.2e}")

if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("--steps", type=int, default=600)
    a = p.parse_args()
    run("rule", seed=0, steps=a.steps)
    run("fresh", seed=1, steps=a.steps)`;

const OLD_UPDATE = `    def update(self, h):
        self.n += h.shape[0]
        self.s1 += h.sum(0)
        self.s2 += (h * h).sum(0)
        self.mean = self.s1 / self.n
        self.var = self.s2 / self.n - self.mean ** 2`;
const NEW_UPDATE = `    def update(self, h):
        b = h.shape[0]
        bmean, bvar = h.mean(0), h.var(0, unbiased=False)
        delta = bmean - self.mean
        tot = self.n + b
        self.mean = self.mean + delta * b / tot          # Welford / Chan update:
        self.m2 = self.m2 + bvar * b + delta ** 2 * self.n * b / tot
        self.n = tot                                      # no large sums to cancel
        self.var = self.m2 / self.n`;

function lossCurve(step, drift) {
  const base = 1.32 * Math.exp(-step / 210) + 0.118 + 0.006 * Math.sin(step / 37);
  return drift && step > 300 ? base + 0.00042 * (step - 300) : base;
}
function runOutput(fixed) {
  const lines = [];
  for (const arm of ['rule', 'fresh']) {
    for (let step = 50; step <= 600; step += 50) {
      const drift = !fixed && arm === 'rule';
      let loss = lossCurve(step, drift) + (arm === 'fresh' ? 0.004 * Math.cos(step / 23) : 0);
      if (fixed && arm === 'rule') loss = lossCurve(step, false) + 0.0004 * Math.sin(step);
      const gap = arm === 'fresh' ? 0 : fixed ? 1.1e-6 + 4e-7 * Math.sin(step) : (step <= 300 ? 3e-4 * (1 + step / 600) : 3e-4 * Math.exp((step - 300) / 70));
      lines.push(`step ${step} | arm=${arm} loss=${loss.toFixed(4)} var_gap=${gap.toExponential(2)}`);
    }
  }
  return lines;
}

const T_QUOTE = 'I’m testing that rule in a small neural-training experiment, comparing it with fresh recomputation under the same update schedule. Both arms train the same 2-layer MLP for 600 steps with identical initialization, and I’ll log the loss plus the gap between the running variance and the exact variance every 50 steps.';

function script(cwd) {
  const sep = IS_WIN ? '\\' : '/';
  const f = (p) => cwd + sep + p.split('/').join(sep);
  return [
    { wait: 300, user: 'Our incremental statistics rule (running mean/variance updated each step) is supposed to match recomputing the statistics from scratch. Check that inside a small training loop and tell me whether it drifts. Fix it if it does.' },
    { wait: 1400, think: 'They want evidence that the incremental statistics rule gives the same numbers as recomputing mean and variance from scratch. First I’ll read how the rule is implemented.' },
    { wait: 900, tool: 'Read', input: { file_path: f('src/norm.py') }, result: NORM_PY.split('\n').map((l, i) => `${String(i + 1).padStart(6)}\u2192${l}`).join('\n'), took: 600 },
    { wait: 700, tool: 'Grep', input: { pattern: 'RunningStats|exact_stats', path: cwd }, result: 'src/norm.py:3:class RunningStats:\nsrc/norm.py:19:def exact_stats(h_seen, step):\nsrc/train.py:41:    stats = RunningStats(cfg.hidden)', took: 400 },
    { wait: 1700, think: T_QUOTE, key: 'quote' },
    { wait: 1500, tool: 'Write', input: { file_path: f('experiments/compare_rule.py'), content: COMPARE_PY }, result: `File created successfully at: ${f('experiments/compare_rule.py')}`, took: 500 },
    { wait: 900, tool: 'Bash', input: { command: 'python experiments/compare_rule.py --steps 600', description: 'Run the 600-step comparison of both arms' }, stream: runOutput(false), every: 430, key: 'run1' },
    { wait: 1500, think: 'The two arms track each other until about step 300. After that the rule arm’s variance drifts: var_gap climbs from about 3e-4 to 2e-2 and its loss stops improving. The one-pass formula var = E[x²] − mean² loses precision as the running sums grow, which is classic catastrophic cancellation. I’ll switch the rule to Welford’s update, which never forms the large sums.', key: 'diagnose' },
    { wait: 1500, tool: 'Edit', input: { file_path: f('src/norm.py'), old_string: OLD_UPDATE, new_string: NEW_UPDATE }, result: `The file ${f('src/norm.py')} has been updated.`, took: 450 },
    { wait: 900, tool: 'Bash', input: { command: 'python experiments/compare_rule.py --steps 600', description: 'Re-run the comparison with the fixed rule' }, stream: runOutput(true), every: 220, key: 'run2' },
    { wait: 1200, think: 'After the fix the variance gap stays around 1e-6 for all 600 steps and the two loss curves overlap.' },
    { wait: 1300, say: 'The incremental rule **did drift**: it matched exact recomputation until roughly step 300, then the variance gap grew to about 2e-2 and training loss stalled. The cause is the one-pass variance formula losing precision as its sums grow.\n\nI replaced it with Welford’s update in `src/norm.py`. On a re-run the gap stays near 1e-6 for all 600 steps and both arms’ losses match.' },
  ];
}

class Demo {
  constructor(app) { this.app = app; this.runId = 0; this.keys = {}; this.started = false; }

  meta() {
    const cwd = IS_WIN ? 'C:\\Users\\you\\projects\\tinynorm' : '~/projects/tinynorm';
    return { cwd, firstPrompt: 'Demo: check whether an incremental statistics rule drifts during training', title: 'Demo — watch an agent run an experiment', model: 'demo', startedAt: Date.now() };
  }

  // Show the demo in the list from the start; it only plays once someone opens it.
  register() {
    const s = this.app.store.addVirtual(ID, 'claude', this.meta());
    s.updatedAt = 0;
  }

  ensure() { if (!this.started) { this.started = true; this.replay(); } }

  replay() {
    const run = ++this.runId;
    this.finished = null;
    const c = this.app.control.ctl(ID);
    for (const p of c.pending.values()) p.resolve({ decision: 'allow' });
    c.queue = []; c.paused = false; c.autoPause = [];
    const meta = this.meta();
    const s = this.app.store.addVirtual(ID, 'claude', meta);
    s.pinTop = false;
    this.keys = {};
    this.app.broadcast('reload', { id: ID });
    this.app.control.changed(ID);
    this.loop(run, s, meta.cwd).catch(() => {});
  }

  alive(run) { return run === this.runId; }
  sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  feed(s, line, extraUpd) {
    line.timestamp = new Date().toISOString();
    const r = P.claudeLine(s.st, line, null);
    this.app.store.pushVirtual(ID, r.add, [...r.upd, ...(extraUpd || [])]);
    return r;
  }
  think(s, text) { return this.feed(s, { type: 'assistant', message: { id: 'm' + Math.random(), role: 'assistant', model: 'demo', content: [{ type: 'thinking', thinking: text }] } }); }

  async gate(run, s, id, name, input) {
    const ctl = this.app.control;
    const title = describeTool(name, input).title;
    const redirect = ctl.undelivered(ID, ['redirect']);
    if (redirect.length) {
      ctl.markDelivered(ID, redirect, 'blocked the next action');
      this.think(s, `The user stopped me before “${title}” and said: “${redirect.map((m) => m.text).join(' / ')}”. I’ll take that into account before going on.`);
      await this.sleep(1200);
      return true;
    }
    const why = ctl.shouldHold(ID, describeTool(name, input).cat);
    if (why) {
      ctl.setLive(ID, { state: 'held', note: `${why === 'auto' ? 'Auto-paused' : 'Paused'} before: ${title}`, tool: null });
      const r = await ctl.hold(ID, 'pretool', { tool_use_id: id, tool_name: name, tool_input: input }, null, why);
      if (!this.alive(run)) return true;
      if (r && r.decision === 'block') {
        ctl.setLive(ID, { state: 'thinking', note: 'You blocked an action', tool: null });
        this.feed(s, { type: 'assistant', message: { id: 'm' + Math.random(), role: 'assistant', model: 'demo', content: [{ type: 'tool_use', id, name, input }] } });
        this.feed(s, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: `Blocked in Glassbox${r.note ? ': ' + r.note : ''}` }] } });
        await this.sleep(900);
        this.think(s, r.note ? `The user blocked that and said: “${r.note}”. Adjusting my approach.` : 'The user blocked that step. I’ll continue without it.');
        await this.sleep(1000);
        return true;
      }
    }
    ctl.setLive(ID, { state: 'tool', tool: { name, title, since: Date.now() }, note: null });
    return false;
  }

  afterTool(s) {
    const ctl = this.app.control;
    const q = ctl.undelivered(ID, ['next']);
    if (q.length) {
      ctl.markDelivered(ID, q, 'after its last action');
      this.think(s, `New message from the user while I work: “${q.map((m) => m.text).join(' / ')}”. Noted — I’ll factor that into the next steps.`);
    }
    ctl.setLive(ID, { state: 'thinking', tool: null, note: null });
  }

  async loop(run, s, cwd) {
    this.app.control.setLive(ID, { state: 'thinking', tool: null, note: 'Demo running' });
    let n = 0;
    for (const step of script(cwd)) {
      await this.sleep(step.wait);
      if (!this.alive(run)) return;
      if (step.user) this.feed(s, { type: 'user', message: { role: 'user', content: step.user } });
      if (step.think) { const r = this.think(s, step.think); if (step.key) this.keys[r.add[0].id] = step.key; }
      if (step.say) this.feed(s, { type: 'assistant', message: { id: 'm' + Math.random(), role: 'assistant', model: 'demo', content: [{ type: 'text', text: step.say }] } });
      if (step.tool) {
        const id = `toolu_demo_${run}_${++n}`;
        if (await this.gate(run, s, id, step.tool, step.input)) { if (!this.alive(run)) return; continue; }
        const r = this.feed(s, { type: 'assistant', message: { id: 'm' + Math.random(), role: 'assistant', model: 'demo', content: [{ type: 'tool_use', id, name: step.tool, input: step.input }] } });
        const ev = r.add[0];
        if (step.key) this.keys[ev.id] = step.key;
        if (step.stream) {
          const shown = [];
          for (const line of step.stream) {
            await this.sleep(step.every);
            if (!this.alive(run)) return;
            shown.push(line);
            ev.output = shown.join('\n');
            this.app.store.pushVirtual(ID, [], [ev]);
          }
          await this.sleep(300);
          this.feed(s, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: shown.join('\n') }] }, toolUseResult: { stdout: shown.join('\n'), stderr: '' } });
        } else {
          await this.sleep(step.took || 500);
          if (!this.alive(run)) return;
          this.feed(s, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: step.result }] } });
        }
        this.afterTool(s);
      }
    }
    const ctl = this.app.control;
    const left = ctl.undelivered(ID, ['next', 'redirect']);
    if (left.length) {
      ctl.markDelivered(ID, left, 'kept it going before it stopped');
      await this.sleep(800);
      this.think(s, `Before finishing, the user asked: “${left.map((m) => m.text).join(' / ')}”. In this demo I can only acknowledge it — a real agent would act on it now.`);
    }
    ctl.setLive(ID, { state: 'idle', tool: null, note: 'Demo finished — replay it any time' });
    this.finished = run;
  }

  // After the script ends, a message is answered the way a real agent's next turn would start.
  async onMessage() {
    if (this.finished !== this.runId) return;
    const s = this.app.store.sessions.get(ID);
    const ctl = this.app.control;
    const q = ctl.undelivered(ID, ['next', 'redirect']);
    if (!q.length || !s) return;
    ctl.markDelivered(ID, q, 'started a new turn');
    ctl.setLive(ID, { state: 'thinking', tool: null, note: 'Reading your message' });
    await this.sleep(900);
    this.feed(s, { type: 'user', message: { role: 'user', content: q.map((m) => m.text).join('\n') } });
    await this.sleep(1300);
    this.think(s, `The user says: “${q.map((m) => m.text).join(' / ')}”. This is the scripted demo, so I can only acknowledge it — a real agent would now act on it, and you would watch each step here.`);
    ctl.setLive(ID, { state: 'idle', tool: null, note: 'Demo finished — replay it any time' });
  }

  explain(eventId, question) {
    if (question) return null;
    const key = this.keys[eventId];
    const s = this.app.store.sessions.get(ID);
    const run1 = s && s.events.find((e) => this.keys[e.id] === 'run1');
    const done = run1 && run1.status !== 'running';
    if (key === 'quote' || key === 'run1') {
      return {
        via: 'Glassbox demo',
        scene: {
          kind: 'experiment',
          headline: 'Does the shortcut rule match exact recomputation?',
          plain: 'The agent built a small, controlled test. It trains the same tiny neural network twice: once with the shortcut rule that updates the running mean and variance step by step, and once recomputing them exactly from all the data seen so far. If the rule is correct, both runs should behave the same.',
          goal: 'Find out whether the incremental statistics rule drifts away from the exact values during training.',
          parts: [
            { name: 'Incremental rule', role: 'Arm A · being tested', detail: 'RunningStats.update() keeps running sums and updates them each step' },
            { name: 'Fresh recomputation', role: 'Arm B · reference', detail: 'exact_stats() recomputes mean and variance from every activation so far' },
            { name: 'Tiny 2-layer network', role: 'Test bed', detail: 'Linear 32→64 → ReLU → Linear 64→1, AdamW, 600 steps' },
          ],
          held_constant: ['Learning-rate schedule (make_schedule, warmup 50)', 'Network shape', '600 training steps', 'Training data (batch(step))'],
          measuring: ['Training loss every 50 steps', 'var_gap — the biggest difference between the running and the exact variance'],
          status: done ? 'finished' : 'running',
          result: done ? 'Both arms match until about step 300. After that the rule’s variance drifts (gap up to about 2e-2) and its loss stops improving.' : '',
          claims: [
            { claim: 'A small neural-training experiment', verdict: 'supported', evidence: 'compare_rule.py builds a 2-layer network (32→64→1) and trains it for 600 steps' },
            { claim: 'Compared with fresh recomputation', verdict: 'supported', evidence: 'the "fresh" arm calls exact_stats(seen, step) instead of stats.update(h)' },
            { claim: 'Same update schedule for both arms', verdict: 'supported', evidence: 'both arms call make_schedule(opt, warmup=50, total=steps)' },
            { claim: 'Identical initialization', verdict: 'contradicted', evidence: 'run("rule", seed=0) but run("fresh", seed=1) — the arms start from different random weights' },
            { claim: 'Logs loss and the variance gap every 50 steps', verdict: 'supported', evidence: 'print(...) inside if step % 50 == 0' },
          ],
          watch_for: 'The two arms use different seeds, so small loss differences could come from their starting weights rather than the rule. The variance gap is the cleaner signal.',
        },
      };
    }
    if (key === 'diagnose') {
      return {
        via: 'Glassbox demo',
        scene: {
          kind: 'debugging', headline: 'Variance drifts after step 300 — switching formulas',
          plain: 'The agent read the experiment’s numbers and saw the two runs split apart halfway through. It blames the way the shortcut rule computes variance and plans to replace that formula with a more numerically stable one.',
          goal: 'Explain the drift and remove it.',
          parts: [{ name: 'var = E[x²] − mean²', role: 'Suspected cause', detail: 'subtracts two large, nearly equal numbers' }, { name: 'Welford update', role: 'Proposed fix', detail: 'updates mean and spread without large sums' }],
          held_constant: [], measuring: ['var_gap after the fix'], status: 'running', result: '',
          claims: [
            { claim: 'The arms track each other until about step 300', verdict: 'supported', evidence: 'rule and fresh losses are within 0.01 through step 300' },
            { claim: 'var_gap climbs from about 3e-4 to 2e-2', verdict: 'supported', evidence: 'step 50: var_gap=3.25e-04 … step 600: var_gap≈2.2e-02' },
            { claim: 'The cause is catastrophic cancellation', verdict: 'unverified', evidence: 'consistent with the growth pattern, but nothing has isolated it yet — the re-run will test it' },
          ],
          watch_for: 'Whether the gap actually drops after the fix, and whether the seeds still differ in the re-run.',
        },
      };
    }
    return null;
  }
}

module.exports = { Demo, DEMO_ID: ID };
