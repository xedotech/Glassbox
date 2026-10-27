// Appearance: theme, accent, text size, density, motion. Saved, so they stay next time.
import { prefs, setPref, settingsOpen } from '../state';
import { Icon } from '../icons';
import type { Prefs } from '../types';

function Seg<K extends keyof Prefs>({ k, label, options }: { k: K; label: string; options: [Prefs[K], string][] }) {
  return (
    <div class="set-row">
      <span class="set-label">{label}</span>
      <span class="seg" role="radiogroup" aria-label={label}>
        {options.map(([v, text]) => <button role="radio" aria-checked={prefs.value[k] === v} class={prefs.value[k] === v ? 'on' : ''} onClick={() => setPref(k, v)}>{text}</button>)}
      </span>
    </div>
  );
}

const ACCENTS: [Prefs['accent'], string][] = [['signal', 'Signal orange'], ['blue', 'Blue'], ['green', 'Green'], ['violet', 'Violet'], ['pink', 'Pink'], ['amber', 'Amber']];

export function Settings() {
  return (
    <>
      <div class="scrim clear" onClick={() => { settingsOpen.value = false; }} />
      <div class="popover settings" role="dialog" aria-label="Appearance">
        <div class="pop-h"><b>Appearance</b><button class="icon-btn sm" aria-label="Close" onClick={() => { settingsOpen.value = false; }}><Icon name="close" size={13} /></button></div>
        <Seg k="theme" label="Theme" options={[['system', 'Match Windows'], ['dark', 'Dark'], ['light', 'Light']]} />
        <div class="set-row">
          <span class="set-label">Accent</span>
          <span class="swatches" role="radiogroup" aria-label="Accent">
            {ACCENTS.map(([v, name]) => <button role="radio" aria-checked={prefs.value.accent === v} aria-label={name} title={name} class={`swatch sw-${v} ${prefs.value.accent === v ? 'on' : ''}`} onClick={() => setPref('accent', v)} />)}
          </span>
        </div>
        <Seg k="textSize" label="Text size" options={[['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']]} />
        <Seg k="density" label="Density" options={[['comfortable', 'Roomy'], ['compact', 'Compact']]} />
        <Seg k="motion" label="Motion" options={[['full', 'Full'], ['reduced', 'Reduced']]} />
        <p class="muted small">Keys: <kbd>[</kbd> things being made · <kbd>]</kbd> details · <kbd>T</kbd> timeline · <kbd>Space</kbd> play · <kbd>←</kbd><kbd>→</kbd> steps · <kbd>/</kbd> search · <kbd>Esc</kbd> close</p>
      </div>
    </>
  );
}
