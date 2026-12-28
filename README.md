# Sada: Arabic listening player

## Install on your Honor Pad 9
The app must be opened from an https web address (tapping index.html in Files will not work).
GitHub Pages is free. It needs a GitHub account, only for hosting the app code.
Your recordings are never uploaded; they stay on the tablet.

1. In the Files app, extract sada-player.zip.
2. In Chrome, sign in at github.com and create a new **public** repository, e.g. `sada`.
3. Choose **uploading an existing file**, select ALL the extracted files (there are no folders), then **Commit changes**.
4. Repository **Settings > Pages**: Source = *Deploy from a branch*, Branch = `main`, folder `/ (root)`, **Save**.
   (If you cannot find Settings, turn on Chrome menu > Desktop site.)
5. After a few minutes open `https://YOUR-NAME.github.io/sada/`.
6. Chrome menu (three dots) > **Add to Home screen** > **Install**.
7. Open it once while online. After that it works offline.

## Import and pair recordings
Pick the playlist and lesson at the top, then open **Import**.
- **Choose files:** select everything at once. `01_arabic.mp3` + `01_english.mp3`, `01_ar` + `01_en`, or `hello arabic` + `hello english` pair automatically.
- **Other names:** use *1. Arabic files* then *2. English files*. They pair in filename order (first with first).
- **Combined files:** one file per sentence containing both languages.

Check the pairs, fix any with the drop-downs, preview with ▶, then tap **Add**.
Then **Playlist > Paste texts** adds the written sentences, one per line: `Arabic | English`.
✎ edits, replaces or removes recordings. Drag ≡ to reorder within a lesson.

## Playing
The default is Arabic, 2s, Arabic, English, 2s, all twice, then the next sentence. Change it in **Settings**.
- *Repeat the pair* mode: Arabic, English, pause, repeated by the number of cycles.
- *Custom*: any order of Arabic, English and silence blocks.
- Sequence changes made during playback apply from the next sentence, or tap ↺.

## Back up and restore
**Settings > Export backup** saves one `.json` file to Downloads, with recordings if the box is ticked.
Copy it somewhere off the tablet. **Restore backup** brings it back. Without recordings ticked,
a restore on a new device has the texts and order but no audio.

## Browser limitations
- Background or screen-off playback is **not guaranteed**. Android may delay silences or stop the app.
  The app asks to keep the screen on while playing. In Honor's battery settings, allowing Chrome to run in the background may help.
- Clearing Chrome's site data deletes all recordings. Keep a backup.
- Do not use Incognito. Storage space is limited by the tablet and Chrome.
- MP3, WAV and M4A are normally fine in Chrome. Other formats depend on the browser; preview to check.
- A phone call or unplugged headphones may pause playback. Tap ▶ to continue.
- Very large backups with recordings can run out of memory on restore. Export after each few lessons and check it restores.

## Updating the code
After editing any file, change `VERSION` in `sw.js`, upload, then close and reopen the app twice.

## What was tested
Automated tests in desktop Chromium with short test tones (MP3 and WAV): default sequence and 2s gaps,
auto-advance, pausing inside a silence and a recording, skipping, changed settings, reload, offline,
separate playlists, broken files, backup and restore.
**Not tested:** a real Honor Pad 9, installing to the home screen, M4A, screen-off behaviour.
