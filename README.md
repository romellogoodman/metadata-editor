# Undertext

A browser tool for the things files carry out of sight.

A photograph remembers where it was taken. A document remembers who wrote
it, and with what. Drop a file to see what it holds, edit it, strip it,
and download a copy that keeps only what you choose.

Nothing is uploaded: files are read and rewritten in the browser.

## What it reads

- **JPEG**: EXIF (camera, lens, settings, times, GPS location, serials),
  the embedded thumbnail, comments, XMP, IPTC, the color profile, C2PA
  content credentials, other vendor blocks, and anything stored after the
  image ends (often a second picture)
- **PNG**: text chunks (including AI-generation prompts), eXIf,
  timestamps, pixel density, color profile, content credentials, unknown
  chunks, and bytes after the end
- **WebP**: EXIF, XMP, the color profile, content credentials, unknown
  chunks, and bytes after the end
- **HEIC and AVIF**: EXIF and XMP, to read only. These can't be rewritten
  here; export a JPEG and open that. Most browsers other than Safari can't
  show a HEIC, so it opens as a blank sheet
- **PDF**: document info (title, author, subject, keywords, creating
  app, converter, dates, custom keys), XMP, notes on single pages and pictures,
  private app data, the document ID, and earlier saves still inside the file.
  Metadata inside photos placed on a page is not listed
- **SVG**: title, description, `<metadata>`, comments, and attributes
  left by Inkscape, Illustrator, Sketch, Affinity and Figma

Text fields can be edited and anything can be removed. You can also leave
something inside: a **message** and its **sender**, or any field you name,
stored in whatever place each format keeps its own text (XMP for JPEG, text
chunks for PNG, document info for PDF, `<metadata>` for SVG). **Write them over the
picture** (`S`) writes everything the file still carries across it, and it clears as
you remove things. That view can be saved as a picture.

## Clearing a file

- **Remove everything**, **Remove location**, or **Keep only credit** (who
  made it and who owns it). Each keeps the tag that says which way up a
  picture goes, since dropping it can turn a photo on its side; it can still
  be removed by hand
- Copies get a new name: `photo-clean.jpg`, or `photo-edited.jpg` when
  nothing was removed
- Each copy is opened again and searched for what was removed, including
  inside compressed parts of a PDF or PNG, and the sidebar says what it found

Open several files, or a folder, to clear them together and download one zip.
Files that can't be read or rewritten are listed with the reason and left out.

## Quick start

```bash
npm install
npm run dev
```

## Scripts

```bash
npm run dev          # dev server on port 8081
npm run build        # production build
npm test             # format round-trip tests
npm run lint
npm run format
```

## Stack

React 19 + Vite + SCSS (BEM), styled after
[postervg](https://github.com/romellogoodman/postervg). EXIF via
[piexifjs](https://github.com/hMatoba/piexifjs), PDF via
[pdf-lib](https://pdf-lib.js.org/); JPEG segments, PNG chunks, XMP and
IPTC are parsed by hand.
