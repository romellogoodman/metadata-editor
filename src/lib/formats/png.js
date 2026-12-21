import { entry, isChanged } from "../entries.js";
import {
  concat,
  crc32,
  formatBytes,
  sniffImageType,
  inflate,
  isLatin1,
  latin1Decode,
  latin1Encode,
  looseDecode,
  startsWith,
  utf8Decode,
  utf8Encode,
} from "../bytes.js";
import { exifEntries, loadExif, writeExif } from "../exif.js";
import { xmpLines } from "../xmp.js";

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// Ancillary chunks that change how the picture draws: kept, not listed.
const DRAWING = new Set([
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "sBIT",
  "bKGD",
  "hIST",
  "sPLT",
  "acTL",
  "fcTL",
  "fdAT",
  "cICP",
  "mDCv",
  "cLLi",
]);

export const isPng = (u8) => startsWith(u8, SIG);

export function parseChunks(u8) {
  const chunks = [];
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 8;
  while (p + 12 <= u8.length) {
    const len = dv.getUint32(p);
    const end = p + 12 + len;
    if (end > u8.length) break;
    const type = latin1Decode(u8.subarray(p + 4, p + 8));
    chunks.push({
      type,
      data: u8.subarray(p + 8, p + 8 + len),
      raw: u8.subarray(p, end),
    });
    p = end;
    if (type === "IEND") break;
  }
  return { chunks, trailing: u8.subarray(p) };
}

export function buildChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(latin1Encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

export function textChunk(key, value) {
  if (isLatin1(key + value)) {
    return buildChunk(
      "tEXt",
      concat(
        [latin1Encode(key), [0], latin1Encode(value)].map(
          (p) => new Uint8Array(p)
        )
      )
    );
  }
  // iTXt: keyword, 0, compression flag, method, language, 0, translated keyword, 0, text
  return buildChunk(
    "iTXt",
    concat([
      latin1Encode(key),
      new Uint8Array([0, 0, 0, 0, 0]),
      utf8Encode(value),
    ])
  );
}

async function readText({ type, data }) {
  const z = data.indexOf(0);
  const key = latin1Decode(data.subarray(0, z));
  if (type === "tEXt") return { key, text: latin1Decode(data.subarray(z + 1)) };
  if (type === "zTXt")
    return { key, text: latin1Decode(await inflate(data.subarray(z + 2))) };
  const compressed = data[z + 1] === 1;
  let p = data.indexOf(0, z + 3); // end of language tag
  p = data.indexOf(0, p + 1); // end of translated keyword
  const body = data.subarray(p + 1);
  return { key, text: utf8Decode(compressed ? await inflate(body) : body) };
}

function textGroup(key) {
  const k = key.toLowerCase();
  if (k.includes("xmp")) return "Editing notes";
  if (k.includes("time") || k.includes("date")) return "Time";
  if (k === "software" || k === "source") return "Device";
  if (k.startsWith("raw profile")) return "Other data";
  // AI image tools write their prompts and settings here.
  if (k === "parameters" || k === "prompt" || k === "workflow")
    return "Settings";
  return "Words";
}

export async function readPng(u8) {
  const { chunks, trailing } = parseChunks(u8);
  const entries = [];
  const dims =
    chunks[0]?.type === "IHDR"
      ? {
          width: new DataView(
            chunks[0].data.buffer,
            chunks[0].data.byteOffset
          ).getUint32(0),
          height: new DataView(
            chunks[0].data.buffer,
            chunks[0].data.byteOffset
          ).getUint32(4),
        }
      : null;

  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const ref = { chunk: i };
    if (c.type === "tEXt" || c.type === "zTXt" || c.type === "iTXt") {
      const { key, text } = await readText(c);
      const group = textGroup(key);
      if (group === "Editing notes") {
        const lines = xmpLines(text);
        entries.push(
          entry({
            group,
            label: "XMP",
            value: lines.join("\n") || formatBytes(c.raw.length),
            multiline: true,
            ref,
          })
        );
      } else {
        entries.push(
          entry({
            group,
            label: key,
            key,
            value: text,
            editable: true,
            multiline: text.length > 60 || text.includes("\n"),
            ref,
          })
        );
      }
    } else if (c.type === "eXIf") {
      try {
        const obj = loadExif("Exif\0\0" + latin1Decode(c.data));
        entries.push(...exifEntries(obj, ref));
      } catch {
        entries.push(
          entry({
            group: "Other data",
            label: "Unreadable EXIF",
            value: formatBytes(c.raw.length),
            ref,
          })
        );
      }
    } else if (c.type === "tIME") {
      const d = c.data;
      const v = `${(d[0] << 8) | d[1]}-${String(d[2]).padStart(2, "0")}-${String(d[3]).padStart(2, "0")} ${[d[4], d[5], d[6]].map((n) => String(n).padStart(2, "0")).join(":")} UTC`;
      entries.push(
        entry({ group: "Time", label: "Last modified", value: v, ref })
      );
    } else if (c.type === "pHYs") {
      const dv = new DataView(c.data.buffer, c.data.byteOffset);
      const x = dv.getUint32(0);
      const value =
        c.data[8] === 1
          ? `${Math.round(x * 0.0254)} pixels per inch`
          : `${x} pixels per unit`;
      entries.push(
        entry({ group: "Settings", label: "Pixel density", value, ref })
      );
    } else if (c.type === "iCCP") {
      const name = latin1Decode(c.data.subarray(0, c.data.indexOf(0)));
      entries.push(
        entry({
          group: "Color",
          label: "Color profile",
          value: name || "Embedded ICC profile",
          ref,
        })
      );
    } else if (c.type === "caBX") {
      entries.push(
        entry({
          group: "Content credentials",
          label: "C2PA manifest",
          value: formatBytes(c.raw.length),
          ref,
        })
      );
    } else if (/^[a-z]/.test(c.type) && !DRAWING.has(c.type)) {
      entries.push(
        entry({
          group: "Other data",
          label: `${c.type} chunk`,
          value: formatBytes(c.raw.length),
          ref,
        })
      );
    }
  }
  if (trailing.length) {
    const image = sniffImageType(trailing);
    const peek = looseDecode(trailing.subarray(0, 120))
      .replace(/[^\x20-\x7e]+/g, " ")
      .trim();
    entries.push(
      entry({
        group: "After the end",
        label: image ? "Another image" : "Trailing bytes",
        note: "Some apps leave a second picture or a note here. The file opens fine without it, so it is safe to remove.",
        value:
          formatBytes(trailing.length) + (image || !peek ? "" : `: ${peek}`),
        picture: image ? trailing : null,
        ref: { trailing: true },
      })
    );
  }
  return { entries, dims };
}

export async function writePng(u8, entries) {
  const { chunks, trailing } = parseChunks(u8);
  const byChunk = new Map();
  for (const e of entries) {
    if (e.ref?.chunk == null) continue;
    if (!byChunk.has(e.ref.chunk)) byChunk.set(e.ref.chunk, []);
    byChunk.get(e.ref.chunk).push(e);
  }
  const added = entries
    .filter((e) => e.ref?.newText && !e.removed && e.key)
    .map((e) => textChunk(e.key, e.value));

  const out = [new Uint8Array(SIG)];
  chunks.forEach((c, i) => {
    const es = byChunk.get(i);
    if (c.type === "IEND") out.push(...added);
    if (!es) return out.push(c.raw);
    if (es[0].ref.exif) {
      if (!es.some(isChanged)) return out.push(c.raw);
      const dumped = writeExif(loadExif("Exif\0\0" + latin1Decode(c.data)), es);
      if (dumped) out.push(buildChunk("eXIf", latin1Encode(dumped.slice(6))));
      return;
    }
    const e = es[0];
    if (e.removed) return;
    if (e.value !== e.original) return out.push(textChunk(e.key, e.value));
    out.push(c.raw);
  });
  if (!entries.some((e) => e.ref?.trailing && e.removed)) out.push(trailing);
  return concat(out);
}

// Every place text can sit, for checking a file after it is written:
// the raw bytes, and compressed text opened up.
export async function textsPng(u8) {
  const { chunks } = parseChunks(u8);
  const out = [latin1Decode(u8)];
  for (const { type, data } of chunks) {
    if (type !== "zTXt" && type !== "iTXt") continue;
    try {
      out.push(latin1Decode(utf8Encode((await readText({ type, data })).text)));
    } catch {
      // Damaged text chunk: the raw bytes are still searched.
    }
  }
  return out;
}

export const png = {
  id: "png",
  label: "PNG image",
  test: isPng,
  read: readPng,
  write: writePng,
  texts: textsPng,
  freeKey: true,
  create(key) {
    return entry({
      group: textGroup(key),
      label: key,
      key,
      editable: true,
      added: true,
      ref: { newText: true },
    });
  },
};
