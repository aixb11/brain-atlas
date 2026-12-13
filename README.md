# Brain Atlas

A personal website for studying the human brain: a 3D brain you can rotate,
with clickable parts, sub-categories and your own notes.

## How to open it

- **Online (phone and computer):** at your GitHub Pages address, for example
  `https://yourname.github.io/brain-atlas/`. On a phone, use "Add to Home screen"
  so it opens like an app.
- **On this computer without internet:** double-click **Open Brain Atlas.cmd**.
  Your browser opens `http://localhost:5173`. Keep the small black window open
  while you use it.

## Where your notes live

- Notes are saved inside your browser's built-in database, on this computer.
  They stay when you close the browser.
- Each note is stored as **Markdown**, plain text with simple formatting marks.
  Images are kept as separate files referenced from the note.
- **Back up regularly:** open the menu (the three lines at top right), then
  **Download backup**. Keep the file somewhere safe, such as this OneDrive folder.
- To bring notes back, or move them to another browser, use
  **Restore from a backup** in the same menu.

## Sync between phone and computer

Settings → **Sync with GitHub** connects the site to a **private** GitHub
repository (for example `brain-notes`). Press **How to set this up** there for
the steps. After that:

- Changes are sent a few seconds after you stop typing, and fetched when you
  open the site. The cloud button at the top shows the state; press it to sync now.
- The private repository holds readable files: `atlas.json` (brain parts and
  sub-categories), `notes/*.md` (one file per note), `img/` (images).
  GitHub keeps every earlier version under "History".
- If the same note was changed on two devices before they synced, both versions
  are kept: one is renamed "(conflict copy)". Keep the one you want, delete the other.
- The access key is stored only in the browser of each device, never in backups.
  If it expires: Settings → **Change access key**.
- Two GitHub repositories are used: `brain-atlas` is **public** and only holds
  the website itself (no notes); `brain-notes` is **private** and holds your notes.

## Writing notes (study-sheet layout)

When you edit a note, the **Add** row gives you building blocks:

| Button | What it makes | How it is saved |
| --- | --- | --- |
| Section | A big coloured heading | `## Heading` |
| Sub-heading | A smaller coloured heading | `### Heading` |
| Key term | A word in bold, in the accent colour | `**word**` |
| Box | A highlighted box | `> text` |
| Figure | An image in a frame, with a caption under it | an image, then an *italic* line |
| Next column | Where column 2 starts (2-column notes) | `###### Next column` |

Choose **1 column** or **2 columns** at the top of the editor. Phones always show one column.
Under the editor, **Sources** holds videos, podcasts, websites, papers and books for that note.

The look (paper or dark, accent colour, text style) is set in **Settings**. It never changes
the notes themselves: they stay plain text (Markdown) that any program can read.

## What each folder is

| Folder or file | What it holds |
| --- | --- |
| `index.html` | The page itself |
| `css/app.css` | The look of the site |
| `css/note-styles.css` | The look of your notes (Clean, Textbook, Notebook, Compact). Change freely: notes are never affected |
| `js/` | The site's logic (one file per job; each starts with a comment explaining it) |
| `js/seed.js` | The brain parts you start with |
| `assets/brain.glb` | The 3D brain model |
| `assets/spinal-cord.glb` | The 3D spinal cord, attached under the brain |
| `assets/spine.glb` | The 3D vertebrae (C1 to L5), fitted around the spinal cord |
| `vendor/` | Local copies of the two libraries used, so nothing depends on outside servers |
| `js/sync.js` | Syncing with your private GitHub repository |
| `sw.js` | Small helper that shows pasted images and keeps the site up to date |
| `manifest.webmanifest` | Lets phones add the site to the home screen like an app |
| `Media/` | Your reference pictures |

## Credits

- 3D brain: "Brain, Male" (3DPX-020960), Human Reference Atlas, built from the
  Allen Human Brain Atlas, via NIH 3D (https://3d.nih.gov/entries/20960).
  Licensed CC BY 4.0. Simplified and compressed for the web.
- 3D spinal cord: "Spinal Cord, Male" (3DPX-021018), Human Reference Atlas,
  built from Visible Human Male data (National Library of Medicine), via NIH 3D
  (https://3d.nih.gov/entries/21018). Licensed CC BY 4.0.
- 3D vertebrae: "Spine_Human Skeleton" (3DPX-016835) by My Segmenter, via NIH 3D
  (https://3d.nih.gov/entries/16835). Licensed CC BY 4.0. Simplified and fitted
  around the spinal cord.
- three.js (MIT licence): 3D drawing.
- TOAST UI Editor 3.2 (MIT licence): note editor.
