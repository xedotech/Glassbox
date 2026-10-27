// A small Markdown renderer for previews of documents agents write. It builds elements
// (never raw HTML), so a document can't run anything in the window. Links show as text.
import type { JSX } from 'preact';

function inline(s: string, key = 0): (string | JSX.Element)[] {
  const out: (string | JSX.Element)[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0];
    if (m[1]) out.push(<code key={`${key}-${i++}`}>{t.slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={`${key}-${i++}`}>{t.slice(2, -2)}</b>);
    else if (m[3]) out.push(<i key={`${key}-${i++}`}>{t.slice(1, -1)}</i>);
    else { const l = t.match(/\[([^\]]+)\]\(([^)]+)\)/)!; out.push(<span key={`${key}-${i++}`} class="md-link" title={l[2]}>{l[1]}</span>); }
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: JSX.Element[] = [];
  let i = 0, k = 0;
  while (i < lines.length && blocks.length < 2000) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const body: string[] = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) body.push(lines[i++]);
      i++; blocks.push(<pre class="md-code" key={k++}>{body.join('\n')}</pre>); continue;
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { const n = Math.min(4, h[1].length); const H = `h${n}` as 'h1'; blocks.push(<H key={k++}>{inline(h[2], k)}</H>); i++; continue; }
    if (/^\s*([-*+]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l); const items: JSX.Element[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) { items.push(<li key={items.length}>{inline(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, '').replace(/^\[( |x)\]\s*/i, ''), k + items.length)}</li>); i++; }
      blocks.push(ordered ? <ol key={k++}>{items}</ol> : <ul key={k++}>{items}</ul>); continue;
    }
    if (/^>\s?/.test(l)) { const q: string[] = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, '')); blocks.push(<blockquote key={k++}>{inline(q.join(' '), k)}</blockquote>); continue; }
    if (/^\|.*\|\s*$/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) { if (!/^\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim())); i++; }
      blocks.push(<table class="md-table" key={k++}><tbody>{rows.slice(0, 200).map((r, ri) => <tr key={ri}>{r.map((c, ci) => (ri === 0 ? <th key={ci}>{inline(c, ci)}</th> : <td key={ci}>{inline(c, ci)}</td>))}</tr>)}</tbody></table>);
      continue;
    }
    if (/^(-{3,}|\*{3,})\s*$/.test(l)) { blocks.push(<hr key={k++} />); i++; continue; }
    if (!l.trim()) { i++; continue; }
    const p: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*([-*+]|\d+\.)\s+|>|\|)/.test(lines[i])) p.push(lines[i++]);
    blocks.push(<p key={k++}>{inline(p.join(' '), k)}</p>);
  }
  return <div class="md">{blocks}</div>;
}
