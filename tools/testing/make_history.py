"""Sample history for the recording: realistic Claude Code and Codex session logs,
written in the formats those tools use, with Windows paths and recent timestamps."""
import json, os, sys, time, uuid, datetime, math

ROOT = sys.argv[1]
CLAUDE = os.path.join(ROOT, '.claude', 'projects')
CODEX = os.path.join(ROOT, '.codex', 'sessions')
NOW = time.time()


def iso(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'


class Claude:
    def __init__(self, cwd, end_ago_min, span_min, branch='main', model='claude-opus-5-5'):
        self.cwd, self.branch, self.model = cwd, branch, model
        self.sid = str(uuid.uuid4())
        self.t_end = NOW - end_ago_min * 60
        self.t = self.t_end - span_min * 60
        self.lines, self.sub = [], {}
        self.n = 0

    def _add(self, o, dt, agent=None):
        self.t += dt
        o.update({'timestamp': iso(self.t), 'sessionId': self.sid, 'cwd': self.cwd, 'uuid': str(uuid.uuid4()), 'gitBranch': self.branch})
        if agent:
            o['isSidechain'] = True; o['agentId'] = agent
            self.sub.setdefault(agent, []).append(o)
        else:
            self.lines.append(o)

    def user(self, text, dt=2, agent=None):
        self._add({'type': 'user', 'message': {'role': 'user', 'content': text}}, dt, agent)

    def think(self, text, dt=4, agent=None):
        self.n += 1
        self._add({'type': 'assistant', 'message': {'id': f'msg_{self.n}', 'model': self.model, 'role': 'assistant', 'content': [{'type': 'thinking', 'thinking': text}],
                                                   'usage': {'input_tokens': 900 + 37 * self.n, 'cache_read_input_tokens': 21000 + 800 * self.n, 'output_tokens': 140 + 11 * self.n}}}, dt, agent)

    def say(self, text, dt=3, agent=None):
        self.n += 1
        self._add({'type': 'assistant', 'message': {'id': f'msg_{self.n}', 'model': self.model, 'role': 'assistant', 'content': [{'type': 'text', 'text': text}]}}, dt, agent)

    def tool(self, name, inp, result, dt=3, took=2, err=False, tur=None, agent=None):
        self.n += 1
        tid = f'toolu_{uuid.uuid4().hex[:20]}'
        self._add({'type': 'assistant', 'message': {'id': f'msg_{self.n}', 'model': self.model, 'role': 'assistant', 'content': [{'type': 'tool_use', 'id': tid, 'name': name, 'input': inp}]}}, dt, agent)
        o = {'type': 'user', 'message': {'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': tid, 'content': result, 'is_error': err}]}}
        if tur is not None: o['toolUseResult'] = tur
        self._add(o, took, agent)
        return tid

    def bash(self, cmd, desc, out, err=False, **k):
        return self.tool('Bash', {'command': cmd, 'description': desc}, out, err=err, tur={'stdout': out, 'stderr': '', 'interrupted': False}, **k)

    def edit(self, rel, old, new, start=10, **k):
        fp = self.cwd + '\\' + rel
        lines = [' ' + l for l in []] + ['-' + l for l in old.split('\n')] + ['+' + l for l in new.split('\n')]
        return self.tool('Edit', {'file_path': fp, 'old_string': old, 'new_string': new}, f'The file {fp} has been updated.',
                         tur={'filePath': fp, 'structuredPatch': [{'oldStart': start, 'oldLines': old.count('\n') + 1, 'newStart': start, 'newLines': new.count('\n') + 1, 'lines': lines}]}, **k)

    def write(self, rel, content, **k):
        fp = self.cwd + '\\' + rel
        return self.tool('Write', {'file_path': fp, 'content': content}, f'File created successfully at: {fp}', **k)

    def read(self, rel, content='', **k):
        fp = self.cwd + '\\' + rel
        body = '\n'.join(f'{i + 1:>6}\u2192{l}' for i, l in enumerate(content.split('\n')))
        return self.tool('Read', {'file_path': fp}, body, tur={'type': 'text', 'file': {'filePath': fp, 'numLines': content.count('\n') + 1}}, **k)

    def save(self):
        d = os.path.join(CLAUDE, self.cwd.replace(':', '-').replace('\\', '-').replace(' ', '-'))
        os.makedirs(d, exist_ok=True)
        f = os.path.join(d, self.sid + '.jsonl')
        with open(f, 'w') as fh:
            for o in self.lines: fh.write(json.dumps(o) + '\n')
        os.utime(f, (self.t, self.t))
        for agent, lines in self.sub.items():
            sd = os.path.join(d, self.sid, 'subagents'); os.makedirs(sd, exist_ok=True)
            sf = os.path.join(sd, f'agent-{agent}.jsonl')
            with open(sf, 'w') as fh:
                for o in lines: fh.write(json.dumps(o) + '\n')
            os.utime(sf, (self.t, self.t))
        return f


def codex(cwd, end_ago_min, items, model='gpt-5.5-codex'):
    cid = str(uuid.uuid4())
    t = NOW - end_ago_min * 60 - 40 * len(items) - 400
    day = datetime.datetime.fromtimestamp(t)
    d = os.path.join(CODEX, day.strftime('%Y'), day.strftime('%m'), day.strftime('%d'))
    os.makedirs(d, exist_ok=True)
    f = os.path.join(d, f"rollout-{day.strftime('%Y-%m-%dT%H-%M-%S')}-{cid}.jsonl")
    rows = [{'type': 'session_meta', 'payload': {'id': cid, 'timestamp': iso(t), 'cwd': cwd, 'cli_version': '0.61.0', 'git': {'branch': 'main'}}},
            {'type': 'turn_context', 'payload': {'model': model, 'cwd': cwd}},
            {'type': 'response_item', 'payload': {'type': 'message', 'role': 'user', 'content': [{'type': 'input_text', 'text': f'<environment_context>\n  <cwd>{cwd}</cwd>\n</environment_context>'}]}}] + items
    tt = t
    with open(f, 'w') as fh:
        for o in rows:
            p = o.get('payload', {})
            tt += 31 if p.get('type') == 'function_call_output' and 'train.py' not in json.dumps(p) else 4
            if p.get('type') == 'function_call_output' and p.get('call_id') == 'c1': tt += 380
            o['timestamp'] = iso(tt)
            fh.write(json.dumps(o) + '\n')
    os.utime(f, (tt, tt))
    return f


def fn(name, args, call):
    return {'type': 'response_item', 'payload': {'type': 'function_call', 'name': name, 'arguments': json.dumps(args), 'call_id': call}}


def fout(call, out, code=0, secs=2.1):
    return {'type': 'response_item', 'payload': {'type': 'function_call_output', 'call_id': call, 'output': json.dumps({'output': out, 'metadata': {'exit_code': code, 'duration_seconds': secs}})}}


def reason(text):
    return {'type': 'response_item', 'payload': {'type': 'reasoning', 'summary': [{'type': 'summary_text', 'text': text}], 'encrypted_content': 'x'}}


def umsg(text):
    return {'type': 'event_msg', 'payload': {'type': 'user_message', 'message': text, 'kind': 'plain'}}


def amsg(text):
    return {'type': 'response_item', 'payload': {'type': 'message', 'role': 'assistant', 'content': [{'type': 'output_text', 'text': text}]}}


U = 'C:\\Users\\ada\\projects\\'

# ---------- 1. weather-app: a feature build with a helper agent (35 min ago) ----------
s = Claude(U + 'weather-app', 35, 14, branch='feat/forecast')
s.user('Add a 7-day forecast view to the weather app. Use the Open-Meteo API we already call for today, show highs/lows and an icon per day, and make sure the tests pass.')
s.think('I need to see how today\'s weather is fetched and rendered first, then extend the API call with daily fields. The forecast view should reuse the existing icon mapping.')
s.tool('TodoWrite', {'todos': [{'content': 'Read current weather fetch + UI', 'status': 'in_progress'}, {'content': 'Extend API call with daily highs/lows', 'status': 'pending'}, {'content': 'Build ForecastList component', 'status': 'pending'}, {'content': 'Add tests and run the suite', 'status': 'pending'}]}, 'Todos have been modified successfully.')
s.read('src\\api\\weather.ts', 'export async function getToday(lat: number, lon: number) {\n  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`\n  const res = await fetch(url)\n  return (await res.json()).current\n}')
s.read('src\\components\\Today.tsx', 'import { iconFor } from "../icons"\nexport function Today({ data }) {\n  return <div className="today">{iconFor(data.weather_code)} {Math.round(data.temperature_2m)}°</div>\n}')
s.tool('Grep', {'pattern': 'iconFor', 'path': U + 'weather-app\\src'}, 'src\\icons.ts:3:export function iconFor(code: number) {\nsrc\\components\\Today.tsx:1:import { iconFor } from "../icons"')
t_before = s.t
s.tool('Agent', {'subagent_type': 'Explore', 'description': 'Check Open-Meteo daily fields', 'prompt': 'Find which Open-Meteo forecast parameters give daily max/min temperature and a daily weather code, and how many days the free API returns by default.'},
       'daily=temperature_2m_max,temperature_2m_min,weather_code; 7 days by default; add timezone=auto so days line up with the user\'s local date.', took=15,
       tur={'agentId': 'f3a1', 'totalDurationMs': 13800, 'totalTokens': 18200, 'totalToolUseCount': 2, 'status': 'completed'})
t_after = s.t
s.t = t_before + 3
s.user('Find which Open-Meteo forecast parameters give daily max/min temperature and a daily weather code, and how many days the free API returns by default.', dt=1, agent='f3a1')
s.think('I\'ll read the Open-Meteo docs page for the forecast endpoint and look for the daily variables.', dt=1, agent='f3a1')
s.tool('WebFetch', {'url': 'https://open-meteo.com/en/docs', 'prompt': 'daily variables and default forecast_days'}, 'Daily weather variables include temperature_2m_max, temperature_2m_min, weather_code. forecast_days defaults to 7. https://open-meteo.com/en/docs', dt=1, took=5, agent='f3a1')
s.tool('Grep', {'pattern': 'timezone', 'path': U + 'weather-app\\src'}, 'No matches found', dt=1, took=1, agent='f3a1')
s.say('Use daily=temperature_2m_max,temperature_2m_min,weather_code with timezone=auto; 7 days is the default.', dt=1, agent='f3a1')
s.t = t_after + 2
s.edit('src\\api\\weather.ts', 'export async function getToday(lat: number, lon: number) {', 'export async function getForecast(lat: number, lon: number) {\n  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto`\n  const res = await fetch(url)\n  const d = (await res.json()).daily\n  return d.time.map((day: string, i: number) => ({ day, hi: d.temperature_2m_max[i], lo: d.temperature_2m_min[i], code: d.weather_code[i] }))\n}\n\nexport async function getToday(lat: number, lon: number) {', start=1)
s.write('src\\components\\ForecastList.tsx', 'import { iconFor } from "../icons"\n\nexport function ForecastList({ days }) {\n  return (\n    <ul className="forecast">\n      {days.map((d) => (\n        <li key={d.day}>\n          <span>{new Date(d.day).toLocaleDateString(undefined, { weekday: "short" })}</span>\n          <span>{iconFor(d.code)}</span>\n          <b>{Math.round(d.hi)}°</b> <span className="lo">{Math.round(d.lo)}°</span>\n        </li>\n      ))}\n    </ul>\n  )\n}')
s.write('src\\components\\ForecastList.test.tsx', 'import { render, screen } from "@testing-library/react"\nimport { ForecastList } from "./ForecastList"\n\ntest("shows one row per day with rounded highs", () => {\n  render(<ForecastList days={[{ day: "2026-10-26", hi: 31.6, lo: 23.2, code: 61 }]} />)\n  expect(screen.getByText("32°")).toBeTruthy()\n})')
s.bash('npm test -- --run', 'Run the test suite', ' RUN  v2.1.4 C:/Users/ada/projects/weather-app\n\n ✓ src/components/Today.test.tsx (2 tests) 14ms\n ✗ src/components/ForecastList.test.tsx (1 test) 22ms\n   → Unable to find an element with the text: 32°\n\n Test Files  1 failed | 1 passed (2)\n      Tests  1 failed | 2 passed (3)', err=True, took=6)
s.think('The high renders as "32°" but the space before the low temperature means the text node is "32° "? No — the <b> holds only the high. Looking again: Math.round(31.6) is 32, so the problem is the test environment: toLocaleDateString needs a timezone. Actually the failure says the text wasn\'t found at all, so the list probably didn\'t render — `days` is fine… the icon import returns an object for code 61. I\'ll check iconFor.')
s.read('src\\icons.ts', 'const ICONS = { 0: "☀️", 1: "🌤️", 2: "⛅", 3: "☁️", 45: "🌫️", 61: "🌧️", 95: "⛈️" }\nexport function iconFor(code: number) {\n  return ICONS[code] ?? "❔"\n}')
s.think('iconFor is fine. The real issue: the test file uses JSX but the test environment is "node", not "jsdom", so render() throws before anything is on the page. The existing Today test sets the environment with a comment at the top. I\'ll do the same.')
s.edit('src\\components\\ForecastList.test.tsx', 'import { render, screen } from "@testing-library/react"', '// @vitest-environment jsdom\nimport { render, screen } from "@testing-library/react"', start=1)
s.bash('npm test -- --run', 'Run the test suite again', ' RUN  v2.1.4 C:/Users/ada/projects/weather-app\n\n ✓ src/components/Today.test.tsx (2 tests) 13ms\n ✓ src/components/ForecastList.test.tsx (1 test) 31ms\n\n Test Files  2 passed (2)\n      Tests  3 passed (3)', took=6)
s.bash('npm run build', 'Build the app', 'vite v6.2.0 building for production...\n✓ 41 modules transformed.\ndist/index.html                  0.46 kB\ndist/assets/index-Cq3x.css       2.10 kB\ndist/assets/index-B7dk.js      146.33 kB │ gzip: 47.12 kB\n✓ built in 1.84s', took=4)
s.tool('TodoWrite', {'todos': [{'content': 'Read current weather fetch + UI', 'status': 'completed'}, {'content': 'Extend API call with daily highs/lows', 'status': 'completed'}, {'content': 'Build ForecastList component', 'status': 'completed'}, {'content': 'Add tests and run the suite', 'status': 'completed'}]}, 'Todos have been modified successfully.')
s.say('Added the **7-day forecast**:\n\n- `getForecast()` in `src/api/weather.ts` asks Open-Meteo for daily highs, lows and weather codes (with `timezone=auto` so days match local dates).\n- `ForecastList` shows one row per day with the same icons as today\'s view.\n- New test passes (it needed the `jsdom` test environment); full suite: 3/3, build OK.')
s.save()

# ---------- 2. data-pipeline: a benchmark experiment (3 h ago) ----------
s = Claude(U + 'data-pipeline', 180, 9, branch='perf/loader')
s.user('Loading the monthly sales CSV takes forever. Is polars actually faster than our pandas loader for this file? Measure it properly before we switch.')
s.think('Before changing anything I need numbers. I\'ll look at the current loader, then write a small benchmark.')
s.read('etl\\load.py', 'import pandas as pd\n\ndef load_sales(path):\n    df = pd.read_csv(path, parse_dates=["order_date"])\n    return df.groupby(["region", df.order_date.dt.month]).revenue.sum()')
s.bash('dir data\\raw', 'List the raw data files', ' Directory of C:\\Users\\ada\\projects\\data-pipeline\\data\\raw\n\n10/24/2026  09:12 PM     2,147,483,000 sales_2026_09.csv\n               1 File(s)  2,147,483,000 bytes')
s.think('I\'m benchmarking the two loaders, comparing pandas with polars on the same 2 GB sales file, with the same group-by and a cold file cache before each of 5 runs, and I\'ll record wall time and peak memory for each run.')
s.write('bench\\loaders.py', 'import time, tracemalloc, sys\nimport pandas as pd, polars as pl\n\nPATH = "data/raw/sales_2026_09.csv"\n\ndef pandas_load():\n    df = pd.read_csv(PATH, parse_dates=["order_date"])\n    return df.groupby(["region", df.order_date.dt.month]).revenue.sum()\n\ndef polars_load():\n    return (pl.scan_csv(PATH, try_parse_dates=True)\n              .group_by("region", pl.col("order_date").dt.month())\n              .agg(pl.col("revenue").sum()).collect())\n\nfor run in range(1, 6):\n    for name, fn in [("pandas", pandas_load), ("polars", polars_load)]:\n        drop_cache()\n        tracemalloc.start(); t = time.perf_counter(); fn()\n        secs = time.perf_counter() - t; peak = tracemalloc.get_traced_memory()[1] / 1e9; tracemalloc.stop()\n        print(f"run {run} | method={name} seconds={secs:.2f} peak_gb={peak:.2f}")')
out = '\n'.join(f'run {r} | method={m} seconds={s_:.2f} peak_gb={p:.2f}' for r in range(1, 6) for m, s_, p in [('pandas', 41.8 - r * 0.6 + (r % 2) * 0.9, 6.1 + (r % 3) * 0.1), ('polars', 6.9 - r * 0.15 + (r % 2) * 0.2, 1.4 + (r % 2) * 0.05)])
s.bash('python bench\\loaders.py', 'Benchmark pandas vs polars, 5 runs each', out, took=260)
s.think('polars is about 6x faster (≈6.5 s vs ≈40 s) and uses about a quarter of the memory. Both produce the same 48 region×month totals — I should verify the results match exactly before recommending the switch.')
s.bash('python -c "from bench.loaders import *; a=pandas_load(); b=polars_load().sort([\'region\',\'order_date\']); print(len(a), len(b), abs(a.sum()-b[\'revenue\'].sum()) < 1e-6)"', 'Check both loaders give the same totals', '48 48 True', took=48)
s.say('**polars is ~6× faster for this file**: about 6.5 s vs 40 s per load, and ~1.4 GB peak memory vs ~6.1 GB, across 5 runs each. Both give identical totals (48 region×month rows). I haven\'t changed `etl/load.py` yet — say the word and I\'ll switch it.')
s.save()

# ---------- 3. shop-api: the flaky test (2 h ago) ----------
s = Claude(U + 'shop-api', 120, 6, branch='fix/cart')
s.user('The cart total test is flaky — find out why and fix it.')
s.think('Flaky usually means timing or floating-point. I\'ll read the cart test and the total function first.')
s.read('tests\\cart.test.ts', 'import { total } from "../src/cart"\ntest("rounds", () => expect(total(items)).toBe(10.3))')
s.read('src\\cart.ts', 'export function total(items) {\n  return items.reduce((s, i) => s + Math.round(i.price * i.qty * 100) / 100, 0)\n}')
s.edit('src\\cart.ts', '  return items.reduce((s, i) => s + Math.round(i.price * i.qty * 100) / 100, 0)', '  const cents = items.reduce((s, i) => s + Math.round(i.price * i.qty * 100), 0)\n  return cents / 100', start=1)
s.bash('npm test -- cart', 'Run the cart tests', 'FAIL tests/cart.test.ts\n  ● total › rounds\n    expected 10.3, received 10.299999999999999', err=True, took=5)
s.say('The test was flaky because **each line was rounded to cents as a float** and the floats were summed. I switched to summing whole cents; one assertion still fails, looking now.')
s.save()

# ---------- 4. a few older Claude sessions for the list ----------
for cwd, ago, prompt, title in [
    ('invoice-parser', 60 * 26, 'Extract totals and due dates from the PDFs in /invoices into a CSV.', 'Parse invoices to CSV'),
    ('discord-bot', 60 * 50, 'Add a /remind command that DMs the user after N minutes.', None),
    ('notes-sync', 60 * 75, 'Why does sync duplicate notes when two devices edit at once?', None),
]:
    s = Claude(U + cwd, ago, 4)
    s.user(prompt)
    s.think('Let me look at the relevant code first.')
    s.tool('Glob', {'pattern': '**/*.py' if cwd != 'discord-bot' else '**/*.ts'}, 'src\\main.py\nsrc\\util.py')
    s.read('src\\main.py', '# ...')
    s.say('Done — summary of what I changed is above.')
    s.save()

# ---------- 5. Codex: warmup ablation (yesterday) ----------
codex(U + 'ml-lab', 60 * 22, [
    umsg('Check whether the new learning-rate warmup actually helps.'),
    {'type': 'response_item', 'payload': {'type': 'message', 'role': 'user', 'content': [{'type': 'input_text', 'text': 'Check whether the new learning-rate warmup actually helps.'}]}},
    reason('**Planning the ablation**\n\nI\'m comparing warmup=500 against no warmup under the same seed and batch size, 5 epochs each, and I\'ll compare validation loss per epoch.'),
    fn('shell', {'command': ['powershell', '-Command', 'python train.py --warmup 500 --seed 7; python train.py --warmup 0 --seed 7'], 'workdir': U + 'ml-lab'}, 'c1'),
    fout('c1', '\n'.join(f'[warmup] epoch={e} val_loss={2.0 / (e + 1) + 0.3:.3f}' for e in range(1, 6)) + '\n' + '\n'.join(f'[none] epoch={e} val_loss={2.3 / (e + 1) + 0.35:.3f}' for e in range(1, 6)), secs=412.0),
    reason('**Reading results**\n\nWarmup is ahead at every epoch and ends at 0.633 vs 0.733. Same seed both times, so this is a fair comparison for one seed; I should note it is a single seed.'),
    {'type': 'response_item', 'payload': {'type': 'custom_tool_call', 'status': 'completed', 'call_id': 'c2', 'name': 'apply_patch', 'input': '*** Begin Patch\n*** Update File: configs\\base.yaml\n@@\n-warmup_steps: 0\n+warmup_steps: 500\n*** End Patch'}},
    {'type': 'response_item', 'payload': {'type': 'custom_tool_call_output', 'call_id': 'c2', 'output': 'Success. Updated the following files:\nM configs\\base.yaml'}},
    fn('update_plan', {'plan': [{'step': 'Run both configs with the same seed', 'status': 'completed'}, {'step': 'Make warmup the default', 'status': 'completed'}, {'step': 'Repeat with 2 more seeds', 'status': 'pending'}]}, 'c3'),
    fout('c3', 'Plan updated'),
    amsg('Warmup helps on this seed: validation loss **0.633 vs 0.733** after 5 epochs, ahead at every epoch. I made 500 warmup steps the default. It\'s one seed, so I\'d repeat with two more before trusting the size of the gap.'),
    {'type': 'event_msg', 'payload': {'type': 'token_count', 'info': {'total_token_usage': {'input_tokens': 61000, 'cached_input_tokens': 44000, 'output_tokens': 3900}}}},
])

# ---------- 6. Codex: small site fix (2 days ago) ----------
codex(U + 'portfolio-site', 60 * 49, [
    umsg('The contact form sends twice on slow connections. Fix it.'),
    reason('**Looking for the submit handler**\n\nA double send usually means the button stays enabled while the request is in flight.'),
    fn('shell', {'command': ['powershell', '-Command', 'Select-String -Path src\\*.js -Pattern "submit"'], 'workdir': U + 'portfolio-site'}, 'p1'),
    fout('p1', 'src\\contact.js:12:  form.addEventListener("submit", async (e) => {'),
    {'type': 'response_item', 'payload': {'type': 'custom_tool_call', 'status': 'completed', 'call_id': 'p2', 'name': 'apply_patch', 'input': '*** Begin Patch\n*** Update File: src\\contact.js\n@@\n   form.addEventListener("submit", async (e) => {\n     e.preventDefault()\n+    if (form.dataset.sending) return\n+    form.dataset.sending = "1"; button.disabled = true\n*** End Patch'}},
    {'type': 'response_item', 'payload': {'type': 'custom_tool_call_output', 'call_id': 'p2', 'output': 'Success. Updated the following files:\nM src\\contact.js'}},
    amsg('Fixed: the form now ignores a second submit while the first is still sending, and the button is disabled until it finishes.'),
])
print('history written to', ROOT)
