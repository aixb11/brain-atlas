// Service worker: serves images you pasted into notes (stored in the browser
// database under keys like "img/abc123.webp") as if they were real files.
// This keeps the notes as plain Markdown with normal image links.

const DB_NAME = 'brain-atlas';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

function readImage(key) {
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => req.transaction.abort(); // never create the DB here
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('images')) { db.close(); resolve(null); return; }
      const get = db.transaction('images', 'readonly').objectStore('images').get(key);
      get.onsuccess = () => { resolve(get.result || null); db.close(); };
      get.onerror = () => { resolve(null); db.close(); };
    };
  });
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  const i = url.pathname.lastIndexOf('/img/');
  if (i === -1) {
    // The site's own code and styles: always ask the server whether there is a
    // newer copy (unchanged files are not downloaded again), so updates show up
    // straight away. The large 3D model and libraries may use the normal cache.
    if (event.request.method === 'GET' && /\.(js|css|html|webmanifest)$|\/$/.test(url.pathname) && !url.pathname.includes('/vendor/')) {
      event.respondWith(fetch(event.request, { cache: 'no-cache' }));
    }
    return;
  }
  const key = decodeURIComponent(url.pathname.slice(i + 1)); // "img/xyz.webp"
  event.respondWith(
    readImage(key).then((blob) => blob
      ? new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } })
      : fetch(event.request))
  );
});
