// HEIC and AVIF keep their picture and its metadata in nested boxes, with a
// table of byte offsets to each piece. Changing one piece means moving all
// the others, so these files are read here and never rewritten.

import { entry } from "../entries.js";
import {
  concat,
  formatBytes,
  latin1Decode,
  looseDecode,
  startsWith,
} from "../bytes.js";
import { exifEntries, loadExif } from "../exif.js";
import { xmpLines } from "../xmp.js";

const BRANDS = /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1|avif|avis)$/;

const view = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
const fourcc = (u8, p) => latin1Decode(u8.subarray(p, p + 4));

function boxes(u8) {
  const out = [];
  const dv = view(u8);
  let p = 0;
  while (p + 8 <= u8.length) {
    let size = dv.getUint32(p);
    let head = 8;
    if (size === 1 && p + 16 <= u8.length) {
      size = Number(dv.getBigUint64(p + 8));
      head = 16;
    } else if (size === 0) size = u8.length - p;
    if (size < head) break;
    out.push({
      type: fourcc(u8, p + 4),
      body: u8.subarray(p + head, Math.min(p + size, u8.length)),
    });
    p += size;
  }
  return out;
}

const child = (list, type) => list.find((b) => b.type === type)?.body;

function brands(u8) {
  if (fourcc(u8, 4) !== "ftyp") return [];
  const body = boxes(u8.subarray(0, 512))[0]?.body ?? new Uint8Array();
  const out = [fourcc(body, 0)];
  for (let p = 8; p + 4 <= body.length; p += 4) out.push(fourcc(body, p));
  return out;
}

export const isHeic = (u8) => brands(u8).some((b) => BRANDS.test(b));

// Item id -> { type, mime }
function itemInfo(iinf) {
  const items = new Map();
  const dv = view(iinf);
  for (const b of boxes(iinf.subarray(dv.getUint8(0) === 0 ? 6 : 8))) {
    const version = b.body[0];
    if (b.type !== "infe" || version < 2) continue;
    const d = view(b.body);
    const wide = version > 2;
    const id = wide ? d.getUint32(4) : d.getUint16(4);
    const at = (wide ? 8 : 6) + 2;
    const rest = latin1Decode(b.body.subarray(at + 4)).split("\0");
    items.set(id, { type: fourcc(b.body, at), mime: rest[1] ?? "" });
  }
  return items;
}

// Item id -> its bytes, following the offset table.
function itemBytes(iloc, idat, file) {
  const dv = view(iloc);
  const version = iloc[0];
  let p = 4;
  const read = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + dv.getUint8(p++);
    return v;
  };
  const sizes = read(2);
  const offsetSize = sizes >> 12;
  const lengthSize = (sizes >> 8) & 15;
  const baseSize = (sizes >> 4) & 15;
  const indexSize = version ? sizes & 15 : 0;
  const count = read(version < 2 ? 2 : 4);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    const id = read(version < 2 ? 2 : 4);
    const method = version ? read(2) & 15 : 0;
    read(2); // which file the data is in: always this one
    const base = read(baseSize);
    const extents = read(2);
    const source = method === 0 ? file : method === 1 ? idat : null;
    const parts = [];
    for (let j = 0; j < extents; j++) {
      read(indexSize);
      const offset = base + read(offsetSize);
      const length = read(lengthSize);
      if (source)
        parts.push(
          source.subarray(offset, length ? offset + length : undefined)
        );
    }
    out.set(id, parts);
  }
  return out;
}

// The largest size listed is the whole picture; tiles and previews are
// smaller. Quarter turns swap its sides.
function dimensions(iprp) {
  const props = boxes(child(boxes(iprp), "ipco") ?? new Uint8Array());
  let best = null;
  for (const { type, body } of props) {
    if (type !== "ispe") continue;
    const dv = view(body);
    const d = { width: dv.getUint32(4), height: dv.getUint32(8) };
    if (!best || d.width * d.height > best.width * best.height) best = d;
  }
  const turn = child(props, "irot");
  if (best && turn && turn[0] & 1)
    return { width: best.height, height: best.width };
  return best;
}

const fixed = (fields) =>
  entry({ ...fields, editable: false, removable: false });

export async function readHeic(u8) {
  const entries = [];
  const top = boxes(u8);
  const meta = child(top, "meta");
  const inner = meta ? boxes(meta.subarray(4)) : [];
  const iinf = child(inner, "iinf");
  const iloc = child(inner, "iloc");
  if (iinf && iloc) {
    const bytes = itemBytes(iloc, child(inner, "idat"), u8);
    for (const [id, { type, mime }] of itemInfo(iinf)) {
      const xmp = type === "mime" && /rdf\+xml/.test(mime);
      if (type !== "Exif" && !xmp) continue;
      const data = concat(bytes.get(id) ?? []);
      if (!data.length) continue;
      if (type === "Exif") {
        try {
          // Four bytes say how far ahead the EXIF itself starts.
          const tiff = data.subarray(4 + view(data).getUint32(0));
          const exif = startsWith(tiff, "Exif\0\0") ? tiff.subarray(6) : tiff;
          entries.push(
            ...exifEntries(loadExif("Exif\0\0" + latin1Decode(exif))).map(
              (e) => ({
                ...e,
                editable: false,
                removable: false,
                keep: false,
                note: undefined,
              })
            )
          );
        } catch {
          entries.push(
            fixed({
              group: "Other data",
              label: "Unreadable EXIF",
              value: formatBytes(data.length),
            })
          );
        }
      } else {
        const lines = xmpLines(looseDecode(data));
        entries.push(
          fixed({
            group: "Editing notes",
            label: "XMP",
            value: lines.join("\n") || formatBytes(data.length),
            multiline: true,
          })
        );
      }
    }
  }
  const iprp = child(inner, "iprp");
  const avif = brands(u8).some((b) => /^avi[fs]$/.test(b));
  const name = avif ? "AVIF" : "HEIC";
  return {
    entries,
    label: `${name} image`,
    dims: iprp ? dimensions(iprp) : null,
    readOnly: true,
    readOnlyNote: `Undertext can read ${name} files but can’t rewrite them. To change what this one carries, export it as a JPEG and open that.`,
  };
}

export const heic = {
  id: "heic",
  label: "HEIC image",
  test: isHeic,
  read: readHeic,
  write: async () => {
    throw new Error("This kind of file can’t be rewritten here.");
  },
};
