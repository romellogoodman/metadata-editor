# metadata-editor-tool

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
- **PDF**: document info (title, author, subject, keywords, creating
  app, converter, dates, custom keys), XMP, the document ID, and earlier
  saves still inside the file
- **SVG**: title, description, `<metadata>`, comments, and attributes
  left by Inkscape, Illustrator, Sketch, Affinity and Figma

Text fields can be edited and anything can be removed. You can also leave
something inside: a **message** and its **sender**, or any field you name,
stored in whatever place each format keeps its own text (XMP for JPEG, text
chunks for PNG, document info for PDF, `<metadata>` for SVG). **Write them over the
picture** (`S`) writes everything the file still carries across it, and it clears as
you remove things.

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
