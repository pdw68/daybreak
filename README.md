# Daybreak

A quiet EPUB reader for books you own. No store, no ads, no account.

**Open the reader: https://pdw68.github.io/daybreak/**

No books are included. Please only add books you have the right to use. They stay in your browser's storage on your own device.

## Host your own copy

1. Create a new public repository named `daybreak`.
2. Unzip the download. Upload everything *inside* the `daybreak` folder, keeping the folders as they are (drag them all onto GitHub's upload page).
3. Settings → Pages → Deploy from a branch → `main` / root.
4. Open `https://YOUR-NAME.github.io/daybreak/`.

Don't upload your EPUBs to the repository: it is public.

## Install it, then add books

- **iPhone or iPad:** Safari → Share → **Add to Home Screen**. Open it from the new icon *before* adding books, because the installed app keeps its own storage.
- **Mac:** Safari → **File → Add to Dock**, or the install icon in Chrome's address bar.

Tap **+** and choose EPUBs from iCloud Drive. You can select many at once. On a Mac you can also drag them onto the window.

## Sync

Settings → Sync. Make a GitHub token with only the **gist** permission and paste it on each device. The library list, places, highlights, goals and stats sync; book files don't. On the second device, choose the same EPUB files and they pick up where you left off.

A secret gist is unlisted, but anyone with its link can read it, including book titles, highlights and notes.

## Reading

- Tap the right or left side, swipe, scroll or use the arrow keys to turn pages. Tap the middle for the controls.
- Select text to highlight it. Tap a highlight to change its color, add a note or remove it.
- Each book has one running note. Open it from the page icon at the top while reading, or from the Notebook tab, which gathers each book's note, highlights and bookmarks. Select text and choose **Note** to add it there. A name you've already written down takes you to its line.
- To bookmark a page, tap the middle and then the ribbon at the top right. Tap a colored ribbon to remove it.
- **Aa** has themes, type, alignment and what shows at the bottom of the page.
- Keys: **B** bookmark, **T** chapters, **N** notes, **L** listen, **Space** play and pause while listening, **⌘F** or **/** search, **Esc** close.
- 100% means the end of the story: acknowledgments, excerpts and ads after it aren't counted.

## Listening

Choose **Listen** (the headphones, or the three dots on a phone). A voice reads from the page you're on, highlights each sentence and turns the pages. It keeps going with the phone locked. The voice downloads once per device, about 100 MB, and then works offline; the book's text never leaves the device.

- Tap a sentence in the middle of the page to jump there. Turn the page and the voice follows. Pause to use the page as usual.
- Tap the voice's name in the player for other voices, speed and a sleep timer.
- Listening moves your place and counts toward your daily goal.
- To free the space: Settings, Voice, **Remove the voice download**.

## Anytime books

For cookbooks, story collections and other books you don't read from cover to cover. Open a book's details and switch on **Anytime book**. It leaves Home, gets its own filter in the Library, and opens at its contents, where each entry has a checkmark. Reading past the end of a story ticks it; recipes and other short pieces are ticked by hand. **Count toward my goals** is a separate switch on every book.

## Text settings

Open a book and choose Appearance to set the typeface, size, line spacing, margins and alignment for that book alone. **Use in every book** copies them everywhere. Appearance in Settings sets the usual look for books without their own. These choices stay on each device. Text size is evened out between books, so 22 looks like 22 whatever the publisher asked for.

## Trivia

Cards turn up after some chapters and when you meet your daily goal, never in the middle of a page. While a voice is reading they wait until you pause. They collect in the Notebook, each with its source. For a book you're still reading, the source links stay off until you finish, because an interview can hold spoilers. Settings, Trivia sets how often cards appear or turns them off.

Settings, Trivia packs, **Add packs** takes a small JSON file for one book, and it syncs to your other devices:

```json
{ "daybreak": "trivia", "v": 1, "id": "my-book", "title": "My Book", "author": "A. Writer",
  "cards": [ { "id": "first", "t": "Title", "b": "The fact.", "s": "Source name", "u": "https://...", "after": 0.5 } ] }
```

`title` and `author` must match the book. `after` is optional: 0.5 holds the card until you're halfway through.

## Updating

Upload the new files over the old ones on GitHub and wait a few minutes. Then, in the app, Settings, Version, **Check for updates**. Your books and places stay put.

## Backups

Settings, Backup. A backup with books is one ZIP holding every EPUB on that device plus your places, highlights, stats and settings. **Restore a backup** puts it all back. The sync token is never included.

## Changing it

Plain HTML, CSS and JavaScript with no build step. After changing any file, raise the version in `version.js`. That is how installed copies know there is an update. If you change anything in the `voice` folder, also raise `VOICE` in `sw.js`.

## Credits

Pages are laid out by [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT, with one small fix in `epub.js`), which includes zip.js. Fonts: Bricolage Grotesque, Literata, Lexend and Atkinson Hyperlegible Next (SIL Open Font License, see `fonts/LICENSES.txt`). The voice is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0), run with ONNX Runtime Web (MIT) and pronounced with misaki-js (Apache 2.0). `voice/filt.c` is the source of the fast filters in `filt.wasm`.
