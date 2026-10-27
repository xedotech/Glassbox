// Layout that looks after itself: column widths follow the window, side panels step aside
// (and float over the work when opened) when space is short, and the timeline folds into a
// strip while you read back through the story. Anything the person sets by hand wins.
import { signal, computed } from '@preact/signals';
import { binOpen, inspectorOpen, timelineFolded, readingBack, selected } from './state';

export const vw = signal(window.innerWidth);
export const vh = signal(window.innerHeight);
let raf = 0;
window.addEventListener('resize', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { vw.value = window.innerWidth; vh.value = window.innerHeight; }); });

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const FOLDED_TIMELINE = 40;

export const layout = computed(() => {
  const w = vw.value, h = vh.value;
  const binFits = w >= 1180;
  const inspFits = w >= 1320;
  const binW = clamp(Math.round(w * 0.165), 220, 300);
  const inspW = clamp(Math.round(w * 0.25), 320, 440);

  const binShown = binOpen.value ?? binFits;
  const binFloats = binShown && !binFits;
  // The inspector docks when there's room. Without room it floats in when you pick a step.
  const inspShown = inspectorOpen.value ?? (inspFits || !!selected.value);
  const inspFloats = inspShown && !inspFits;

  const folded = timelineFolded.value ?? (readingBack.value || h < 560);
  const tlH = folded ? FOLDED_TIMELINE : clamp(Math.round(h * 0.34), 168, 360);

  return {
    binW, inspW, tlH, folded,
    binShown, binFloats, inspShown, inspFloats,
    cols: `${binShown && !binFloats ? binW : 0}px minmax(0, 1fr) ${inspShown && !inspFloats ? inspW : 0}px`,
  };
});
