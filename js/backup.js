// Backup and restore. A backup is ONE file containing every part, sub-category,
// note (as Markdown) and image. Keep copies somewhere safe (e.g. OneDrive).

import * as store from './store.js';

const FORMAT = 'brain-atlas-backup';

const blobToDataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

export async function downloadBackup() {
  const images = {};
  for (const key of await store.idb.keys('images')) {
    const blob = await store.getImage(key);
    if (blob) images[key] = await blobToDataURL(blob);
  }
  const data = {
    format: FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    parts: await store.idb.getAll('parts'),
    subs: await store.idb.getAll('subs'),
    notes: await store.idb.getAll('notes'),
    settings: store.state.settings,
    images,
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `brain-atlas-backup-${stamp}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  await store.setSetting('lastBackup', data.exportedAt);
  return { notes: data.notes.filter((n) => !n.deleted).length, images: Object.keys(images).length };
}

/** Reads a backup file and returns a summary plus a function that applies it. */
export async function readBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('This file is not a Brain Atlas backup (it could not be read).'); }
  if (data?.format !== FORMAT) throw new Error('This file is not a Brain Atlas backup.');
  const images = [];
  for (const [key, url] of Object.entries(data.images || {})) images.push([key, await (await fetch(url)).blob()]);
  return {
    exportedAt: data.exportedAt,
    counts: {
      parts: data.parts.filter((x) => !x.deleted).length,
      notes: data.notes.filter((x) => !x.deleted).length,
      images: images.length,
    },
    apply: () => store.replaceAll({
      parts: data.parts, subs: data.subs, notes: data.notes, images,
      settings: { ...data.settings, lastBackup: store.state.settings.lastBackup },
    }),
  };
}
