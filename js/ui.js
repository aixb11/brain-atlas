// Shared pop-ups: toast messages and dialogs.
import { $, h, fill, icon } from './dom.js';

let toastTimer = 0;
export function toast(message, { action, onAction, ms = 5000 } = {}) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  fill(el, 
    h('span', null, message),
    action && h('button', {
      type: 'button', class: 'toast-action',
      onClick: () => { hide(); onAction?.(); },
    }, action),
  );
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('show'));
  const hide = () => { el.classList.remove('show'); setTimeout(() => { el.hidden = true; }, 200); };
  toastTimer = setTimeout(hide, ms);
}

/**
 * Open the shared <dialog>. build(close) returns the content nodes.
 * Resolves with whatever close(value) is called with (undefined on Esc).
 */
export function openDialog(title, build, { wide = false } = {}) {
  const dlg = $('#dlg');
  return new Promise((resolve) => {
    let result;
    const close = (value) => { result = value; dlg.close(); };
    dlg.className = `dlg${wide ? ' dlg-wide' : ''}`;
    fill(dlg, 
      h('div', { class: 'dlg-head' },
        h('h2', { class: 'dlg-title', id: 'dlg-title' }, title),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onClick: () => close(undefined) }, icon('x'))),
      h('div', { class: 'dlg-body' }, build(close)),
    );
    dlg.setAttribute('aria-labelledby', 'dlg-title');
    dlg.addEventListener('close', () => resolve(result), { once: true });
    dlg.showModal();
    // Close when clicking the dimmed backdrop.
    dlg.onclick = (e) => { if (e.target === dlg) close(undefined); };
  });
}

export function confirmDialog({ title, body, confirm = 'Delete', danger = true }) {
  return openDialog(title, (close) => [
    h('p', { class: 'dlg-text' }, body),
    h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', class: 'btn', onClick: () => close(false) }, 'Cancel'),
      h('button', { type: 'button', class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onClick: () => close(true), autofocus: true }, confirm)),
  ]).then(Boolean);
}
