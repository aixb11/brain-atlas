// Reading and writing notes, using TOAST UI Editor (local copy in vendor/).
//
// Notes are stored as plain Markdown. The "study sheet" layout is added only
// when a note is shown, using simple conventions that stay readable anywhere:
//   ## Heading                -> section heading (accent colour)
//   ### Heading               -> sub-heading
//   **text**                  -> key term
//   > text                    -> highlighted box
//   ![](img/x.png)            -> figure box (an image on its own line)
//   *Figure: caption*         -> caption, when it's the line right under a figure
//   ###### Next column        -> start of the second column (2-column notes)

import { Editor } from '../vendor/toastui/toastui-editor.bundle.js';
import * as store from './store.js';
import { h, icon } from './dom.js';

export const COLUMN_BREAK = 'Next column';
const CAPTION_PLACEHOLDER = 'Figure: describe this image';

/** If the image helper (service worker) isn't active yet, load images directly. */
function resolveImages(container) {
  container.addEventListener('error', async (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG' || img.dataset.resolved) return;
    const m = img.getAttribute('src')?.match(/(?:^|\/)(img\/[^?#]+)/);
    if (!m) return;
    img.dataset.resolved = '1';
    const blob = await store.getImage(decodeURIComponent(m[1]));
    if (blob) img.src = URL.createObjectURL(blob);
  }, true);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
export function mountViewer(el, markdown, { columns = 1, theme = 'paper' } = {}) {
  resolveImages(el);
  const viewer = Editor.factory({
    el, viewer: true, initialValue: markdown || '', usageStatistics: false,
    theme: theme === 'dark' ? 'dark' : 'light',
  });
  const root = el.querySelector('.toastui-editor-contents');
  if (root) shapeSheet(root, columns);
  return viewer;
}

const isBlank = (n) => n.nodeType === 3 && !n.textContent.trim();

/** Turn plain rendered Markdown into the study-sheet layout. */
function shapeSheet(root, columns) {
  // Figures: a paragraph holding only image(s) becomes a framed figure.
  // An italic line right under the image (same paragraph or the next one) is its caption.
  const isImg = (n) => n.nodeName === 'IMG' || (n.nodeName === 'A' && n.querySelector('img') && !n.textContent.trim());
  const isCaption = (n) => n?.nodeName === 'EM' && n.textContent.trim();
  for (const p of [...root.querySelectorAll(':scope > p')]) {
    const kids = [...p.childNodes].filter((n) => !isBlank(n) && n.nodeName !== 'BR');
    let caption = null;
    if (kids.length > 1 && isCaption(kids[kids.length - 1])) caption = kids.pop();
    if (!kids.length || !kids.every(isImg)) continue;
    const fig = h('figure', { class: 'sheet-figure' });
    p.replaceWith(fig);
    fig.append(...kids);
    if (!caption) {
      const next = fig.nextElementSibling;
      const em = next?.tagName === 'P' && next.children.length === 1 ? next.firstElementChild : null;
      if (isCaption(em) && next.textContent.trim() === em.textContent.trim()) { caption = em; next.remove(); }
    }
    if (caption && caption.textContent.trim() !== CAPTION_PLACEHOLDER) {
      const cap = h('figcaption', null);
      cap.append(...caption.childNodes);
      fig.append(cap);
    }
  }

  // Columns.
  const isBreak = (n) => n.tagName === 'H6' && n.textContent.trim().toLowerCase() === COLUMN_BREAK.toLowerCase();
  const breaks = [...root.children].filter(isBreak);
  if (columns === 2) {
    if (breaks.length) {
      const groups = [[]];
      for (const child of [...root.children]) {
        if (isBreak(child)) { child.remove(); groups.push([]); } else groups[groups.length - 1].push(child);
      }
      const wrap = h('div', { class: 'sheet-cols' });
      for (const g of groups) { const col = h('div', { class: 'sheet-col' }); col.append(...g); wrap.append(col); }
      root.append(wrap);
    } else {
      root.classList.add('sheet-auto-cols');
    }
  } else {
    breaks.forEach((b) => b.remove());
  }
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------
function textButton(label, title) {
  return h('button', { type: 'button', class: 'tb-text', title, 'aria-label': title }, label);
}

export function mountEditor(el, markdown, { onChange, theme = 'paper' }) {
  resolveImages(el);

  // The building blocks get their own row, so they are always fully visible.
  const blocks = [
    ['Section', 'Section heading', () => editor.exec('heading', { level: 2 })],
    ['Sub-heading', 'Sub-heading', () => editor.exec('heading', { level: 3 })],
    ['Key term', 'Key term (bold, in the accent colour)', () => editor.exec('bold')],
    ['Box', 'Highlighted box', () => editor.exec('blockQuote')],
    ['Figure', 'Figure: an image with a caption', () => pickFigure()],
    ['Next column', 'Start the second column here', () => editor.exec('columnBreak')],
  ];
  const bar = h('div', { class: 'block-bar', role: 'toolbar', 'aria-label': 'Building blocks' },
    h('span', { class: 'block-bar-label', 'aria-hidden': 'true' }, 'Add'),
    blocks.map(([label, title, run]) => {
      const b = textButton(label, title);
      b.addEventListener('mousedown', (e) => e.preventDefault());   // keep the cursor where it is
      b.addEventListener('click', run);
      return b;
    }));
  const editorEl = h('div');
  el.append(bar, editorEl);

  const editor = new Editor({
    el: editorEl,
    initialValue: markdown || '',
    initialEditType: 'wysiwyg',
    previewStyle: 'tab',
    height: 'auto',
    minHeight: '360px',
    theme: theme === 'dark' ? 'dark' : 'light',
    usageStatistics: false,          // the editor must not contact any outside server
    placeholder: 'Write your notes. Use the buttons above for sections, key terms, boxes and figures.',
    toolbarItems: [
      ['heading', 'bold', 'italic', 'strike'],
      ['ul', 'ol', 'task', 'indent', 'outdent'],
      ['table', 'image', 'link', 'hr'],
      ['code', 'codeblock'],
    ],
    hooks: {
      async addImageBlobHook(blob, callback) {
        const key = await store.saveImage(await store.prepareImage(blob));
        callback(key, (blob.name || 'image').replace(/\.[^.]+$/, ''));
      },
    },
    events: { change: () => onChange(editor.getMarkdown()) },
  });

  // "Next column" marker: a tiny heading line, placed after the current block.
  editor.addCommand('wysiwyg', 'columnBreak', (payload, state, dispatch) => {
    const { schema, selection } = state;
    const node = schema.nodes.heading.create({ level: 6, headingType: 'atx' }, schema.text(COLUMN_BREAK));
    const pos = selection.$to.depth ? selection.$to.after(1) : selection.to;
    dispatch(state.tr.insert(pos, node));
    return true;
  });
  editor.addCommand('markdown', 'columnBreak', (payload, state, dispatch) => {
    dispatch(state.tr.insertText(`\n\n###### ${COLUMN_BREAK}\n\n`));
    return true;
  });
  // Figure: image paragraph + an italic caption line under it.
  editor.addCommand('wysiwyg', 'insertFigure', ({ src, alt }, state, dispatch) => {
    const { schema, selection } = state;
    const image = schema.nodes.paragraph.create(null, schema.nodes.image.create({ imageUrl: src, altText: alt }));
    const caption = schema.nodes.paragraph.create(null, schema.text(CAPTION_PLACEHOLDER, [schema.marks.emph.create()]));
    const pos = selection.$to.depth ? selection.$to.after(1) : selection.to;
    dispatch(state.tr.insert(pos, [image, caption]));
    return true;
  });
  editor.addCommand('markdown', 'insertFigure', ({ src, alt }, state, dispatch) => {
    dispatch(state.tr.insertText(`\n\n![${alt}](${src})\n\n*${CAPTION_PLACEHOLDER}*\n\n`));
    return true;
  });

  addQuickBar(el, editorEl, editor, theme, pickFigure);

  function pickFigure() {
    const input = h('input', { type: 'file', accept: 'image/*' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const key = await store.saveImage(await store.prepareImage(file));
      editor.exec('insertFigure', { src: key, alt: file.name.replace(/\.[^.]+$/, '') });
    });
    input.click();
  }

  return editor;
}

// ---------------------------------------------------------------------------
// Phone formatting bar: while typing on a phone, the most used buttons sit
// just above the on-screen keyboard, so there is no need to scroll back up.
// ---------------------------------------------------------------------------
const PHONE = '(max-width: 760px), (pointer: coarse)';

function addQuickBar(host, editorEl, editor, theme, pickFigure) {
  const items = [
    ['B', 'Bold / key term', () => editor.exec('bold'), 'qb-bold'],
    ['I', 'Italic', () => editor.exec('italic'), 'qb-italic'],
    ['S', 'Strike through', () => editor.exec('strike'), 'qb-strike'],
    ['Section', 'Section heading', () => editor.exec('heading', { level: 2 })],
    ['Sub', 'Sub-heading', () => editor.exec('heading', { level: 3 })],
    ['• List', 'Bullet list', () => editor.exec('bulletList')],
    ['1. List', 'Numbered list', () => editor.exec('orderedList')],
    ['Box', 'Highlighted box', () => editor.exec('blockQuote')],
    ['Figure', 'Add an image with a caption', () => pickFigure()],
  ];
  const bar = h('div', { class: 'quick-bar', role: 'toolbar', 'aria-label': 'Formatting', 'data-theme': theme === 'dark' ? 'dark' : 'paper', hidden: '' });
  const scroller = h('div', { class: 'quick-bar-scroll' });
  for (const [label, title, run, cls] of items) {
    const b = h('button', { type: 'button', class: `qb-btn ${cls || ''}`, title, 'aria-label': title }, label);
    keepFocus(b);
    b.addEventListener('click', () => { run(); refocus(); });
    scroller.append(b);
  }
  const done = h('button', { type: 'button', class: 'qb-btn qb-done', title: 'Hide the keyboard', 'aria-label': 'Hide the keyboard' }, icon('down'), h('span', { class: 'qb-done-text' }, 'Hide'));
  keepFocus(done);
  done.addEventListener('click', () => { document.activeElement?.blur(); hide(); });
  bar.append(scroller, done);
  document.body.append(bar);

  function keepFocus(b) {
    // Pressing a button must not take the cursor (and the keyboard) away from the note.
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('mousedown', (e) => e.preventDefault());
  }
  function refocus() { if (!editorEl.contains(document.activeElement)) editor.focus(); }

  const vv = window.visualViewport;
  function place() {
    if (bar.hidden) return;
    // Sit on top of the keyboard: the visible area can be smaller than the page.
    const gap = vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
    bar.style.transform = `translateY(${-gap}px)`;
  }
  function show() {
    if (!matchMedia(PHONE).matches || !host.isConnected) return;
    bar.hidden = false;
    document.body.classList.add('quick-bar-on');
    place();
  }
  function hide() {
    bar.hidden = true;
    document.body.classList.remove('quick-bar-on');
  }

  editorEl.addEventListener('focusin', show);
  editorEl.addEventListener('focusout', () => setTimeout(() => {
    if (!editorEl.contains(document.activeElement)) hide();
  }, 150));
  vv?.addEventListener('resize', place);
  vv?.addEventListener('scroll', place);

  const destroy = editor.destroy.bind(editor);
  editor.destroy = () => {
    vv?.removeEventListener('resize', place);
    vv?.removeEventListener('scroll', place);
    hide();
    bar.remove();
    destroy();
  };
}
