import { entry, isChanged } from "../entries.js";
import {
  concat,
  formatBytes,
  latin1Decode,
  latin1Encode,
  looseDecode,
  startsWith,
  utf8Encode,
} from "../bytes.js";
import {
  ADDABLE_EXIF,
  emptyExif,
  exifEntries,
  loadExif,
  newExifEntry,
  writeExif,
} from "../exif.js";
import {
  customEntry,
  customName,
  editXmp,
  xmpCustomFields,
  xmpLines,
} from "../xmp.js";

// Flags in the VP8X header, which must agree with the chunks that follow.
const ICC = 0x20;
const ALPHA = 0x10;
const EXIF = 0x08;
const XMP = 0x04;

// Chunks that draw the picture: kept, not listed.
const DRAWING = new Set(["VP8X", "VP8 ", "VP8L", "ALPH", "ANIM", "ANMF"]);

export const isWebp = (u8) =>
  startsWith(u8, "RIFF") && startsWith(u8, "WEBP", 8);

const u32 = (u8, p) =>
  (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0;

const le = (n, bytes) =>
  Uint8Array.from({ length: bytes }, (_, i) => (n >>> (8 * i)) & 0xff);

export function parseWebp(u8) {
  const chunks = [];
  const end = Math.min(u8.length, 8 + u32(u8, 4));
  let p = 12;
  while (p + 8 <= end) {
    const size = u32(u8, p + 4);
    if (p + 8 + size > u8.length)
      throw new Error("This WebP ends before its data does.");
    const next = Math.min(p + 8 + size + (size % 2), u8.length);
    chunks.push({
      type: latin1Decode(u8.subarray(p, p + 4)),
      data: u8.subarray(p + 8, p + 8 + size),
      raw: u8.subarray(p, next),
    });
    p = next;
  }
  return { chunks, trailing: u8.subarray(Math.max(p, end)) };
}

export function webpChunk(type, data) {
  return concat([
    latin1Encode(type),
    le(data.length, 4),
    data,
    new Uint8Array(data.length % 2),
  ]);
}

// Pixel size, and whether there is transparency, from whichever chunk says.
function canvas(chunks) {
  const by = (t) => chunks.find((c) => c.type === t)?.data;
  const x = by("VP8X");
  if (x) {
    return {
      width: 1 + (x[4] | (x[5] << 8) | (x[6] << 16)),
      height: 1 + (x[7] | (x[8] << 8) | (x[9] << 16)),
      alpha: !!(x[0] & ALPHA),
    };
  }
  const lossless = by("VP8L");
  if (lossless) {
    const bits = u32(lossless, 1);
    return {
      width: 1 + (bits & 0x3fff),
      height: 1 + ((bits >>> 14) & 0x3fff),
      alpha: !!((bits >>> 28) & 1),
    };
  }
  const lossy = by("VP8 ");
  if (!lossy) return null;
  return {
    width: (lossy[6] | (lossy[7] << 8)) & 0x3fff,
    height: (lossy[8] | (lossy[9] << 8)) & 0x3fff,
    alpha: false,
  };
}

// Some apps start the block with "Exif\0\0", as in a JPEG; most don't.
const hasPrefix = (data) => startsWith(data, "Exif\0\0");
const exifString = (data) =>
  (hasPrefix(data) ? "" : "Exif\0\0") + latin1Decode(data);

export async function readWebp(u8) {
  const { chunks, trailing } = parseWebp(u8);
  const entries = [];
  chunks.forEach((c, i) => {
    const size = formatBytes(c.data.length);
    const ref = { chunk: i };
    if (c.type === "EXIF") {
      try {
        entries.push(...exifEntries(loadExif(exifString(c.data)), ref));
      } catch {
        entries.push(
          entry({
            group: "Other data",
            label: "Unreadable EXIF",
            value: size,
            ref,
          })
        );
      }
    } else if (c.type === "XMP ") {
      const text = looseDecode(c.data);
      const lines = xmpLines(text);
      const custom = xmpCustomFields(text);
      for (const { name, value } of custom)
        entries.push(customEntry(name, value));
      if (lines.length || !custom.length) {
        entries.push(
          entry({
            group: "Editing notes",
            label: "XMP",
            value: lines.join("\n") || size,
            multiline: true,
            ref: { xmpBlock: true },
          })
        );
      }
    } else if (c.type === "ICCP") {
      entries.push(
        entry({
          group: "Color",
          label: "Color profile",
          value: "Embedded ICC profile",
          ref,
        })
      );
    } else if (c.type === "C2PA") {
      entries.push(
        entry({
          group: "Content credentials",
          label: "C2PA manifest",
          value: size,
          ref,
        })
      );
    } else if (!DRAWING.has(c.type)) {
      entries.push(
        entry({
          group: "Other data",
          label: `${c.type.trim()} chunk`,
          value: size,
          ref,
        })
      );
    }
  });
  if (trailing.length) {
    entries.push(
      entry({
        group: "After the end",
        label: "Trailing bytes",
        note: "The file opens fine without it, so it is safe to remove.",
        value: formatBytes(trailing.length),
        ref: { trailing: true },
      })
    );
  }
  const size = canvas(chunks);
  return {
    entries,
    dims: size && { width: size.width, height: size.height },
  };
}

export async function writeWebp(u8, entries) {
  if (!entries.some(isChanged)) return u8;
  const { chunks, trailing } = parseWebp(u8);
  const size = canvas(chunks);
  if (!size) throw new Error("This WebP holds no picture.");
  const removed = new Set(
    entries
      .filter((e) => e.removed && e.ref?.chunk != null && !e.ref.exif)
      .map((e) => e.ref.chunk)
  );

  const exifEdits = entries.filter((e) => e.ref?.exif);
  const oldExif = chunks.find((c, i) => c.type === "EXIF" && !removed.has(i));
  let exif = oldExif?.raw ?? null;
  if (exifEdits.some(isChanged)) {
    const base = oldExif ? loadExif(exifString(oldExif.data)) : emptyExif();
    const dumped = writeExif(base, exifEdits);
    const keepPrefix = oldExif && hasPrefix(oldExif.data);
    exif =
      dumped &&
      webpChunk("EXIF", latin1Encode(keepPrefix ? dumped : dumped.slice(6)));
  }

  const oldXmp = chunks.find((c) => c.type === "XMP ");
  const oldText = oldXmp ? looseDecode(oldXmp.data) : null;
  const text = editXmp(oldText, entries);
  const xmp =
    text === oldText
      ? (oldXmp?.raw ?? null)
      : text && webpChunk("XMP ", utf8Encode(text));

  const body = chunks
    .filter(
      (c, i) => !removed.has(i) && !["VP8X", "EXIF", "XMP "].includes(c.type)
    )
    .map((c) => c.raw);
  const icc = chunks.some((c, i) => c.type === "ICCP" && !removed.has(i));

  // Metadata needs the extended header; a plain file gains one, and a file
  // that already has one keeps it with its flags brought up to date.
  const header = chunks.find((c) => c.type === "VP8X");
  const parts = [];
  if (header || exif || xmp || icc) {
    const data = header
      ? header.data.slice()
      : concat([
          new Uint8Array([size.alpha ? ALPHA : 0, 0, 0, 0]),
          le(size.width - 1, 3),
          le(size.height - 1, 3),
        ]);
    data[0] &= ~(ICC | EXIF | XMP);
    data[0] |= (icc ? ICC : 0) | (exif ? EXIF : 0) | (xmp ? XMP : 0);
    parts.push(webpChunk("VP8X", data));
  }
  parts.push(...body);
  if (exif) parts.push(exif);
  if (xmp) parts.push(xmp);

  const payload = concat([latin1Encode("WEBP"), ...parts]);
  const dropTail = entries.some((e) => e.ref?.trailing && e.removed);
  return concat([
    latin1Encode("RIFF"),
    le(payload.length, 4),
    payload,
    dropTail ? new Uint8Array() : trailing,
  ]);
}

export const webp = {
  id: "webp",
  label: "WebP image",
  test: isWebp,
  read: readWebp,
  write: writeWebp,
  freeKey: true,
  create(key) {
    const exif = ADDABLE_EXIF.find((o) => o.key === key);
    return exif ? newExifEntry(exif) : customEntry(customName(key), "", true);
  },
};
