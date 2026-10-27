// Line diff (Myers) between two versions of a text, for "what changed" highlights.
export type Op = { t: '=' | '+' | '-'; line: string };

export function diffLines(a: string, b: string): Op[] {
  const A = a.split('\n'), B = b.split('\n');
  // Trim the common start and end: most versions differ in a small middle part.
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let ea = A.length, eb = B.length;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const head: Op[] = A.slice(0, s).map((line) => ({ t: '=', line }));
  const tail: Op[] = A.slice(ea).map((line) => ({ t: '=', line }));
  const a2 = A.slice(s, ea), b2 = B.slice(s, eb);
  const n = a2.length, m = b2.length, max = n + m;
  if (max === 0) return [...head, ...tail];
  // Too different to diff cheaply: show it as replaced.
  if (n * m > 4e6) return [...head, ...a2.map((line) => ({ t: '-' as const, line })), ...b2.map((line) => ({ t: '+' as const, line })), ...tail];
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let done = false;
  for (let d = 0; d <= max && !done; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a2[x] === b2[y]) { x++; y++; }
      v[max + k] = x;
      if (x >= n && y >= m) { done = true; break; }
    }
  }
  // Walk back through the trace to recover the edit script.
  const mid: Op[] = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vv = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && vv[max + k - 1] < vv[max + k + 1]) ? k + 1 : k - 1;
    const px = vv[max + prevK], py = px - prevK;
    while (x > px && y > py) { mid.push({ t: '=', line: a2[x - 1] }); x--; y--; }
    if (d > 0) { if (x === px) { mid.push({ t: '+', line: b2[y - 1] }); y--; } else { mid.push({ t: '-', line: a2[x - 1] }); x--; } }
  }
  mid.reverse();
  return [...head, ...mid, ...tail];
}

export function changeCount(ops: Op[]) { let add = 0, del = 0; for (const o of ops) { if (o.t === '+') add++; else if (o.t === '-') del++; } return { add, del }; }
