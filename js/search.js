// Search across parts, sub-categories and every note.
import * as store from './store.js';
import { h, fill, icon, plainText } from './dom.js';
import { openDialog } from './ui.js';

function buildIndex() {
  const items = [];
  for (const p of store.partsList()) {
    items.push({ kind: 'part', title: p.name, text: `${p.function} ${p.location}`, href: `#/p/${p.id}`, color: p.color, where: 'Brain part' });
  }
  for (const s of store.allSubs()) {
    const p = store.getPart(s.partId);
    if (!p) continue;
    items.push({ kind: 'sub', title: s.name, text: '', href: `#/p/${p.id}/s/${s.id}`, color: p.color, where: p.name });
  }
  for (const n of store.allNotes()) {
    const s = store.getSub(n.subId); const p = s && store.getPart(s.partId);
    if (!p) continue;
    items.push({ kind: 'note', title: n.title || 'Untitled note', text: `${plainText(n.body)} ${(n.sources || []).map((x) => `${x.title} ${x.comment}`).join(' ')}`.trim(), href: `#/n/${n.id}`, color: p.color, where: `${p.name} / ${s.name}` });
  }
  return items;
}

function search(items, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const it of items) {
    const title = it.title.toLowerCase(), text = it.text.toLowerCase();
    let score = 0, ok = true;
    for (const w of words) {
      const inTitle = title.includes(w), inText = text.includes(w);
      if (!inTitle && !inText) { ok = false; break; }
      score += inTitle ? (title.startsWith(w) ? 6 : 4) : 1;
    }
    if (ok) out.push({ ...it, score: score + (it.kind === 'note' ? 0.5 : 0) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 40);
}

function snippet(text, query) {
  if (!text) return null;
  const w = query.toLowerCase().split(/\s+/).filter(Boolean)[0] || '';
  const i = text.toLowerCase().indexOf(w);
  if (i < 0) return text.slice(0, 120);
  const start = Math.max(0, i - 50);
  const before = (start ? '…' : '') + text.slice(start, i);
  const after = text.slice(i + w.length, i + w.length + 90) + '…';
  return [before, h('mark', null, text.slice(i, i + w.length)), after];
}

export function openSearch() {
  const items = buildIndex();
  let results = [], active = 0;
  return openDialog('Search', (close) => {
    const input = h('input', {
      type: 'search', class: 'search-input', placeholder: 'Search parts, sub-categories and notes',
      'aria-label': 'Search', autocomplete: 'off', autofocus: true,
    });
    const list = h('ul', { class: 'search-results', role: 'listbox', 'aria-label': 'Results' });
    const noteCount = items.filter((i) => i.kind === 'note').length;
    const startMsg = `Type to search ${noteCount} note${noteCount === 1 ? '' : 's'}, plus every part and sub-category.`;
    const empty = h('p', { class: 'muted search-empty' }, startMsg);
    const go = (href) => { close(); location.hash = href; };

    const render = () => {
      const q = input.value.trim();
      results = search(items, q);
      active = Math.min(active, Math.max(0, results.length - 1));
      empty.textContent = q ? `Nothing found for "${q}". Try fewer or shorter words.` : startMsg;
      empty.hidden = !!results.length;
      fill(list, ...results.map((r, i) => h('li', {
        role: 'option', 'aria-selected': String(i === active), class: 'search-result',
        onClick: () => go(r.href), onMouseenter: () => { active = i; mark(); },
      },
      h('span', { class: 'dot', style: { background: r.color } }),
      h('span', { class: 'search-result-main' },
        h('span', { class: 'search-result-title' }, r.title),
        h('span', { class: 'search-result-where' }, r.where),
        r.kind === 'note' && h('span', { class: 'search-result-snip' }, snippet(r.text, q))),
      icon(r.kind === 'note' ? 'note' : r.kind === 'sub' ? 'folder' : 'pin'))));
    };
    const mark = () => list.querySelectorAll('.search-result').forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));

    input.addEventListener('input', () => { active = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); mark(); list.children[active]?.scrollIntoView({ block: 'nearest' }); }
      if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); mark(); list.children[active]?.scrollIntoView({ block: 'nearest' }); }
      if (e.key === 'Enter' && results[active]) { e.preventDefault(); go(results[active].href); }
    });
    return [input, empty, list];
  }, { wide: true });
}
