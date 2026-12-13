// All saving and loading happens here.
// Data lives in the browser's built-in database (IndexedDB), which survives
// closing the browser. Notes are stored as Markdown text; images separately.
//
// Shapes:
//   part  { id, name, color, function, location, deep, meshPattern, position, normal, order, createdAt, updatedAt, deleted? }
//   sub   { id, partId, name, order, createdAt, updatedAt, deleted? }
//   note  { id, subId, title, body (Markdown), order, createdAt, updatedAt, deleted? }
//   image key "img/<id>.<ext>" -> Blob
// Deleted items are kept with deleted:true so "Undo" works and future syncing
// can tell a deletion apart from a missing item.

import { DEFAULT_PARTS, ADDED_PARTS } from './seed.js';

const DB_NAME = 'brain-atlas';
const DB_VERSION = 1;
export const STORES = ['parts', 'subs', 'notes'];

let dbPromise;
function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images');
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(store, mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    let request;
    try { request = fn(tx.objectStore(store)); } catch (e) { reject(e); return; }
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}

export const idb = {
  getAll: (s) => run(s, 'readonly', (o) => o.getAll()),
  get: (s, k) => run(s, 'readonly', (o) => o.get(k)),
  keys: (s) => run(s, 'readonly', (o) => o.getAllKeys()),
  put: (s, v, k) => run(s, 'readwrite', (o) => (k === undefined ? o.put(v) : o.put(v, k))),
  del: (s, k) => run(s, 'readwrite', (o) => o.delete(k)),
  clear: (s) => run(s, 'readwrite', (o) => o.clear()),
};

// ---- In-memory copy -------------------------------------------------------
export const state = { parts: new Map(), subs: new Map(), notes: new Map(), settings: {} };
const listeners = new Set();
export const onChange = (fn) => listeners.add(fn);
const emit = (what, detail) => listeners.forEach((fn) => fn(what, detail));

export const uid = () => {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(b, (x) => (x % 36).toString(36)).join('');
};
const now = () => new Date().toISOString();
const slug = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const byOrder = (a, b) => (a.order - b.order) || a.name?.localeCompare?.(b.name) || 0;

export async function load() {
  for (const s of STORES) {
    state[s].clear();
    (await idb.getAll(s)).forEach((x) => state[s].set(x.id, x));
  }
  state.settings = (await idb.get('meta', 'settings')) || {};
  if (!(await idb.get('meta', 'seeded'))) await seed();
  else await addNewParts();
}

/** One starting part with its sub-categories (fixed ids, so every device makes the same ones). */
async function putDefault(p, order, stamp) {
  const part = {
    id: p.id, name: p.name, color: p.color, function: p.function, location: p.location,
    deep: !!p.deep, meshPattern: p.meshPattern, anchorPattern: p.anchorPattern || null, position: null, normal: null,
    order, createdAt: stamp, updatedAt: stamp,
  };
  if (p.viewRadius) part.viewRadius = p.viewRadius;
  if (p.anchorFromSide) part.anchorFromSide = true;
  await put('parts', part);
  let so = 0;
  for (const name of p.subs) await put('subs', { id: `${part.id}-${slug(name)}`, partId: part.id, name, order: so++, createdAt: stamp, updatedAt: stamp });
}

async function seed() {
  let order = 0;
  for (const p of DEFAULT_PARTS) await putDefault(p, order++, now());
  await idb.put('meta', ADDED_PARTS, 'added-parts');
  await idb.put('meta', true, 'seeded');
}

/** Add parts that came with an update (e.g. the spinal cord) to an existing atlas, once. */
async function addNewParts() {
  const done = (await idb.get('meta', 'added-parts')) || [];
  const todo = ADDED_PARTS.filter((id) => !done.includes(id));
  if (!todo.length) return;
  for (const id of todo) {
    const p = DEFAULT_PARTS.find((x) => x.id === id);
    // Skip if it is already here (e.g. it arrived from another device), or was deleted on purpose.
    if (p && !state.parts.has(id)) await putDefault(p, nextOrder([...state.parts.values()]), now());
  }
  await idb.put('meta', [...done, ...todo], 'added-parts');
}

async function put(store, obj) {
  state[store].set(obj.id, obj);
  await idb.put(store, obj);
}

async function save(store, obj, { touch = true } = {}) {
  if (touch) obj.updatedAt = now();
  await put(store, obj);
  emit(store);
  return obj;
}

// ---- Queries ---------------------------------------------------------------
const live = (store) => [...state[store].values()].filter((x) => !x.deleted);
export const getPart = (id) => { const x = state.parts.get(id); return x && !x.deleted ? x : null; };
export const getSub = (id) => { const x = state.subs.get(id); return x && !x.deleted ? x : null; };
export const getNote = (id) => { const x = state.notes.get(id); return x && !x.deleted ? x : null; };
export const partsList = () => live('parts').sort(byOrder);
export const subsOf = (partId) => live('subs').filter((s) => s.partId === partId).sort(byOrder);
export const notesOf = (subId) => live('notes').filter((n) => n.subId === subId)
  .sort((a, b) => (a.order - b.order) || a.createdAt.localeCompare(b.createdAt));
export const allNotes = () => live('notes');
export const allSubs = () => live('subs');
export function countNotesInPart(partId) {
  const subIds = new Set(subsOf(partId).map((s) => s.id));
  return live('notes').filter((n) => subIds.has(n.subId)).length;
}

// ---- Changes ----------------------------------------------------------------
const nextOrder = (items) => (items.length ? Math.max(...items.map((x) => x.order || 0)) + 1 : 0);

export function addPart({ name, color, position = null, normal = null }) {
  return save('parts', {
    id: uid(), name, color, function: '', location: '', deep: false, meshPattern: null,
    position, normal, order: nextOrder(live('parts')), createdAt: now(),
  });
}
export const updatePart = (id, patch, opts) => save('parts', { ...state.parts.get(id), ...patch }, opts);

export function addSub(partId, name) {
  return save('subs', { id: uid(), partId, name, order: nextOrder(subsOf(partId)), createdAt: now() });
}
export const updateSub = (id, patch) => save('subs', { ...state.subs.get(id), ...patch });

export function addNote(subId, title = '') {
  return save('notes', { id: uid(), subId, title, body: '', order: nextOrder(notesOf(subId)), createdAt: now() });
}
export const updateNote = (id, patch) => save('notes', { ...state.notes.get(id), ...patch });

/** Soft-delete an item and everything inside it. Returns a list for undo(). */
export async function remove(store, id) {
  const hits = [[store, id]];
  if (store === 'parts') {
    for (const s of subsOf(id)) { hits.push(['subs', s.id]); notesOf(s.id).forEach((n) => hits.push(['notes', n.id])); }
  } else if (store === 'subs') {
    notesOf(id).forEach((n) => hits.push(['notes', n.id]));
  }
  for (const [s, i] of hits) await save(s, { ...state[s].get(i), deleted: true });
  return hits;
}
export async function undoRemove(hits) {
  for (const [s, i] of hits) {
    const { deleted, ...rest } = state[s].get(i);
    await save(s, rest);
  }
}

// ---- Images -------------------------------------------------------------------
export async function saveImage(blob) {
  const ext = ({ 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/svg+xml': 'svg' })[blob.type] || 'bin';
  const key = `img/${uid()}.${ext}`;
  await idb.put('images', blob, key);
  return key;
}
export const getImage = (key) => idb.get('images', key);

/** Shrink big photos so the database stays small. Keeps PNG diagrams sharp. */
export async function prepareImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const max = 2000;
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 400_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const out = await new Promise((r) => canvas.toBlob(r, 'image/webp', 0.88));
    return out && out.size < file.size ? out : file;
  } catch {
    return file;
  }
}

// ---- Settings -----------------------------------------------------------------
export async function setSetting(key, value) {
  state.settings = { ...state.settings, [key]: value };
  await idb.put('meta', state.settings, 'settings');
  emit('settings', key);
}

/** Ask the browser never to clear this site's data on its own. */
export async function requestPersist() {
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {}
}

// ---- Used by sync.js -------------------------------------------------------------
/** Save records that came from GitHub, without changing their dates. */
export async function applyRemote({ puts = [], images = [], settings = {} }) {
  for (const [s, obj] of puts) await put(s, obj);
  for (const [key, blob] of images) await idb.put('images', blob, key);
  if (Object.keys(settings).length) {
    state.settings = { ...state.settings, ...settings };
    await idb.put('meta', state.settings, 'settings');
  }
  if (puts.length || images.length || Object.keys(settings).length) emit('all');
}

/** A new device takes GitHub's brain parts and sub-categories instead of its own starting set. */
export async function replaceStructure(parts, subs) {
  for (const s of ['parts', 'subs']) { await idb.clear(s); state[s].clear(); }
  for (const p of parts) await put('parts', p);
  for (const x of subs) await put('subs', x);
}

// ---- Whole-database replace (used by restore) ---------------------------------
export async function replaceAll({ parts, subs, notes, images, settings }) {
  for (const s of [...STORES, 'images']) await idb.clear(s);
  for (const p of parts) await idb.put('parts', p);
  for (const s of subs) await idb.put('subs', s);
  for (const n of notes) await idb.put('notes', n);
  for (const [key, blob] of images) await idb.put('images', blob, key);
  if (settings) await idb.put('meta', settings, 'settings');
  await idb.put('meta', true, 'seeded');
  await load();
  emit('all');
}
