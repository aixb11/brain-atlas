// Sources for a note: videos, podcasts, websites, articles, books.
// Stored with the note as a simple list:
//   { id, type, title, url, comment }
// Nothing is loaded from these sites; they are plain links that open in a new tab.

import { h, fill, icon } from './dom.js';
import { uid } from './store.js';

export const SOURCE_TYPES = [
  ['video', 'Video'],
  ['podcast', 'Podcast'],
  ['website', 'Website'],
  ['article', 'Article or paper'],
  ['book', 'Book'],
  ['other', 'Other'],
];
const typeLabel = (t) => (SOURCE_TYPES.find(([v]) => v === t) || SOURCE_TYPES[5])[1];
const typeIcon = (t) => ({ video: 'video', podcast: 'podcast', website: 'website', article: 'article', book: 'book' })[t] || 'link';

/** Accepts "youtube.com/watch?v=…" etc. Only http(s) links are allowed. */
export function normalizeUrl(raw) {
  const s = (raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

export function guessType(url) {
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return 'website'; }
  if (/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|ted\.com|nebula\.tv)$/.test(host)) return 'video';
  if (/(podcasts\.apple\.com|open\.spotify\.com|overcast\.fm|pocketcasts\.com|podcasts\.google\.com|castbox\.fm)$/.test(host)) return 'podcast';
  if (/(pubmed|ncbi\.nlm\.nih\.gov|doi\.org|nature\.com|sciencedirect\.com|springer|wiley|frontiersin\.org|jneurosci\.org|biorxiv\.org|arxiv\.org)/.test(host)) return 'article';
  return 'website';
}

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

// ---------------------------------------------------------------------------
// Reading view
// ---------------------------------------------------------------------------
export function sourcesView(sources = []) {
  if (!sources.length) return null;
  return h('section', { class: 'sheet-sources', 'aria-labelledby': 'sources-h' },
    h('h2', { id: 'sources-h' }, 'Sources'),
    h('ol', { class: 'source-list' }, sources.map(sourceItem)));
}

function sourceItem(s) {
  const title = s.title || hostOf(s.url) || 'Untitled source';
  const meta = [typeLabel(s.type), s.url && hostOf(s.url)].filter(Boolean).join(', ');
  return h('li', { class: 'source' },
    h('span', { class: 'source-icon' }, icon(typeIcon(s.type))),
    h('div', { class: 'source-main' },
      s.url
        ? h('a', { class: 'source-title', href: s.url, target: '_blank', rel: 'noopener noreferrer' }, title, icon('external', 'source-ext'))
        : h('span', { class: 'source-title' }, title),
      h('span', { class: 'source-meta' }, meta),
      s.comment && h('p', { class: 'source-comment' }, s.comment)));
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------
/** Builds the editable sources section. save(list) stores the new list. */
export function sourcesEditor(initial, save) {
  let list = [...(initial || [])];
  let editingId = null;   // id being edited, or 'new'
  const root = h('section', { class: 'sources-edit', 'aria-labelledby': 'sources-edit-h' });

  const render = () => {
    fill(root,
      h('h2', { id: 'sources-edit-h' }, 'Sources'),
      h('p', { class: 'muted small' }, 'Videos, podcasts, websites, papers or books you used for this note.'),
      list.length > 0 && h('ol', { class: 'source-list' }, list.map((s) => (editingId === s.id
        ? h('li', null, form(s))
        : h('li', { class: 'source source-editable' },
          h('span', { class: 'source-icon' }, icon(typeIcon(s.type))),
          h('div', { class: 'source-main' },
            h('span', { class: 'source-title' }, s.title || hostOf(s.url) || 'Untitled source'),
            h('span', { class: 'source-meta' }, [typeLabel(s.type), hostOf(s.url)].filter(Boolean).join(', ')),
            s.comment && h('p', { class: 'source-comment' }, s.comment)),
          h('div', { class: 'source-tools' },
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Edit ${s.title || 'source'}`, title: 'Edit', onClick: () => { editingId = s.id; render(); } }, icon('pencil')),
            h('button', { type: 'button', class: 'icon-btn danger', 'aria-label': `Remove ${s.title || 'source'}`, title: 'Remove', onClick: () => { list = list.filter((x) => x.id !== s.id); commit(); } }, icon('trash'))))))),
      editingId === 'new'
        ? form(null)
        : h('button', { type: 'button', class: 'btn btn-add', onClick: () => { editingId = 'new'; render(); } }, icon('plus'), 'Add a source'),
    );
  };

  const commit = () => { editingId = null; save(list); render(); };

  function form(existing) {
    const url = h('input', { class: 'input', id: 'src-url', type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Paste a link, e.g. youtube.com/watch?v=…', value: existing?.url || '', autocomplete: 'off' });
    const title = h('input', { class: 'input', id: 'src-title', placeholder: 'e.g. The hippocampus explained', value: existing?.title || '', maxlength: 200 });
    const type = h('select', { class: 'input', id: 'src-type' }, SOURCE_TYPES.map(([v, label]) => h('option', { value: v, selected: v === (existing?.type || 'website') }, label)));
    const comment = h('input', { class: 'input', id: 'src-comment', placeholder: 'e.g. watch from 4:30, chapter 3, page 112', value: existing?.comment || '', maxlength: 300 });
    const err = h('p', { class: 'field-error', role: 'alert', hidden: true });
    let typeTouched = !!existing;
    type.addEventListener('change', () => { typeTouched = true; });
    url.addEventListener('input', () => {
      const n = normalizeUrl(url.value);
      if (n && !typeTouched) type.value = guessType(n);
    });
    setTimeout(() => url.focus());
    const cancel = () => { editingId = null; render(); };
    const f = h('form', {
      class: 'source-form',
      onSubmit: (e) => {
        e.preventDefault();
        const n = normalizeUrl(url.value);
        if (n === null) { err.textContent = 'That link doesn\'t look right. It should start with https://'; err.hidden = false; url.focus(); return; }
        if (!n && !title.value.trim()) { err.textContent = 'Add a link, a title, or both.'; err.hidden = false; url.focus(); return; }
        const item = { id: existing?.id || uid(), type: type.value, title: title.value.trim(), url: n, comment: comment.value.trim() };
        list = existing ? list.map((x) => (x.id === existing.id ? item : x)) : [...list, item];
        commit();
      },
    },
    h('label', { class: 'field', for: 'src-url' }, h('span', null, 'Link'), url),
    h('div', { class: 'field-pair' },
      h('label', { class: 'field', for: 'src-title' }, h('span', null, 'Title (optional)'), title),
      h('label', { class: 'field', for: 'src-type' }, h('span', null, 'Type'), type)),
    h('label', { class: 'field', for: 'src-comment' }, h('span', null, 'Comment (optional)'), comment),
    err,
    h('div', { class: 'btn-row' },
      h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, existing ? 'Save source' : 'Add source'),
      h('button', { type: 'button', class: 'btn btn-sm', onClick: cancel }, 'Cancel')));
    f.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } });
    return f;
  }

  render();
  return root;
}
