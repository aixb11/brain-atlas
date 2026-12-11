// Syncing with a private GitHub repository, so every device has the same notes.
//
// What the repository looks like (plain files you can read on github.com):
//   README.md          a short explanation
//   atlas.json         brain parts, sub-categories and the note-look settings
//   notes/<id>.md      one file per note: a small header, then the Markdown text
//   img/<name>         images used in notes
// GitHub keeps every earlier version, so nothing that was ever synced is lost.
//
// How a sync works: for each file we compare three versions, "this device",
// "GitHub", and "what both had at the last sync". Whichever side changed wins.
// If BOTH changed the same note, the newer one keeps its place and the other is
// saved next to it as "(conflict copy)". Nothing is thrown away.
//
// The access key lives only in this browser's storage on this device. It is
// never put in backups and is sent only to api.github.com.

import * as store from './store.js';

const API = 'https://api.github.com';
const SYNCED_SETTINGS = ['noteTheme', 'noteAccent', 'noteStyle'];
const NOTE_FIRST = ['id', 'subId', 'title', 'order', 'layout', 'createdAt', 'updatedAt', 'sources'];
const enc = new TextEncoder();
const dec = new TextDecoder();

let cfg = null;                 // { repo, token, branch, head, files, baseAtlas, lastSync }
let hooks = {};
let running = null;
let again = false;
let applying = false;
let timer = null;
const status = { state: 'off', message: '', lastSync: null };
const listeners = new Set();

export const onStatus = (fn) => { listeners.add(fn); fn(status); };
export const getStatus = () => status;
export const isConnected = () => !!cfg;
export const repoName = () => cfg?.repo || '';

function setStatus(state, message = '') {
  status.state = state;
  status.message = message;
  status.lastSync = cfg?.lastSync || null;
  listeners.forEach((fn) => fn(status));
}

const saveCfg = () => store.idb.put('meta', cfg, 'sync');

// ---------------------------------------------------------------------------
// Start-up and scheduling
// ---------------------------------------------------------------------------
export async function init(h) {
  hooks = h || {};
  cfg = (await store.idb.get('meta', 'sync')) || null;
  store.onChange(() => { if (cfg && !applying) schedule(4000); });
  window.addEventListener('online', () => cfg && schedule(500));
  document.addEventListener('visibilitychange', () => {
    if (!cfg) return;
    if (document.visibilityState === 'visible') schedule(500);    // fetch what the other device did
    else if (timer) { clearTimeout(timer); timer = null; syncNow(); }  // send changes before the tab sleeps
  });
  setInterval(() => { if (cfg && document.visibilityState === 'visible') syncNow(); }, 5 * 60 * 1000);
  if (cfg) { setStatus('idle'); schedule(300); } else setStatus('off');
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(() => { timer = null; syncNow(); }, ms);
}

export function syncNow() {
  if (!cfg) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      if (!navigator.onLine) { setStatus('offline', 'Offline. Changes are kept on this device and sent when you are back online.'); break; }
      setStatus('syncing');
      try {
        let tries = 0;
        while (!(await syncOnce())) if (++tries >= 3) throw new Error('GitHub kept changing during the sync. It will try again shortly.');
        setStatus('idle');
      } catch (err) {
        console.warn('Sync failed:', err);
        setStatus(err.offline ? 'offline' : 'error', friendly(err));
        if (err.status === 401) break;
        schedule(60_000);
        break;
      }
    } while (again);
    running = null;
  })();
  return running;
}

function friendly(err) {
  if (err.offline) return 'Could not reach GitHub. Changes are kept on this device and sent later.';
  if (err.status === 401) return 'GitHub did not accept the access key. It may have expired: make a new one and connect again.';
  if (err.status === 403 && /rate limit/i.test(err.detail || '')) return 'GitHub asked to slow down. It will try again in a minute.';
  if (err.status === 403) return 'The access key can read but not save. On GitHub, give it "Contents: Read and write" for this repository.';
  if (err.status === 404) return 'Repository not found, or the access key is not allowed to see it.';
  return err.message || 'Something went wrong while syncing.';
}

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------
export function parseRepo(text) {
  const t = (text || '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const m = t.match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** Checks the repository and key, then runs the first sync. Throws a readable Error. */
export async function connect(repoText, tokenText) {
  const repo = parseRepo(repoText);
  if (!repo) throw new Error('Write the repository as yourname/brain-notes (or paste its github.com address).');
  const token = (tokenText || '').trim();
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) throw new Error('That does not look like a GitHub access key. It starts with "github_pat_".');
  let info;
  try {
    info = await gh(`/repos/${repo}`, {}, token);
  } catch (err) {
    throw new Error(friendly(err));
  }
  if (!info.private) throw new Error('This repository is public, so anyone could read your notes. On GitHub, make it private first (Settings, then "Change visibility").');
  cfg = { repo, token, branch: info.default_branch || 'main', head: null, files: {}, baseAtlas: null, lastSync: null };
  await saveCfg();
  setStatus('idle');
  await syncNow();
  if (status.state === 'error') {
    const message = status.message;
    await disconnect();
    throw new Error(message);
  }
}

/** Swap in a new access key (e.g. the old one expired), keeping everything else. */
export async function changeToken(tokenText) {
  const token = (tokenText || '').trim();
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) throw new Error('That does not look like a GitHub access key. It starts with "github_pat_".');
  try { await gh(`/repos/${cfg.repo}`, {}, token); } catch (err) { throw new Error(friendly(err)); }
  cfg.token = token;
  await saveCfg();
  await syncNow();
  if (status.state === 'error') throw new Error(status.message);
}

export async function disconnect() {
  clearTimeout(timer);
  cfg = null;
  await store.idb.del('meta', 'sync');
  setStatus('off');
}

// ---------------------------------------------------------------------------
// GitHub API
// ---------------------------------------------------------------------------
async function gh(path, { method = 'GET', body } = {}, token = cfg?.token) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    const err = new Error('offline');
    err.offline = true;
    throw err;
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data.message || `GitHub error ${res.status}`);
    err.status = res.status;
    err.detail = data.message || '';
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

const R = () => `/repos/${cfg.repo}`;

async function getHead() {
  try {
    return (await gh(`${R()}/git/ref/heads/${encodeURIComponent(cfg.branch)}`)).object.sha;
  } catch (err) {
    if (err.status === 409 || err.status === 404) return null;   // empty repository
    throw err;
  }
}

const README = `# Brain Atlas notes

This private repository holds the notes from your Brain Atlas website.
The site keeps it up to date by itself; you don't need to change anything here.

- \`atlas.json\`: brain parts, sub-categories and note-look settings
- \`notes/\`: one Markdown file per note
- \`img/\`: images used in notes

GitHub keeps every earlier version (see "History"), so old versions can always be found.
Keep this repository **private**.
`;

async function initRepo() {
  await gh(`${R()}/contents/README.md`, { method: 'PUT', body: { message: 'Start Brain Atlas notes', content: b64(enc.encode(README)) } });
}

async function readText(sha) {
  const blob = await gh(`${R()}/git/blobs/${sha}`);
  return dec.decode(unb64(blob.content)).replace(/\r\n/g, '\n');
}

// ---------------------------------------------------------------------------
// Helpers: hashing, base64, file formats
// ---------------------------------------------------------------------------
async function gitSha(bytes) {
  const head = enc.encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(text) {
  const s = atob(text.replace(/\s/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** JSON with keys in a fixed order, so the same data always gives the same text. */
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  return v;
}
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export function noteToFile(n) {
  const { body = '', deleted, ...meta } = n;
  const keys = [...NOTE_FIRST.filter((k) => k in meta), ...Object.keys(meta).filter((k) => !NOTE_FIRST.includes(k)).sort()];
  return `---\n${keys.map((k) => `${k}: ${JSON.stringify(meta[k])}`).join('\n')}\n---\n\n${body}\n`;
}

export function fileToNote(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/);
  if (!m) return null;
  const note = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(': ');
    if (i < 1) continue;
    try { note[line.slice(0, i)] = JSON.parse(line.slice(i + 2)); } catch { note[line.slice(0, i)] = line.slice(i + 2); }
  }
  note.body = m[2].endsWith('\n') ? m[2].slice(0, -1) : m[2];
  return note.id ? note : null;
}

function localAtlas() {
  const byId = (a, b) => a.id.localeCompare(b.id);
  return {
    format: 'brain-atlas',
    version: 1,
    settings: Object.fromEntries(SYNCED_SETTINGS.filter((k) => store.state.settings[k] != null).map((k) => [k, store.state.settings[k]])),
    parts: [...store.state.parts.values()].sort(byId),
    subs: [...store.state.subs.values()].sort(byId),
  };
}
const atlasText = (a) => `${JSON.stringify(canon(a), null, 2)}\n`;

const MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml' };
const isNotePath = (p) => /^notes\/[^/]+\.md$/.test(p);

// ---------------------------------------------------------------------------
// One sync. Returns false if GitHub changed meanwhile (then it is run again).
// ---------------------------------------------------------------------------
async function syncOnce() {
  await hooks.beforeSync?.();

  let head = await getHead();
  if (!head) { await initRepo(); head = await getHead(); }
  const commit = await gh(`${R()}/git/commits/${head}`);
  const tree = await gh(`${R()}/git/trees/${commit.tree.sha}?recursive=1`);
  const remote = new Map(tree.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
  const firstSync = !cfg.head;
  const base = firstSync ? {} : (cfg.files || {});

  const push = [];          // tree entries to commit
  const puts = [];          // [store, record] to save on this device
  const changedNotes = new Set();
  const now = new Date().toISOString();
  const copyOf = (n) => ({ ...n, id: store.uid(), title: `${n.title || 'Untitled note'} (conflict copy)`, updatedAt: now, deleted: undefined });

  // ---- Brain parts, sub-categories and settings (atlas.json) ----
  const local = localAtlas();
  const remoteAtlas = remote.has('atlas.json') ? JSON.parse(await readText(remote.get('atlas.json'))) : null;
  const baseAtlas = firstSync ? null : cfg.baseAtlas;
  // A new device with no notes of its own simply takes everything from GitHub.
  const adopt = firstSync && remoteAtlas && store.allNotes().length === 0;
  let merged;
  if (adopt) {
    merged = { ...remoteAtlas, settings: { ...remoteAtlas.settings } };
  } else {
    merged = { format: 'brain-atlas', version: 1, settings: {}, parts: [], subs: [] };
    for (const kind of ['parts', 'subs']) {
      const L = new Map(local[kind].map((x) => [x.id, x]));
      const B = new Map((baseAtlas?.[kind] || []).map((x) => [x.id, x]));
      const Rm = new Map((remoteAtlas?.[kind] || []).map((x) => [x.id, x]));
      for (const id of new Set([...L.keys(), ...Rm.keys()])) {
        const l = L.get(id), b = B.get(id), r = Rm.get(id);
        let pick;
        if (!r || same(l, r)) pick = l;
        else if (!l || same(l, b)) pick = r;
        else if (same(r, b)) pick = l;
        else if (!b) pick = r;                                      // both new: GitHub's copy wins
        else pick = (r.updatedAt || '') > (l.updatedAt || '') ? r : l;
        merged[kind].push(pick);
      }
      merged[kind].sort((a, b) => a.id.localeCompare(b.id));
    }
    for (const k of SYNCED_SETTINGS) {
      const l = local.settings[k], b = baseAtlas?.settings?.[k], r = remoteAtlas?.settings?.[k];
      const v = r === undefined || l === r ? l : (l === b || l === undefined ? r : l);
      if (v !== undefined) merged.settings[k] = v;
    }
  }
  for (const kind of ['parts', 'subs']) {
    const L = new Map(local[kind].map((x) => [x.id, x]));
    for (const x of merged[kind]) if (!same(L.get(x.id), x)) puts.push([kind, x]);
  }
  const settingsPatch = {};
  for (const k of SYNCED_SETTINGS) if (merged.settings[k] !== undefined && merged.settings[k] !== store.state.settings[k]) settingsPatch[k] = merged.settings[k];
  const mergedText = atlasText(merged);
  if (!remote.has('atlas.json') || remote.get('atlas.json') !== await gitSha(enc.encode(mergedText))) {
    push.push({ path: 'atlas.json', mode: '100644', type: 'blob', content: mergedText });
  }

  // ---- Notes ----
  const localNotes = new Map();
  for (const n of store.state.notes.values()) {
    if (n.deleted) continue;
    const text = noteToFile(n);
    localNotes.set(`notes/${n.id}.md`, { n, text, sha: await gitSha(enc.encode(text)) });
  }
  const paths = new Set([...localNotes.keys(), ...Object.keys(base).filter(isNotePath), ...[...remote.keys()].filter(isNotePath)]);
  const snapshot = new Map([...localNotes.values()].map(({ n }) => [n.id, n.updatedAt]));
  const takeRemote = (note) => {
    // If you edited this note while the sync was running, keep your version and add GitHub's as a copy.
    const cur = store.state.notes.get(note.id);
    if (cur && !cur.deleted && cur.updatedAt !== snapshot.get(note.id)) {
      const c = copyOf(note);
      puts.push(['notes', c]);
      push.push({ path: `notes/${c.id}.md`, mode: '100644', type: 'blob', content: noteToFile(c) });
    } else {
      puts.push(['notes', note]);
      changedNotes.add(note.id);
    }
  };
  for (const path of paths) {
    const l = localNotes.get(path), L = l?.sha ?? null, B = base[path] ?? null, Rs = remote.get(path) ?? null;
    if (L === Rs) continue;
    const id = path.slice(6, -3);
    const pushLocal = () => push.push(L
      ? { path, mode: '100644', type: 'blob', content: l.text }
      : { path, mode: '100644', type: 'blob', sha: null });
    const pullRemote = async () => {
      if (Rs) { const note = fileToNote(await readText(Rs)); if (note) takeRemote(note); return; }
      const cur = store.state.notes.get(id);
      if (cur && !cur.deleted) { puts.push(['notes', { ...cur, deleted: true }]); changedNotes.add(id); }
    };
    if (L === B) await pullRemote();            // changed on GitHub only
    else if (Rs === B) pushLocal();             // changed on this device only
    else if (!L) await pullRemote();            // deleted here, edited there: keep the edited note
    else if (!Rs) pushLocal();                  // deleted there, edited here: keep the edited note
    else {
      // Changed in both places: newer one stays, the other becomes a copy.
      const rNote = fileToNote(await readText(Rs));
      if (!rNote) { pushLocal(); continue; }
      const remoteNewer = (rNote.updatedAt || '') > (l.n.updatedAt || '');
      const loser = remoteNewer ? l.n : rNote;
      if (remoteNewer) takeRemote(rNote);
      else pushLocal();
      const c = copyOf(loser);
      puts.push(['notes', c]);
      push.push({ path: `notes/${c.id}.md`, mode: '100644', type: 'blob', content: noteToFile(c) });
    }
  }

  // ---- Images (never change once saved, so only new ones move) ----
  const localImages = new Set(await store.idb.keys('images'));
  const downloads = [];
  for (const [path, sha] of remote) {
    if (!path.startsWith('img/') || localImages.has(path)) continue;
    const blob = await gh(`${R()}/git/blobs/${sha}`);
    const ext = path.split('.').pop().toLowerCase();
    downloads.push([path, new Blob([unb64(blob.content)], { type: MIME[ext] || 'application/octet-stream' })]);
  }
  for (const key of localImages) {
    if (remote.has(key) || !/^img\/[^/]+$/.test(key)) continue;
    const blob = await store.getImage(key);
    if (!blob) continue;
    const made = await gh(`${R()}/git/blobs`, { method: 'POST', body: { content: b64(new Uint8Array(await blob.arrayBuffer())), encoding: 'base64' } });
    push.push({ path: key, mode: '100644', type: 'blob', sha: made.sha });
  }

  // ---- Save GitHub's changes on this device ----
  applying = true;
  try {
    if (adopt) await store.replaceStructure(merged.parts, merged.subs);
    await store.applyRemote({ puts: adopt ? puts.filter(([k]) => k === 'notes') : puts, images: downloads, settings: settingsPatch });
  } finally {
    applying = false;
  }

  // ---- Send this device's changes to GitHub as one commit ----
  let newHead = head, treeSha = commit.tree.sha;
  if (push.length) {
    const newTree = await gh(`${R()}/git/trees`, { method: 'POST', body: { base_tree: commit.tree.sha, tree: push } });
    const device = navigator.userAgentData?.platform || (/Android|iPhone|iPad/.exec(navigator.userAgent)?.[0]) || 'browser';
    const made = await gh(`${R()}/git/commits`, { method: 'POST', body: { message: `Notes updated from ${device}`, tree: newTree.sha, parents: [head] } });
    try {
      await gh(`${R()}/git/refs/heads/${encodeURIComponent(cfg.branch)}`, { method: 'PATCH', body: { sha: made.sha, force: false } });
    } catch (err) {
      if (err.status === 422 || err.status === 409) return false;   // another device synced first: start again
      throw err;
    }
    newHead = made.sha;
    treeSha = newTree.sha;
  }
  const finalTree = treeSha === commit.tree.sha ? tree : await gh(`${R()}/git/trees/${treeSha}?recursive=1`);

  cfg.head = newHead;
  cfg.files = Object.fromEntries(finalTree.tree.filter((e) => e.type === 'blob' && (isNotePath(e.path) || e.path === 'atlas.json')).map((e) => [e.path, e.sha]));
  cfg.baseAtlas = merged;
  cfg.lastSync = new Date().toISOString();
  await saveCfg();
  if (puts.length || downloads.length || Object.keys(settingsPatch).length) hooks.afterRemote?.(changedNotes);
  return true;
}
