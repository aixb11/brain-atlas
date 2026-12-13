// Brain Atlas: the page logic. Pages are addressed by the part after "#":
//   #/                     whole brain
//   #/p/<part>             a brain part (summary + sub-categories)
//   #/p/<part>/s/<sub>     a sub-category (its notes)
//   #/n/<note>             reading a note
//   #/n/<note>/edit        editing a note

import * as store from './store.js';
import * as brain from './brain3d.js';
import { $, h, fill, icon, hydrateIcons, debounce, relTime, plainText, isWide } from './dom.js';
import { toast, openDialog, confirmDialog } from './ui.js';
import { openSearch } from './search.js';
import { mountViewer, mountEditor } from './notes.js';
import { downloadBackup, readBackup } from './backup.js';
import { sourcesView, sourcesEditor } from './sources.js';
import * as sync from './sync.js';

const panel = $('#panel');
const body = $('#panel-body');
const pinsEl = $('#pins');
const tip = $('#tip');
const pinEls = new Map();

const ui = {
  view: null,          // what the panel shows
  focusedPart: undefined,
  manage: false,       // rename/delete tools visible
  adding: false,       // "add sub-category" form open
  renaming: null,      // sub id being renamed
  editingSummary: false,
  editPoints: false,   // point editing mode
  placing: null,       // part id waiting to be placed with a tap
  expanded: false,     // phone: bottom sheet pulled up
};
let editorSession = null;
let dragging = null;

const PALETTE = ['#5aa9ff', '#ffd166', '#3fd3a6', '#b98cff', '#62d9ef', '#ff9f5a', '#c6f25e', '#ff6f7d', '#f2a3ff', '#7fe0c0', '#ffb3c7', '#a5b4ff'];
const nextColor = () => {
  const used = new Set(store.partsList().map((p) => p.color));
  return PALETTE.find((c) => !used.has(c)) || PALETTE[Math.floor(Math.random() * PALETTE.length)];
};

// ============================================================================
// Start-up
// ============================================================================
main();

async function main() {
  hydrateIcons();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  store.requestPersist();
  await store.load();
  applySettings();
  bindChrome();
  store.onChange((what, key) => {
    if (what === 'settings' || what === 'all') applySettings();
    // Appearance changed while a note is open: draw it again (also in edit mode).
    if (what === 'settings' && ['noteTheme', 'noteAccent'].includes(key) && ui.view?.key?.startsWith('n/')) route();
    if (what !== 'settings') { brain.setParts(store.partsList()); renderPins(); }
  });
  window.addEventListener('hashchange', () => route());
  window.addEventListener('pagehide', () => editorSession?.flush());
  route();
  initSync();

  try {
    await brain.initBrain($('#stage'), {
      onProgress: (loaded, total) => { $('#loader-fill').style.width = `${Math.min(100, (loaded / total) * 100)}%`; },
      onFrame: positionPins,
      onTap,
      onHover,
      onInteract: hideHint,
    });
    brain.setParts(store.partsList());
    for (const p of store.partsList()) {
      if (p.meshPattern && !p.position && !p.pointRemoved) {
        const anchor = brain.computeAnchor(p);
        if (anchor) await store.updatePart(p.id, anchor, { touch: false });
      }
    }
    $('#loader').remove();
    ui.focusedPart = undefined;      // fly to whatever page is open now
    renderPins();
    route();
    showHintOnce();
  } catch (err) {
    console.error(err);
    $('#loader').classList.add('failed');
    $('.loader-text').textContent = "The 3D brain couldn't load on this device. Your notes still work: open \"All parts\" at the top.";
  }
}

const DEFAULT_ACCENT = '#2f7a5a';

function applySettings() {
  const set = store.state.settings;
  document.body.dataset.noteStyle = set.noteStyle || 'clean';
  const accent = /^#[0-9a-f]{6}$/i.test(set.noteAccent || '') ? set.noteAccent : DEFAULT_ACCENT;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  document.documentElement.style.setProperty('--note-accent', accent);
  // White or near-black text on the banner, whichever reads better.
  document.documentElement.style.setProperty('--note-accent-ink', lum > 0.36 ? '#10161f' : '#ffffff');
}

function bindChrome() {
  $('#btn-search').addEventListener('click', openSearch);
  $('#btn-parts').addEventListener('click', openPartsList);
  $('#btn-menu').addEventListener('click', openMenu);
  $('#btn-points').addEventListener('click', () => setEditPoints(!ui.editPoints));
  $('#btn-points-done').addEventListener('click', () => setEditPoints(false));
  $('.brand').addEventListener('click', () => { if (['', '#', '#/'].includes(location.hash)) brain.resetView(); });

  const reset = h('button', { type: 'button', class: 'reset-view', onClick: () => brain.resetView() }, icon('reset'), h('span', null, 'Reset view'));
  $('#stage').append(reset);

  new ResizeObserver(updateInset).observe(panel);
  window.addEventListener('resize', updateInset);

  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"], .toastui-editor-defaultUI');
    if ($('#dlg').open) return;
    if (!typing && (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'))) { e.preventDefault(); openSearch(); return; }
    if (e.key === 'Escape' && !typing) {
      if (ui.editPoints) setEditPoints(false);
      else if (!panel.hidden) body.querySelector('.back')?.click();
    }
  });
}

// ============================================================================
// Routing
// ============================================================================
async function route() {
  if (editorSession) {
    const s = editorSession; editorSession = null;
    await s.flush();
    s.destroy();
  }
  const [kind, id, sub, subId] = location.hash.replace(/^#\/?/, '').split('/');
  const prevView = ui.view;
  ui.adding = false; ui.renaming = null; ui.editingSummary = false;

  if (kind === 'p' && store.getPart(id)) {
    const part = store.getPart(id);
    if (prevView?.partId !== part.id) ui.manage = false;
    if (sub === 's' && store.getSub(subId)) showSub(part, store.getSub(subId));
    else showPart(part);
    focusBrain(part);
  } else if (kind === 'n' && store.getNote(id)) {
    const note = store.getNote(id);
    const s = store.getSub(note.subId);
    const part = s && store.getPart(s.partId);
    if (!part) { location.hash = '#/'; return; }
    showNote(part, s, note, sub === 'edit');
    focusBrain(part);
  } else {
    if (location.hash && location.hash !== '#/') history.replaceState(null, '', '#/');
    ui.view = null;
    closePanel();
    focusBrain(null);
  }
  if (ui.view && prevView?.key !== ui.view.key) panel.focus({ preventScroll: true });
}

/** Re-draw the current page after a change (not while a note is being edited). */
function rerender() { if (!editorSession) route(); }

function focusBrain(part) {
  const id = part?.id || null;
  pinEls.forEach((el, pid) => el.classList.toggle('active', pid === id));
  document.body.classList.toggle('has-focus', !!id);
  if (ui.focusedPart === id) return;
  ui.focusedPart = id;
  if (part) brain.focusPart(part); else brain.resetView();
}

// ============================================================================
// Panel
// ============================================================================
function openPanel(mode) {
  panel.dataset.mode = mode;
  panel.classList.toggle('expanded', ui.expanded || mode === 'wide');
  document.body.classList.toggle('sheet-full', panel.classList.contains('expanded'));
  if (panel.hidden) {
    panel.hidden = false;
    requestAnimationFrame(() => panel.classList.add('open'));
  }
  document.body.classList.add('panel-open');
  updateInset();
}

function closePanel() {
  panel.classList.remove('open');
  document.body.classList.remove('panel-open', 'sheet-full');
  setTimeout(() => { if (!panel.classList.contains('open')) panel.hidden = true; }, 300);
  brain.setInset(0, 0);
}

function updateInset() {
  if (panel.hidden || !document.body.classList.contains('panel-open')) return;
  if (isWide()) brain.setInset(panel.offsetWidth + 24, 0);
  else brain.setInset(0, panel.offsetHeight);
}

function toggleExpand() {
  ui.expanded = !ui.expanded;
  panel.classList.toggle('expanded', ui.expanded || panel.dataset.mode === 'wide');
  document.body.classList.toggle('sheet-full', panel.classList.contains('expanded'));
  const btn = body.querySelector('.sheet-toggle');
  if (btn) {
    btn.replaceChildren(icon(ui.expanded ? 'down' : 'up'));
    btn.setAttribute('aria-label', ui.expanded ? 'Show less' : 'Show more');
  }
}

function header({ back, backLabel, title, color, actions = [], titleEl }) {
  const compact = !titleEl && title == null;   // no title: buttons share the Back line
  return h('div', { class: 'p-head' },
    h('div', { class: 'p-nav' },
      h('a', { class: 'back', href: back }, icon('back'), h('span', null, backLabel)),
      compact && actions.length > 0 && h('div', { class: 'p-actions' }, actions),
      panel.dataset.mode !== 'wide' && h('button', {
        type: 'button', class: 'icon-btn sheet-toggle', onClick: toggleExpand,
        'aria-label': ui.expanded ? 'Show less' : 'Show more',
      }, icon(ui.expanded ? 'down' : 'up'))),
    !compact && h('div', { class: 'p-title-row' },
      color && h('span', { class: 'swatch', style: { background: color }, 'aria-hidden': 'true' }),
      titleEl || (title != null && h('h1', { class: 'p-title' }, title)),
      actions.length > 0 && h('div', { class: 'p-actions' }, actions)));
}

const iconBtn = (name, label, onClick, cls = '') =>
  h('button', { type: 'button', class: `icon-btn ${cls}`, 'aria-label': label, title: label, onClick }, icon(name));

function nameForm({ value = '', placeholder, label, submit, onSubmit, onCancel }) {
  const input = h('input', { class: 'input', value, placeholder, 'aria-label': label || placeholder, maxlength: 120, enterkeyhint: 'done' });
  const form = h('form', {
    class: 'name-form',
    onSubmit: async (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      await onSubmit(v);
    },
  }, input,
  h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, submit),
  h('button', { class: 'btn btn-sm', type: 'button', onClick: onCancel }, 'Cancel'));
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } });
  setTimeout(() => { input.focus(); input.select(); });
  return form;
}

// ---- Brain part ---------------------------------------------------------------
function showPart(part) {
  ui.view = { key: `p/${part.id}`, partId: part.id };
  openPanel('narrow');
  const subs = store.subsOf(part.id);
  fill(body, 
    header({
      back: '#/', backLabel: 'Whole brain', title: part.name, color: part.color,
      actions: ui.editingSummary ? [] : [h('button', {
        type: 'button', class: 'btn btn-quiet btn-sm',
        onClick: () => { ui.editingSummary = true; showPart(part); },
      }, icon('pencil'), 'Edit')],
    }),
    ui.editingSummary ? summaryForm(part) : summaryView(part),
    h('section', { class: 'p-section', 'aria-labelledby': 'subs-h' },
      h('div', { class: 'p-section-head' },
        h('h2', { id: 'subs-h' }, 'Sub-categories'),
        subs.length > 0 && h('button', {
          type: 'button', class: 'btn btn-quiet btn-sm', 'aria-pressed': String(ui.manage),
          onClick: () => { ui.manage = !ui.manage; ui.renaming = null; showPart(part); },
        }, ui.manage ? 'Done' : 'Rename or delete')),
      subs.length
        ? h('ul', { class: 'rows' }, subs.map((s) => subRow(part, s)))
        : h('p', { class: 'empty' }, 'No sub-categories yet. Add one to start organising your notes.'),
      ui.adding
        ? nameForm({
          placeholder: 'Name of the sub-category', submit: 'Add',
          onSubmit: async (name) => { await store.addSub(part.id, name); showPart(store.getPart(part.id)); },
          onCancel: () => { ui.adding = false; showPart(part); },
        })
        : h('button', { type: 'button', class: 'btn btn-add', onClick: () => { ui.adding = true; showPart(part); } }, icon('plus'), 'Add sub-category')),
    pointSection(part),
    ui.manage && h('section', { class: 'p-section danger-zone' },
      h('button', { type: 'button', class: 'btn btn-danger-quiet', onClick: () => deletePart(part) }, icon('trash'), `Delete ${part.name}`)),
  );
}

function summaryView(part) {
  const missing = h('span', { class: 'muted' }, 'Not written yet');
  return h('dl', { class: 'summary' },
    h('div', null, h('dt', null, 'Function'), h('dd', null, part.function || missing)),
    h('div', null, h('dt', null, 'Location'), h('dd', null, part.location || missing.cloneNode(true))));
}

function summaryForm(part) {
  const name = h('input', { class: 'input', id: 'f-name', value: part.name, maxlength: 80 });
  const func = h('textarea', { class: 'input', id: 'f-func', rows: 4 }, part.function || '');
  const loc = h('textarea', { class: 'input', id: 'f-loc', rows: 3 }, part.location || '');
  const color = h('input', { type: 'color', class: 'color-input', id: 'f-color', value: part.color });
  const cancel = () => { ui.editingSummary = false; showPart(part); };
  setTimeout(() => name.focus());
  return h('form', {
    class: 'summary-form',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!name.value.trim()) { name.focus(); return; }
      const updated = await store.updatePart(part.id, {
        name: name.value.trim(), function: func.value.trim(), location: loc.value.trim(), color: color.value,
      });
      ui.editingSummary = false;
      showPart(updated);
      toast('Saved');
    },
  },
  h('label', { class: 'field', for: 'f-name' }, h('span', null, 'Name'), name),
  h('label', { class: 'field', for: 'f-func' }, h('span', null, 'Function'), func),
  h('label', { class: 'field', for: 'f-loc' }, h('span', null, 'Location'), loc),
  h('label', { class: 'field field-inline', for: 'f-color' }, h('span', null, 'Colour on the brain'), color),
  h('div', { class: 'btn-row' },
    h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save'),
    h('button', { type: 'button', class: 'btn', onClick: cancel }, 'Cancel')));
}

function subRow(part, s) {
  if (ui.renaming === s.id) {
    return h('li', null, nameForm({
      value: s.name, label: `New name for ${s.name}`, submit: 'Save',
      onSubmit: async (name) => { await store.updateSub(s.id, { name }); ui.renaming = null; showPart(part); },
      onCancel: () => { ui.renaming = null; showPart(part); },
    }));
  }
  const count = store.notesOf(s.id).length;
  return h('li', { class: 'row-wrap' },
    h('a', { class: 'row', href: `#/p/${part.id}/s/${s.id}` },
      h('span', { class: 'row-title' }, s.name),
      h('span', { class: 'row-meta' }, count ? `${count} note${count > 1 ? 's' : ''}` : 'No notes'),
      icon('next')),
    ui.manage && h('div', { class: 'row-tools' },
      iconBtn('pencil', `Rename ${s.name}`, () => { ui.renaming = s.id; showPart(part); }),
      iconBtn('trash', `Delete ${s.name}`, () => deleteSub(part, s), 'danger')));
}

function pointSection(part) {
  if (!brain.isReady()) return null;
  if (!part.position) {
    return h('section', { class: 'p-section point-tools' },
      h('p', { class: 'muted' }, 'This part has no point on the 3D brain yet.'),
      h('button', { type: 'button', class: 'btn', onClick: () => startPlacing(part) }, icon('pin'), 'Place on brain'));
  }
  if (!ui.editPoints) return null;
  return h('section', { class: 'p-section point-tools' },
    h('p', { class: 'muted' }, 'Drag the point on the brain, or use these buttons.'),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn', onClick: () => startPlacing(part) }, icon('move'), 'Move point'),
      h('button', { type: 'button', class: 'btn', onClick: () => removePoint(part) }, icon('x'), 'Remove point')));
}

// ---- Sub-category ---------------------------------------------------------------
function showSub(part, s) {
  ui.view = { key: `s/${s.id}`, partId: part.id };
  openPanel('narrow');
  const notes = store.notesOf(s.id);
  fill(body, 
    header({
      back: `#/p/${part.id}`, backLabel: part.name, title: s.name, color: part.color,
      actions: notes.length ? [h('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => newNote(s) }, icon('plus'), 'New note')] : [],
    }),
    notes.length
      ? h('ul', { class: 'note-cards' }, notes.map((n) => h('li', null,
        h('a', { class: 'note-card', href: `#/n/${n.id}` },
          h('span', { class: 'note-card-title' }, n.title || 'Untitled note'),
          h('span', { class: 'note-card-snip' }, plainText(n.body).slice(0, 150) || 'Empty note'),
          h('span', { class: 'note-card-meta' }, `Edited ${relTime(n.updatedAt)}`)))))
      : h('div', { class: 'empty-block' },
        h('p', null, `No notes about ${s.name} yet.`),
        h('button', { type: 'button', class: 'btn btn-primary', onClick: () => newNote(s) }, icon('plus'), 'Write the first note')),
  );
}

async function newNote(s) {
  const n = await store.addNote(s.id, '');
  location.hash = `#/n/${n.id}/edit`;
}

// ---- Note --------------------------------------------------------------------
const noteTheme = () => store.state.settings.noteTheme || 'paper';
const noteColumns = (note) => (note.layout === 1 ? 1 : 2);   // new notes default to 2 columns

function themeToggle() {
  const paper = noteTheme() === 'paper';
  return iconBtn(paper ? 'moon' : 'sun', paper ? 'Switch notes to dark' : 'Switch notes to paper',
    () => store.setSetting('noteTheme', paper ? 'dark' : 'paper'));
}

function showNote(part, s, note, editing) {
  ui.view = { key: `n/${note.id}/${editing ? 'e' : 'r'}`, partId: part.id };
  openPanel('wide');
  if (editing) return showEditor(part, s, note);

  const empty = !note.body.trim();
  const content = h('div', { class: 'note-body' });
  fill(body,
    header({
      back: `#/p/${part.id}/s/${s.id}`, backLabel: s.name,
      actions: [
        themeToggle(),
        h('a', { class: 'btn btn-primary btn-sm', href: `#/n/${note.id}/edit` }, icon('pencil'), 'Edit'),
        iconBtn('trash', 'Delete note', () => deleteNote(part, s, note), 'danger'),
      ],
    }),
    h('article', { class: 'note-sheet', 'data-theme': noteTheme(), 'aria-labelledby': 'sheet-title' },
      h('header', { class: 'sheet-banner' },
        h('h1', { class: 'sheet-title', id: 'sheet-title' }, note.title || 'Untitled note'),
        h('p', { class: 'sheet-where' }, `${part.name} / ${s.name}`)),
      empty
        ? h('div', { class: 'empty-block' }, h('p', null, 'This note is empty.'),
          h('a', { class: 'btn btn-primary', href: `#/n/${note.id}/edit` }, icon('pencil'), 'Start writing'))
        : content,
      sourcesView(note.sources),
      h('p', { class: 'sheet-meta' }, `Edited ${relTime(note.updatedAt)}`)),
  );
  if (!empty) mountViewer(content, note.body, { columns: isWide() ? noteColumns(note) : 1, theme: noteTheme() });
}

function showEditor(part, s, note) {
  const status = h('span', { class: 'save-status', role: 'status' }, 'Saved');
  const titleInput = h('input', {
    class: 'title-input', value: note.title, placeholder: 'Note title', 'aria-label': 'Note title', maxlength: 200,
  });
  const host = h('div', { class: 'editor-host note-body' });

  let columns = noteColumns(note);
  const hint = h('span', { class: 'edit-hint' });
  const segs = [1, 2].map((n) => h('button', {
    type: 'button', role: 'radio', class: 'seg-btn',
    onClick: async () => { columns = n; paintLayout(); await store.updateNote(note.id, { layout: n }); },
  }, n === 1 ? '1 column' : '2 columns'));
  const paintLayout = () => {
    segs.forEach((b, i) => b.setAttribute('aria-checked', String(columns === i + 1)));
    hint.textContent = columns === 2
      ? 'Shown in 2 columns on wide screens. Use "Next column" to choose where column 2 starts.'
      : 'Shown in 1 column.';
  };
  paintLayout();

  const sources = sourcesEditor(note.sources, async (list) => {
    status.textContent = 'Saving…';
    await store.updateNote(note.id, { sources: list });
    status.textContent = 'Saved';
  });

  fill(body,
    header({
      back: `#/p/${part.id}/s/${s.id}`, backLabel: s.name, color: part.color, titleEl: titleInput,
      actions: [status, h('a', { class: 'btn btn-primary btn-sm', href: `#/n/${note.id}` }, icon('check'), 'Done')],
    }),
    h('div', { class: 'edit-bar' },
      h('span', { class: 'edit-bar-label', id: 'layout-label' }, 'Layout'),
      h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': 'layout-label' }, segs),
      hint,
      h('span', { class: 'edit-bar-spacer' }),
      themeToggle()),
    h('div', { class: 'note-sheet editing', 'data-theme': noteTheme() }, host, sources),
  );

  const current = { title: note.title, body: note.body };
  let saving = Promise.resolve();
  const save = debounce(() => {
    saving = store.updateNote(note.id, { title: current.title.trim(), body: current.body })
      .then(() => { status.textContent = 'Saved'; })
      .catch((err) => { console.error(err); status.textContent = 'Not saved. Check storage space.'; });
  }, 600);
  const changed = () => { status.textContent = 'Saving…'; save(); };

  titleInput.addEventListener('input', () => { current.title = titleInput.value; changed(); });
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } });
  const editor = mountEditor(host, note.body, {
    theme: noteTheme(),
    onChange: (md) => { if (md !== current.body) { current.body = md; changed(); } },
  });
  editorSession = {
    flush: async () => { save.flush(); await saving; },
    destroy: () => editor.destroy(),
  };
  setTimeout(() => (note.title ? editor.focus() : titleInput.focus()));
}

// ---- Deleting (always with Undo) -------------------------------------------------
async function deletePart(part) {
  const subs = store.subsOf(part.id).length, notes = store.countNotesInPart(part.id);
  const ok = await confirmDialog({
    title: `Delete ${part.name}?`,
    body: `This also deletes its ${subs} sub-categories and ${notes} notes. You can undo straight after.`,
    confirm: 'Delete part',
  });
  if (!ok) return;
  const hits = await store.remove('parts', part.id);
  location.hash = '#/';
  toast(`Deleted ${part.name}`, { action: 'Undo', ms: 9000, onAction: async () => { await store.undoRemove(hits); location.hash = `#/p/${part.id}`; } });
}

async function deleteSub(part, s) {
  const notes = store.notesOf(s.id).length;
  if (notes) {
    const ok = await confirmDialog({
      title: `Delete ${s.name}?`,
      body: `This also deletes its ${notes} note${notes > 1 ? 's' : ''}. You can undo straight after.`,
      confirm: 'Delete',
    });
    if (!ok) return;
  }
  const hits = await store.remove('subs', s.id);
  showPart(part);
  toast(`Deleted ${s.name}`, { action: 'Undo', ms: 9000, onAction: async () => { await store.undoRemove(hits); rerender(); } });
}

async function deleteNote(part, s, note) {
  const hits = await store.remove('notes', note.id);
  location.hash = `#/p/${part.id}/s/${s.id}`;
  toast(`Deleted "${note.title || 'Untitled note'}"`, { action: 'Undo', ms: 9000, onAction: async () => { await store.undoRemove(hits); location.hash = `#/n/${note.id}`; } });
}

// ============================================================================
// Points on the brain
// ============================================================================
function renderPins() {
  const parts = store.partsList().filter((p) => p.position);
  const keep = new Set(parts.map((p) => p.id));
  for (const [id, el] of pinEls) if (!keep.has(id)) { el.remove(); pinEls.delete(id); }
  for (const p of parts) {
    let el = pinEls.get(p.id);
    if (!el) {
      el = h('button', { type: 'button', class: 'pin' }, h('span', { class: 'pin-dot' }), h('span', { class: 'pin-label' }));
      el.dataset.id = p.id;
      bindPin(el);
      pinsEl.append(el);
      pinEls.set(p.id, el);
    }
    el.style.setProperty('--c', p.color);
    el.querySelector('.pin-label').textContent = p.name;
    el.setAttribute('aria-label', ui.editPoints ? `${p.name}, drag to move` : `Open ${p.name}`);
    el.classList.toggle('deep', !p.normal);
    el.classList.toggle('active', p.id === ui.focusedPart);
  }
  pinsEl.hidden = !brain.isReady();
  brain.requestRender();
}

function positionPins() {
  const shown = [];
  for (const [id, el] of pinEls) {
    const p = store.getPart(id);
    if (!p) continue;
    const at = dragging?.id === id && dragging.temp ? dragging.temp : p;
    const s = brain.project(at.position, at.normal);
    if (!s || !s.onScreen) { el.style.visibility = 'hidden'; continue; }
    el.style.visibility = '';
    el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
    el.classList.toggle('behind', !s.facing);
    if (s.facing) shown.push({ el, x: s.x, y: s.y, deep: !p.normal, active: id === ui.focusedPart });
  }
  // Hide labels that would overlap another one (surface parts win over deep ones).
  // A hidden label still appears when you hover or focus its point.
  shown.sort((a, b) => (b.active - a.active) || (a.deep - b.deep));
  const placed = [];
  for (const s of shown) {
    const label = s.el.querySelector('.pin-label');
    const w = label.offsetWidth || 90;
    const box = { l: s.x - 10, r: s.x + 14 + w, t: s.y - 14, b: s.y + 14 };
    const clash = placed.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t);
    s.el.classList.toggle('label-hidden', clash);
    if (!clash) placed.push(box);
  }
}

function bindPin(el) {
  el.addEventListener('click', () => {
    if (el.dataset.dragged) { delete el.dataset.dragged; return; }
    if (ui.placing) return;
    location.hash = `#/p/${el.dataset.id}`;
  });
  el.addEventListener('pointerdown', (e) => {
    if (!ui.editPoints) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    brain.setControlsEnabled(false);
    dragging = { id: el.dataset.id, x: e.clientX, y: e.clientY, temp: null };
    el.classList.add('dragging');
  });
  el.addEventListener('pointermove', (e) => {
    if (!dragging || dragging.id !== el.dataset.id) return;
    if (!dragging.temp && Math.hypot(e.clientX - dragging.x, e.clientY - dragging.y) < 5) return;
    const hit = brain.hitTest(e.clientX, e.clientY);
    if (hit) { dragging.temp = { position: hit.position, normal: hit.normal }; brain.requestRender(); }
  });
  const end = async () => {
    if (!dragging || dragging.id !== el.dataset.id) return;
    const d = dragging;
    dragging = null;
    el.classList.remove('dragging');
    brain.setControlsEnabled(true);
    if (!d.temp) return;
    el.dataset.dragged = '1';
    setTimeout(() => delete el.dataset.dragged, 400);
    await store.updatePart(d.id, { ...d.temp, pointRemoved: false });
    toast(`Moved the ${store.getPart(d.id).name} point`);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

function setEditPoints(on) {
  ui.editPoints = on;
  if (!on) ui.placing = null;
  document.body.classList.toggle('editing-points', on);
  $('#btn-points').setAttribute('aria-pressed', String(on));
  updateBanner();
  renderPins();
  rerender();
}

function updateBanner() {
  $('#points-banner').hidden = !ui.editPoints;
  const placing = ui.placing && store.getPart(ui.placing);
  $('#points-banner-text').textContent = placing
    ? `Tap the brain where "${placing.name}" should go.`
    : 'Drag a point to move it, or tap the brain to add a new point.';
}

function startPlacing(part) {
  ui.placing = part.id;
  if (!ui.editPoints) setEditPoints(true); else updateBanner();
  if (!isWide() && ui.expanded) toggleExpand();
}

async function removePoint(part) {
  const before = { position: part.position, normal: part.normal };
  await store.updatePart(part.id, { position: null, normal: null, pointRemoved: true });
  rerender();
  toast(`Removed the ${part.name} point. Its notes are kept.`, {
    action: 'Undo', ms: 8000,
    onAction: async () => { await store.updatePart(part.id, { ...before, pointRemoved: false }); rerender(); },
  });
}

async function onTap(hit) {
  if (ui.placing) {
    if (!hit) return;
    const part = store.getPart(ui.placing);
    ui.placing = null;
    updateBanner();
    if (!part) return;
    await store.updatePart(part.id, { position: hit.position, normal: hit.normal, pointRemoved: false });
    toast(`Placed ${part.name}`);
    rerender();
    return;
  }
  if (ui.editPoints) { if (hit) addPointDialog(hit); return; }
  if (hit?.partId) { location.hash = `#/p/${hit.partId}`; return; }
  if (hit) toast(`${hit.structure}. Not linked to a part yet.`, { ms: 3500 });
}

function onHover(hit, e) {
  const canvas = $('.brain-canvas');
  if (!hit) { tip.hidden = true; if (canvas) canvas.style.cursor = ''; return; }
  const part = hit.partId && store.getPart(hit.partId);
  fill(tip, h('strong', null, hit.structure), part && h('span', null, part.name));
  tip.style.transform = `translate(${e.clientX + 16}px, ${e.clientY + 14}px)`;
  tip.hidden = false;
  if (canvas) canvas.style.cursor = part || ui.editPoints ? 'pointer' : '';
}

async function addPointDialog(hit) {
  const parts = store.partsList();
  const res = await openDialog('Add a point here', (close) => {
    const rNew = h('input', { type: 'radio', name: 'pmode', value: 'new', checked: true });
    const rMove = h('input', { type: 'radio', name: 'pmode', value: 'move' });
    const name = h('input', { class: 'input', value: hit.structure, 'aria-label': 'Name of the new part', maxlength: 80 });
    const color = h('input', { type: 'color', class: 'color-input', value: nextColor(), 'aria-label': 'Colour' });
    const select = h('select', { class: 'input', 'aria-label': 'Part to move here' },
      parts.map((p) => h('option', { value: p.id }, p.position ? p.name : `${p.name} (not on brain yet)`)));
    const err = h('p', { class: 'field-error', role: 'alert', hidden: true }, 'Give the new part a name.');
    const sync = () => { name.disabled = color.disabled = !rNew.checked; select.disabled = !rMove.checked; };
    rNew.addEventListener('change', sync); rMove.addEventListener('change', sync); sync();
    setTimeout(() => { name.focus(); name.select(); });
    return [
      h('p', { class: 'dlg-text' }, 'You tapped the ', h('strong', null, hit.structure.toLowerCase()), '.'),
      h('fieldset', { class: 'choice' },
        h('legend', { class: 'sr-only' }, 'What should this point be?'),
        h('label', { class: 'choice-row' }, rNew, h('span', null, 'A new brain part')),
        h('div', { class: 'choice-body' }, name, color), err,
        h('label', { class: 'choice-row' }, rMove, h('span', null, "An existing part's point, moved here")),
        h('div', { class: 'choice-body' }, select)),
      h('div', { class: 'dlg-actions' },
        h('button', { type: 'button', class: 'btn', onClick: () => close(null) }, 'Cancel'),
        h('button', {
          type: 'button', class: 'btn btn-primary',
          onClick: () => {
            if (rNew.checked && !name.value.trim()) { err.hidden = false; name.focus(); return; }
            close({ mode: rNew.checked ? 'new' : 'move', name: name.value.trim(), color: color.value, partId: select.value });
          },
        }, 'Add point')),
    ];
  });
  if (!res) return;
  if (res.mode === 'new') {
    const p = await store.addPart({ name: res.name, color: res.color, position: hit.position, normal: hit.normal });
    toast(`Added ${p.name}`);
    location.hash = `#/p/${p.id}`;
  } else {
    const p = store.getPart(res.partId);
    await store.updatePart(p.id, { position: hit.position, normal: hit.normal, pointRemoved: false });
    toast(`Moved the ${p.name} point`);
    rerender();
  }
}

// ============================================================================
// Dialogs: all parts, settings and backup
// ============================================================================
function openPartsList() {
  openDialog('All brain parts', (close) => {
    const rows = store.partsList().map((p) => {
      const n = store.countNotesInPart(p.id);
      return h('li', null, h('a', { class: 'row', href: `#/p/${p.id}`, onClick: () => close() },
        h('span', { class: 'swatch', style: { background: p.color }, 'aria-hidden': 'true' }),
        h('span', { class: 'row-title' }, p.name),
        h('span', { class: 'row-meta' }, `${n} note${n === 1 ? '' : 's'}${p.position ? '' : ', not on brain'}`),
        icon('next')));
    });
    let form;
    const addBtn = h('button', {
      type: 'button', class: 'btn btn-add',
      onClick: () => {
        form = nameForm({
          placeholder: 'Name of the new part', submit: 'Create',
          onSubmit: async (name) => { const p = await store.addPart({ name, color: nextColor() }); close(); location.hash = `#/p/${p.id}`; },
          onCancel: () => form.replaceWith(addBtn),
        });
        addBtn.replaceWith(form);
      },
    }, icon('plus'), 'New brain part');
    return [h('ul', { class: 'rows' }, rows), addBtn];
  });
}

async function openMenu() {
  const result = await openDialog('Settings and backup', (close) => {
    const styles = [
      ['clean', 'Clean', 'Plain and modern.'],
      ['textbook', 'Textbook', 'Serif type, like a printed book.'],
      ['notebook', 'Notebook', 'Ruled lines, like paper.'],
      ['compact', 'Compact', 'Smaller and tighter, for revision.'],
    ];
    const current = store.state.settings.noteStyle || 'clean';
    const last = store.state.settings.lastBackup;
    const file = h('input', {
      type: 'file', accept: '.json,application/json', hidden: true,
      onChange: () => file.files[0] && close({ restore: file.files[0] }),
    });
    const theme = noteTheme();
    const accent = h('input', {
      type: 'color', class: 'color-input', id: 'accent-input',
      value: store.state.settings.noteAccent || DEFAULT_ACCENT,
      onChange: () => store.setSetting('noteAccent', accent.value),
    });
    return [
      h('fieldset', { class: 'menu-section' },
        h('legend', null, 'Note background'),
        h('div', { class: 'style-grid' }, [['paper', 'Paper', 'Light sheet, like a printout.'], ['dark', 'Dark', 'Navy, like the rest of the site.']]
          .map(([value, label, desc]) => h('label', { class: 'style-opt', 'data-theme-opt': value },
            h('input', { type: 'radio', name: 'ntheme', value, checked: value === theme, onChange: () => store.setSetting('noteTheme', value) }),
            h('span', { class: 'style-sample', 'aria-hidden': 'true' }, 'Aa'),
            h('span', { class: 'style-text' }, h('strong', null, label), h('span', { class: 'muted small' }, desc))))),
        h('div', { class: 'accent-row' },
          h('label', { for: 'accent-input' }, h('strong', null, 'Accent colour'), h('span', { class: 'muted small' }, 'Used for every note\'s banner and headings.')),
          accent,
          h('button', { type: 'button', class: 'btn btn-sm btn-quiet', onClick: () => { accent.value = DEFAULT_ACCENT; store.setSetting('noteAccent', DEFAULT_ACCENT); } }, 'Reset'))),
      h('fieldset', { class: 'menu-section' },
        h('legend', null, 'Note style'),
        h('p', { class: 'muted small' }, 'Changes only how notes look. The notes themselves are never changed.'),
        h('div', { class: 'style-grid' }, styles.map(([value, label, desc]) => h('label', { class: 'style-opt', 'data-style': value },
          h('input', { type: 'radio', name: 'nstyle', value, checked: value === current, onChange: () => store.setSetting('noteStyle', value) }),
          h('span', { class: 'style-sample', 'aria-hidden': 'true' }, 'Aa'),
          h('span', { class: 'style-text' }, h('strong', null, label), h('span', { class: 'muted small' }, desc)))))),
      syncSection(close),
      h('section', { class: 'menu-section' },
        h('h3', null, 'Backup'),
        h('p', { class: 'muted small' }, last
          ? `Last backup ${relTime(last)}. A backup is one file with all your notes and images. Keep copies somewhere safe, such as OneDrive.`
          : 'No backup yet. A backup is one file with all your notes and images. Keep copies somewhere safe, such as OneDrive.'),
        h('div', { class: 'btn-row' },
          h('button', {
            type: 'button', class: 'btn btn-primary',
            onClick: async () => {
              const r = await downloadBackup();
              close();
              toast(`Backup downloaded: ${r.notes} notes and ${r.images} images.`);
            },
          }, icon('download'), 'Download backup'),
          h('button', { type: 'button', class: 'btn', onClick: () => file.click() }, icon('upload'), 'Restore from a backup'),
          file)),
      h('section', { class: 'menu-section' },
        h('h3', null, 'Credits'),
        h('p', { class: 'muted small' },
          '3D brain: "Brain, Male" (3DPX-020960) by the Human Reference Atlas (HRA), built from the Allen Human Brain Atlas, via ',
          h('a', { href: 'https://3d.nih.gov/entries/20960', target: '_blank', rel: 'noopener' }, 'NIH 3D'),
          '. Licensed ',
          h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY 4.0'),
          '. Simplified and compressed for the web.'),
        h('p', { class: 'muted small' },
          '3D spinal cord: "Spinal Cord, Male" (3DPX-021018) by the Human Reference Atlas (HRA), built from Visible Human Male data (National Library of Medicine), via ',
          h('a', { href: 'https://3d.nih.gov/entries/21018', target: '_blank', rel: 'noopener' }, 'NIH 3D'),
          '. Licensed ',
          h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY 4.0'),
          '.'),
        h('p', { class: 'muted small' },
          '3D vertebrae: "Spine_Human Skeleton" (3DPX-016835) by My Segmenter, via ',
          h('a', { href: 'https://3d.nih.gov/entries/16835', target: '_blank', rel: 'noopener' }, 'NIH 3D'),
          '. Licensed ',
          h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noopener' }, 'CC BY 4.0'),
          '. Simplified and fitted around the spinal cord.'),
        h('p', { class: 'muted small' }, 'Built with three.js and TOAST UI Editor (both MIT licence).')),
    ];
  });
  if (result?.restore) restoreFrom(result.restore);
}

// ============================================================================
// Sync with GitHub
// ============================================================================
function initSync() {
  const btn = $('#btn-sync');
  btn.addEventListener('click', () => {
    if (['error'].includes(sync.getStatus().state)) openMenu();
    else sync.syncNow();
  });
  sync.onStatus((st) => {
    btn.hidden = st.state === 'off';
    const look = {
      idle: ['cloudCheck', `Synced with GitHub${st.lastSync ? ` ${relTime(st.lastSync)}` : ''}. Click to sync now.`],
      syncing: ['sync', 'Syncing with GitHub…'],
      offline: ['cloudOff', st.message || 'Offline'],
      error: ['cloudAlert', `Sync problem: ${st.message}`],
      off: ['cloud', 'Sync is off'],
    }[st.state];
    btn.dataset.state = st.state;
    btn.setAttribute('aria-label', look[1]);
    btn.title = look[1];
    fill(btn, icon(look[0]));
    document.dispatchEvent(new CustomEvent('sync-status'));
  });
  sync.init({
    beforeSync: () => editorSession?.flush(),
    afterRemote: (changedNotes) => {
      const [kind, id, mode] = (ui.view?.key || '').split('/');
      const editing = kind === 'n' && mode === 'e';
      if (editing && changedNotes.has(id)) {
        route();
        toast('This note was just updated from your other device.');
      } else if (!editing) {
        route();
      }
    },
  });
}

function syncSection(closeMenu) {
  const box = h('section', { class: 'menu-section sync-section' });
  const render = () => {
    const st = sync.getStatus();
    if (!sync.isConnected()) {
      const repo = h('input', { class: 'input', id: 'sync-repo', placeholder: 'yourname/brain-notes', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
      const key = h('input', { class: 'input', id: 'sync-key', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: 'false' });
      const err = h('p', { class: 'field-error', role: 'alert', hidden: true });
      const go = h('button', { type: 'submit', class: 'btn btn-primary' }, icon('cloud'), 'Connect');
      fill(box,
        h('h3', null, 'Sync with GitHub'),
        h('p', { class: 'muted small' }, 'Keep the same notes on your phone and computer. They are saved in a private GitHub repository that only you can open.'),
        h('form', {
          class: 'sync-form',
          onSubmit: async (e) => {
            e.preventDefault();
            err.hidden = true;
            go.disabled = true;
            fill(go, icon('sync', 'spin'), 'Connecting…');
            try {
              await sync.connect(repo.value, key.value);
              toast('Connected. Your notes now sync with GitHub.');
              render();
            } catch (ex) {
              err.textContent = ex.message;
              err.hidden = false;
              go.disabled = false;
              fill(go, icon('cloud'), 'Connect');
            }
          },
        },
        h('label', { class: 'field', for: 'sync-repo' }, h('span', null, 'Private repository'), repo),
        h('label', { class: 'field', for: 'sync-key' }, h('span', null, 'Access key'), key,
          h('span', { class: 'muted small' }, 'The key is kept only in this browser, on this device.')),
        err,
        h('div', { class: 'btn-row' }, go,
          h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { closeMenu(); syncHelp(); } }, icon('info'), 'How to set this up'))));
      return;
    }
    const line = {
      idle: st.lastSync ? `Last synced ${relTime(st.lastSync)}.` : 'Ready.',
      syncing: 'Syncing now…',
      offline: st.message,
      error: st.message,
    }[st.state] || '';
    fill(box,
      h('h3', null, 'Sync with GitHub'),
      h('p', { class: 'small' }, 'Connected to ', h('strong', null, sync.repoName()), '.'),
      h('p', { class: `small ${st.state === 'error' ? 'sync-error' : 'muted'}`, role: 'status' }, line),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn-primary', disabled: st.state === 'syncing', onClick: () => sync.syncNow() }, icon('sync'), 'Sync now'),
        h('button', {
          type: 'button', class: 'btn',
          onClick: async () => {
            closeMenu();
            const ok = await confirmDialog({
              title: 'Disconnect this device?',
              body: 'Your notes stay on this device and on GitHub. This device just stops syncing until you connect it again.',
              confirm: 'Disconnect', danger: false,
            });
            if (ok) { await sync.disconnect(); toast('This device no longer syncs.'); }
          },
        }, 'Disconnect this device'),
        h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { keyOpen = !keyOpen; render(); } }, 'Change access key')),
      keyOpen && keyForm());
  };
  let keyOpen = false;
  const keyForm = () => {
    const key = h('input', { class: 'input', id: 'sync-newkey', type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: 'false' });
    const err = h('p', { class: 'field-error', role: 'alert', hidden: true });
    setTimeout(() => key.focus());
    return h('form', {
      class: 'sync-form',
      onSubmit: async (e) => {
        e.preventDefault();
        try { await sync.changeToken(key.value); keyOpen = false; toast('New access key saved.'); render(); } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      },
    },
    h('label', { class: 'field', for: 'sync-newkey' }, h('span', null, 'New access key'), key),
    err,
    h('div', { class: 'btn-row' }, h('button', { type: 'submit', class: 'btn btn-primary btn-sm' }, 'Save key')));
  };
  render();
  const onStatus = () => { if (!box.isConnected) document.removeEventListener('sync-status', onStatus); else if (!box.querySelector('.sync-form')) render(); };
  document.addEventListener('sync-status', onStatus);
  return box;
}

function syncHelp() {
  openDialog('Setting up sync', () => [
    h('p', null, 'You do this once. It takes about 10 minutes.'),
    h('ol', { class: 'help-steps' },
      h('li', null, h('strong', null, 'Make a GitHub account'), ' at ', h('a', { href: 'https://github.com/signup', target: '_blank', rel: 'noopener' }, 'github.com/signup'), ' (free).'),
      h('li', null, h('strong', null, 'Make a private repository'), ' for your notes: go to ', h('a', { href: 'https://github.com/new', target: '_blank', rel: 'noopener' }, 'github.com/new'),
        ', name it ', h('code', null, 'brain-notes'), ', choose ', h('strong', null, 'Private'), ', and press "Create repository".'),
      h('li', null, h('strong', null, 'Make an access key'), ' at ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'GitHub: new fine-grained token'), '.',
        h('ul', null,
          h('li', null, 'Name: ', h('code', null, 'Brain Atlas'), '. Expiration: the longest offered (you can renew it later).'),
          h('li', null, 'Repository access: ', h('strong', null, 'Only select repositories'), ', then pick ', h('code', null, 'brain-notes'), '.'),
          h('li', null, 'Permissions: find ', h('strong', null, 'Contents'), ' and set it to ', h('strong', null, 'Read and write'), '. Leave everything else as it is.'),
          h('li', null, 'Press "Generate token" and copy the key (it starts with ', h('code', null, 'github_pat_'), '). GitHub shows it only once, so save it in your password manager.'))),
      h('li', null, h('strong', null, 'Connect'), ': in Settings, type ', h('code', null, 'yourname/brain-notes'), ', paste the key, and press Connect. Do the same on your phone.')),
    h('p', { class: 'muted small' }, 'The key only opens the brain-notes repository and nothing else in your account. You can cancel it on GitHub at any time.'),
  ], { wide: true });
}

async function restoreFrom(file) {
  let backup;
  try { backup = await readBackup(file); } catch (err) { toast(err.message, { ms: 7000 }); return; }
  const { counts, exportedAt } = backup;
  const ok = await confirmDialog({
    title: 'Replace everything with this backup?',
    body: `Backup from ${new Date(exportedAt).toLocaleString()}: ${counts.parts} parts, ${counts.notes} notes, ${counts.images} images. Everything currently in Brain Atlas on this device will be replaced. Download a backup first if you want to keep it.`,
    confirm: 'Replace with backup',
  });
  if (!ok) return;
  await backup.apply();
  ui.focusedPart = undefined;
  location.hash = '#/';
  route();
  toast(`Restored ${counts.notes} notes.`);
}

// ============================================================================
// First-visit hint
// ============================================================================
function showHintOnce() {
  if (store.state.settings.hintSeen) return;
  $('#hint').hidden = false;
}
function hideHint() {
  const hint = $('#hint');
  if (hint.hidden) return;
  hint.classList.add('fade');
  setTimeout(() => { hint.hidden = true; }, 400);
  store.setSetting('hintSeen', true);
}
