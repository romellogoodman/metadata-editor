import { entry, isChanged } from "../entries.js";
import {
  concat,
  formatBytes,
  latin1Decode,
  sniffImageType,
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
  customLabel,
  customName,
  iptcLines,
  setXmpCustom,
  xmpCustomFields,
  xmpLines,
} from "../xmp.js";

const XMP_NS = "http://ns.adobe.com/xap/1.0/\0";
const XMP_EXT = "http://ns.adobe.com/xmp/extension/\0";
const COM = 0xfe;

export const isJpeg = (u8) => startsWith(u8, [0xff, 0xd8, 0xff]);

// Splits a JPEG into marker segments (SOI excluded) and whatever follows EOI.
export function parseJpeg(u8) {
  const segs = [];
  let p = 2;
  while (p + 1 < u8.length) {
    if (u8[p] !== 0xff) break;
    const m = u8[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m === 0xd9) {
      segs.push({ marker: m, raw: u8.subarray(p, p + 2) });
      p += 2;
      break;
    }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      segs.push({ marker: m, raw: u8.subarray(p, p + 2) });
      p += 2;
      continue;
    }
    const len = (u8[p + 2] << 8) | u8[p + 3];
    const end = Math.min(p + 2 + len, u8.length);
    const seg = {
      marker: m,
      raw: u8.subarray(p, end),
      data: u8.subarray(p + 4, end),
    };
    if (m === 0xda) {
      // Entropy-coded data runs until a marker other than a stuffed 0xFF00
      // or a restart marker.
      let q = end;
      while (q < u8.length - 1) {
        if (u8[q] === 0xff) {
          const n = u8[q + 1];
          if (n !== 0 && !(n >= 0xd0 && n <= 0xd7)) break;
        }
        q++;
      }
      if (q >= u8.length - 1) q = u8.length;
      seg.raw = u8.subarray(p, q);
      segs.push(seg);
      p = q;
      continue;
    }
    segs.push(seg);
    p = end;
  }
  return { segs, trailing: u8.subarray(Math.min(p, u8.length)) };
}

function segment(marker, body) {
  if (body.length + 2 > 0xffff)
    throw new Error("This block is too large to fit in a JPEG segment.");
  const head = new Uint8Array([
    0xff,
    marker,
    (body.length + 2) >> 8,
    (body.length + 2) & 0xff,
  ]);
  return concat([head, body]);
}

const kindOf = (s) => {
  const d = s.data;
  if (!d) return null;
  if (s.marker === 0xe1 && startsWith(d, "Exif\0")) return "exif";
  if (s.marker === 0xe1 && (startsWith(d, XMP_NS) || startsWith(d, XMP_EXT)))
    return "xmp";
  if (s.marker === 0xe2 && startsWith(d, "ICC_PROFILE\0")) return "icc";
  if (s.marker === 0xe2 && startsWith(d, "MPF\0")) return "mpf";
  if (s.marker === 0xeb) return "c2pa";
  if (s.marker === 0xed && startsWith(d, "Photoshop 3.0\0")) return "iptc";
  if (s.marker === COM) return "com";
  if (s.marker === 0xe0 || s.marker === 0xee) return null; // JFIF, Adobe: needed to draw
  if (s.marker >= 0xe1 && s.marker <= 0xef) return "app";
  return null;
};

function iccName(segs) {
  const profile = concat(segs.map((s) => s.data.subarray(14)));
  const count =
    (profile[128] << 24) |
    (profile[129] << 16) |
    (profile[130] << 8) |
    profile[131];
  for (let i = 0; i < count && 132 + i * 12 + 12 <= profile.length; i++) {
    const t = 132 + i * 12;
    if (latin1Decode(profile.subarray(t, t + 4)) !== "desc") continue;
    const off =
      (profile[t + 4] << 24) |
      (profile[t + 5] << 16) |
      (profile[t + 6] << 8) |
      profile[t + 7];
    const type = latin1Decode(profile.subarray(off, off + 4));
    if (type === "desc") {
      const n =
        (profile[off + 8] << 24) |
        (profile[off + 9] << 16) |
        (profile[off + 10] << 8) |
        profile[off + 11];
      return latin1Decode(profile.subarray(off + 12, off + 12 + n)).replace(
        /\0+$/,
        ""
      );
    }
    if (type === "mluc") {
      const len =
        (profile[off + 20] << 24) |
        (profile[off + 21] << 16) |
        (profile[off + 22] << 8) |
        profile[off + 23];
      const at =
        off +
        ((profile[off + 24] << 24) |
          (profile[off + 25] << 16) |
          (profile[off + 26] << 8) |
          profile[off + 27]);
      let s = "";
      for (let j = 0; j + 1 < len; j += 2)
        s += String.fromCharCode((profile[at + j] << 8) | profile[at + j + 1]);
      return s;
    }
  }
  return "";
}

function mainXmp(segs, indexes) {
  const i = indexes.find((j) => startsWith(segs[j].data, XMP_NS));
  return i == null ? "" : looseDecode(segs[i].data.subarray(XMP_NS.length));
}

function customEntry(name, value = "", added = false) {
  return entry({
    group: "Words",
    label: customLabel(name),
    key: name,
    value,
    editable: true,
    added,
    multiline: value.length > 60,
    ref: { xmpCustom: name },
  });
}

export async function readJpeg(u8) {
  const { segs, trailing } = parseJpeg(u8);
  const entries = [];
  const grouped = { xmp: [], icc: [], c2pa: [], mpf: [] };

  segs.forEach((s, i) => {
    const kind = kindOf(s);
    if (kind === "exif") {
      try {
        const obj = loadExif(latin1Decode(s.data));
        entries.push(...exifEntries(obj, { seg: i }));
      } catch {
        entries.push(
          entry({
            group: "Other data",
            label: "Unreadable EXIF",
            value: formatBytes(s.raw.length),
            ref: { segs: [i] },
          })
        );
      }
    } else if (kind === "com") {
      const value = looseDecode(s.data).replace(/\0+$/, "");
      entries.push(
        entry({
          group: "Words",
          label: "Comment",
          value,
          editable: true,
          multiline: value.length > 60,
          ref: { segs: [i], com: true },
        })
      );
    } else if (kind === "iptc") {
      const lines = iptcLines(s.data.subarray(14));
      entries.push(
        entry({
          group: "Captions and credits",
          label: "IPTC",
          value:
            lines.join("\n") || `Empty block, ${formatBytes(s.raw.length)}`,
          multiline: true,
          ref: { segs: [i] },
        })
      );
    } else if (kind === "app") {
      entries.push(
        entry({
          group: "Other data",
          label: `APP${s.marker - 0xe0} block`,
          value: formatBytes(s.raw.length),
          ref: { segs: [i] },
        })
      );
    } else if (kind) {
      grouped[kind].push(i);
    }
  });

  if (grouped.xmp.length) {
    const text = mainXmp(segs, grouped.xmp);
    const lines = xmpLines(text);
    const custom = xmpCustomFields(text);
    for (const { name, value } of custom) {
      entries.push(customEntry(name, value));
    }
    // Only show the block itself when it holds more than custom fields.
    if (lines.length || !custom.length) {
      const size = grouped.xmp.reduce((n, i) => n + segs[i].raw.length, 0);
      entries.push(
        entry({
          group: "Editing notes",
          label: "XMP",
          value: lines.join("\n") || formatBytes(size),
          multiline: true,
          ref: { segs: grouped.xmp, xmpBlock: true },
        })
      );
    }
  }
  if (grouped.icc.length) {
    const name = iccName(grouped.icc.map((i) => segs[i]));
    entries.push(
      entry({
        group: "Color",
        label: "Color profile",
        value: name || "Embedded ICC profile",
        ref: { segs: grouped.icc },
      })
    );
  }
  if (grouped.c2pa.length) {
    const size = grouped.c2pa.reduce((n, i) => n + segs[i].raw.length, 0);
    entries.push(
      entry({
        group: "Content credentials",
        label: "C2PA manifest",
        value: formatBytes(size),
        ref: { segs: grouped.c2pa },
      })
    );
  }
  if (grouped.mpf.length) {
    entries.push(
      entry({
        group: "After the end",
        label: "Index of extra images",
        note: "Points to the pictures after the end. Safe to remove with them.",
        value: "Points to the pictures stored after this one",
        ref: { segs: grouped.mpf },
      })
    );
  }
  if (trailing.length) {
    entries.push(
      entry({
        group: "After the end",
        label: isJpeg(trailing) ? "Another image" : "Trailing bytes",
        note: "Some apps leave a second picture or a note here. The file opens fine without it, so it is safe to remove.",
        value: formatBytes(trailing.length),
        picture: sniffImageType(trailing) ? trailing : null,
        ref: { trailing: true },
      })
    );
  }
  return { entries };
}

export async function writeJpeg(u8, entries) {
  const { segs, trailing } = parseJpeg(u8);
  const out = segs.map((s) => s.raw);
  const drop = new Set();

  // EXIF: rebuilt only when one of its entries changed.
  const exifIdx = segs.findIndex((s) => kindOf(s) === "exif");
  const exifEntries = entries.filter((e) => e.ref?.exif);
  let newExif = null;
  if (exifEntries.some(isChanged)) {
    const base =
      exifIdx >= 0 ? loadExif(latin1Decode(segs[exifIdx].data)) : emptyExif();
    const dumped = writeExif(base, exifEntries);
    newExif = dumped ? segment(0xe1, latin1Encode(dumped)) : null;
    if (exifIdx >= 0) {
      if (newExif) out[exifIdx] = newExif;
      else drop.add(exifIdx);
      newExif = null;
    }
  }

  const added = [];
  for (const e of entries) {
    if (e.ref?.segs) {
      if (e.removed) e.ref.segs.forEach((i) => drop.add(i));
      else if (e.ref.com && e.value !== e.original)
        out[e.ref.segs[0]] = segment(COM, utf8Encode(e.value));
    } else if (e.ref?.newCom && !e.removed) {
      added.push(segment(COM, utf8Encode(e.value)));
    }
  }

  // XMP: rewritten when a custom field changed. The rest of the packet is
  // kept unless the person removed the XMP block.
  const custom = entries.filter((e) => e.ref?.xmpCustom);
  let newXmp = null;
  if (custom.some(isChanged)) {
    const xmpIdx = segs.findIndex(
      (s) => kindOf(s) === "xmp" && startsWith(s.data, XMP_NS)
    );
    const block = entries.find((e) => e.ref?.xmpBlock);
    // With no XMP entry shown, the packet held only custom fields.
    const base =
      xmpIdx >= 0 && block && !block.removed ? mainXmp(segs, [xmpIdx]) : null;
    const fields = custom
      .filter((e) => !e.removed)
      .map((e) => ({ name: e.key, value: e.value }));
    const xml = fields.length || base ? setXmpCustom(base, fields) : null;
    const seg = xml
      ? segment(0xe1, concat([latin1Encode(XMP_NS), utf8Encode(xml)]))
      : null;
    if (xmpIdx >= 0 && !block?.removed) {
      if (seg) out[xmpIdx] = seg;
      else drop.add(xmpIdx);
    } else {
      newXmp = seg;
    }
  }

  const kept = out.filter((_, i) => !drop.has(i));
  // New EXIF goes right after JFIF, new XMP after that; new comments
  // before the image tables.
  const head = segs[0]?.marker === 0xe0 ? 1 : 0;
  if (newXmp) kept.splice(head, 0, newXmp);
  if (newExif) kept.splice(head, 0, newExif);
  if (added.length) {
    const at = kept.findIndex(
      (raw) => !(raw[1] >= 0xe0 && raw[1] <= 0xef) && raw[1] !== COM
    );
    kept.splice(at < 0 ? kept.length : at, 0, ...added);
  }
  const keepTrailing = !entries.some((e) => e.ref?.trailing && e.removed);
  return concat([
    new Uint8Array([0xff, 0xd8]),
    ...kept,
    keepTrailing ? trailing : new Uint8Array(),
  ]);
}

export const jpeg = {
  id: "jpeg",
  label: "JPEG image",
  test: (u8) => isJpeg(u8),
  read: readJpeg,
  write: writeJpeg,
  freeKey: true,
  create(key) {
    if (key === "Comment") {
      return entry({
        group: "Words",
        label: "Comment",
        editable: true,
        added: true,
        ref: { newCom: true },
      });
    }
    const exif = ADDABLE_EXIF.find((o) => o.key === key);
    return exif ? newExifEntry(exif) : customEntry(customName(key), "", true);
  },
};
