// Squeezes idle stretches out of a run's time, so the timeline shows the work, not the
// nights in between. Busy stretches keep their true proportions; each idle gap longer than
// GAP becomes a short marked break ("3 days later"). Positions work in "virtual time":
// real milliseconds inside busy stretches, a fixed width for each gap.

const GAP = 10 * 60 * 1000;

interface Seg { a: number; b: number; v: number }

export class TimeMap {
  segs: Seg[] = [];
  gapV = 0;
  total = 1;

  constructor(intervals: [number, number][], lo: number, hi: number) {
    const iv = intervals.filter(([a]) => a >= lo && a <= hi).sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    for (const [a, b0] of iv) {
      const b = Math.max(a, Math.min(b0, hi));
      const last = merged[merged.length - 1];
      if (last && a - last[1] <= GAP) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    if (!merged.length) merged.push([lo, hi]);
    merged[0][0] = Math.min(merged[0][0], lo);
    const tail = merged[merged.length - 1];
    if (hi - tail[1] <= GAP) tail[1] = hi; else merged.push([hi, hi]); // a live run's quiet time until now
    // Give every stretch at least a little width, so a single instant stays visible.
    const busy = merged.reduce((n, [a, b]) => n + Math.max(b - a, 1000), 0);
    const gaps = merged.length - 1;
    this.gapV = gaps ? Math.max(1000, Math.min(busy * 0.04, (busy * 0.3) / gaps)) : 0;
    let v = 0;
    for (const [a, b] of merged) {
      this.segs.push({ a, b, v });
      v += Math.max(b - a, 1000) + this.gapV;
    }
    this.total = Math.max(1, v - this.gapV);
  }

  private seg(t: number) {
    const s = this.segs;
    let lo = 0, hi = s.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m].a <= t) lo = m; else hi = m - 1; }
    return lo;
  }

  // Real time → virtual time.
  v(t: number) {
    const i = this.seg(t);
    const s = this.segs[i];
    const w = Math.max(s.b - s.a, 1000);
    if (t <= s.b || i === this.segs.length - 1) return s.v + Math.min(Math.max(0, t - s.a), w);
    const n = this.segs[i + 1];
    return s.v + w + (this.gapV * (t - s.b)) / Math.max(1, n.a - s.b);
  }

  // Virtual time → real time.
  t(v: number) {
    const s = this.segs;
    let lo = 0, hi = s.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m].v <= v) lo = m; else hi = m - 1; }
    const g = s[lo];
    const w = Math.max(g.b - g.a, 1000);
    if (v <= g.v + w || lo === s.length - 1) return g.a + Math.min(Math.max(0, v - g.v), w) * ((g.b - g.a) / w || 0);
    const n = s[lo + 1];
    return g.b + ((v - g.v - w) / this.gapV) * (n.a - g.b);
  }

  // The squeezed gaps, for drawing their markers.
  gaps() {
    const out: { v0: number; v1: number; a: number; b: number }[] = [];
    for (let i = 0; i < this.segs.length - 1; i++) {
      const s = this.segs[i], n = this.segs[i + 1];
      const w = Math.max(s.b - s.a, 1000);
      out.push({ v0: s.v + w, v1: s.v + w + this.gapV, a: s.b, b: n.a });
    }
    return out;
  }

  // Busy stretches in virtual time, for placing ruler ticks.
  stretches() { return this.segs.map((s) => ({ a: s.a, b: s.b, v: s.v })); }
}

export function gapLabel(ms: number) {
  const m = ms / 60000;
  if (m < 90) return `${Math.round(m)} min later`;
  const h = m / 60;
  if (h < 36) return `${Math.round(h)} h later`;
  const d = Math.round(h / 24);
  return `${d} ${d === 1 ? 'day' : 'days'} later`;
}
