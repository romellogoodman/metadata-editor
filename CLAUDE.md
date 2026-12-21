# CLAUDE.md

## What

A browser tool that opens a file, lists the metadata it carries, lets the
person edit or remove it, and downloads the rewritten file. The framing is
poetic (the things we carry without seeing them), so copy stays plain and
quiet. The look (tokens, boxed fields, pinned footer, ruler scrollbar) matches Postervg and Brushwork on purpose, but by copying: each repo owns its styles and there is no shared package. When changing one of those pieces, mention that the other two may want the same change.

## File map

```
src/
  App.jsx                 # state, file open/download, sidebar + canvas + panel
  App.scss                # all styles, BEM, tokens at the top (from postervg)
  components/
    EntryRow.jsx          # one metadata field: label, input or value, revert/remove
    AddField.jsx          # "Leave something inside": Message, Sender, any named field
    Surface.jsx           # red text overlay of everything still carried
    Batch.jsx             # table of files opened together, with results
    Presets.jsx           # what to clear from each file in a batch
  lib/
    bytes.js              # latin1/utf8, concat, crc32, inflate, sniffing
    entries.js            # entry() factory, isChanged, GROUPS, MESSAGE_FIELDS, placeEntry
    summary.js            # "It gives away": plain lines from the entries still present
    exif.js               # piexifjs wrapper shared by JPEG and PNG eXIf
    xmp.js                # readable lines from XMP packets and IPTC blocks, custom fields
    presets.js            # everything / location / keep only credit
    changes.js            # counting changes, naming the copy
    verify.js             # re-reads a written file and searches it for what was removed
    batch.js              # inspect() and clean() one file of many
    drop.js zip.js        # files out of a dropped folder; a stored zip
    surfaceImage.js       # the overlay drawn to a canvas, for saving
    formats/
      index.js            # detect(): first format whose test() matches
      jpeg.js png.js webp.js heic.js pdf.js svg.js
      formats.test.js     # round-trip tests
      removal.test.js     # removed values are gone from the bytes; webp, heic, presets, batch
```

## Key concepts

**Entry:** `{ id, group, label, value, original, editable, removable,
multiline, input, removed, added, keep?, ref, picture?, note? }`. `ref` is the
format's own locator (segment index, chunk index, info key, EXIF ifd+tag).
Removal is a flag until download, so everything can be put back. `keep` marks
what presets and group removal skip (Orientation, when it turns the picture).

**Format:** `{ id, label, test(u8, file), read(u8) -> { entries, facts?,
dims?, label?, readOnly?, readOnlyNote? }, write(u8, entries) -> Uint8Array,
create(key), freeKey?, texts?(u8) }`. `texts` returns every searchable text in
the file (compressed parts opened up) for `verify`; the default is the raw bytes.
`create` turns any name into a field the format can store; there are no
per-format lists of fields to add, only Message, Sender and the person's own. `write` re-parses the original bytes and applies
entries to them: untouched parts stay byte-for-byte identical (a test
checks this for JPEG).

**Pictures:** libraries return image bytes as `picture`; `App` turns them
into blob URLs (`image`) and revokes them when the next file opens.

**pdf-lib** loads lazily on the first PDF. Always load with
`updateMetadata: false`, or pdf-lib stamps its own Producer and dates. It also
writes out every object it knows, linked or not, so `sweep()` must run before
saving: deleting a reference alone leaves the removed data in the file.

**HEIC/AVIF** are read only: metadata sits behind a byte-offset table that also
locates the picture.

**Layout:** one sidebar on the left (scrolling body with an always-visible
scrollbar, actions pinned in its footer); the file fills the rest.

## Conventions

- BEM in `App.scss`; use the tokens at the top.
- `lib/` is pure (no React); `components/` is React; `App.jsx` imports both.
- New formats: add a module under `lib/formats/`, register it in
  `index.js` before `unknown`, add a round-trip test.
- Verify UI changes in a browser; drive file input with Playwright
  (`setInputFiles`) when the devtools browser is busy.

## Non-goals

No backend, no uploads, no accounts.
