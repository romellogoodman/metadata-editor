// EXIF read/write on top of piexifjs. Works on the "Exif\0\0"-prefixed TIFF
// block, which is what JPEG APP1 carries and what PNG eXIf carries minus the
// prefix.

import piexif from "piexifjs";
import { entry, humanize } from "./entries.js";
import {
  formatBytes,
  latin1Decode,
  latin1Encode,
  looseDecode,
  utf8Encode,
} from "./bytes.js";

const IFDS = ["0th", "Exif", "GPS", "Interop"];
const POINTERS = new Set([34665, 34853, 40965]);
const ASCII = "Ascii";
const USER_COMMENT = 37510;
const ORIENTATION = 274;
const XP_TAGS = new Set([40091, 40092, 40093, 40094, 40095]);

const DEVICE = new Set([
  "Make",
  "Model",
  "LensMake",
  "LensModel",
  "LensSpecification",
  "BodySerialNumber",
  "LensSerialNumber",
  "Software",
  "HostComputer",
  "MakerNote",
  "CameraSerialNumber",
]);
const DESCRIPTION = new Set([
  "Artist",
  "Copyright",
  "ImageDescription",
  "UserComment",
  "CameraOwnerName",
  "XPTitle",
  "XPComment",
  "XPAuthor",
  "XPKeywords",
  "XPSubject",
  "DocumentName",
  "PageName",
]);
const FINGERPRINTS = new Set(["ImageUniqueID"]);

function groupFor(ifd, name) {
  if (ifd === "GPS") return "Location";
  if (/DateTime|OffsetTime|SubSecTime/.test(name)) return "Time";
  if (DEVICE.has(name)) return "Device";
  if (DESCRIPTION.has(name)) return "Words";
  if (FINGERPRINTS.has(name)) return "Fingerprints";
  return "Settings";
}

const LABELS = {
  XPTitle: "Title",
  XPComment: "Comments",
  XPAuthor: "Authors",
  XPKeywords: "Keywords",
  XPSubject: "Subject",
  ImageUniqueID: "Image unique ID",
  MakerNote: "Maker note",
};

const ratio = ([n, d]) => (d ? +(n / d).toFixed(6) : 0);
const isRational = (v) =>
  Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);

function decodeAscii(raw) {
  return looseDecode(latin1Encode(String(raw))).replace(/\0+$/, "");
}

function decodeUcs2(bytes) {
  let s = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const c = bytes[i] | (bytes[i + 1] << 8);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function decodeUserComment(raw) {
  const s = String(raw);
  const charset = s.slice(0, 8);
  const body = s.slice(8);
  if (charset.startsWith("ASCII") || charset === "\0\0\0\0\0\0\0\0") {
    return { text: decodeAscii(body), editable: true };
  }
  if (charset.startsWith("UNICODE")) {
    return { text: decodeUcs2(latin1Encode(body)), editable: true };
  }
  return { text: decodeAscii(body), editable: false };
}

const GPS_DMS = new Set([2, 4, 20, 22]);

function formatTag(ifd, tag, type, raw) {
  if (
    ifd === "GPS" &&
    GPS_DMS.has(tag) &&
    Array.isArray(raw) &&
    raw.length === 3
  ) {
    const [d, m, s] = raw.map(ratio);
    return { value: `${d}° ${m}′ ${s}″` };
  }
  if (tag === USER_COMMENT) {
    const { text, editable } = decodeUserComment(raw);
    return { value: text, editable };
  }
  if (XP_TAGS.has(tag)) return { value: decodeUcs2(raw), editable: true };
  if (type === ASCII) return { value: decodeAscii(raw), editable: true };
  if (typeof raw === "string") {
    if (raw.length > 64) return { value: `${formatBytes(raw.length)} of data` };

    if (/^[\x20-\x7e]*$/.test(raw)) return { value: raw };
    return {
      value: Array.from(latin1Encode(raw), (b) =>
        b.toString(16).padStart(2, "0")
      ).join(" "),
    };
  }
  if (isRational(raw)) return { value: String(ratio(raw)) };
  if (Array.isArray(raw)) {
    const parts = raw.map((v) => (isRational(v) ? ratio(v) : v));
    if (parts.length > 16) return { value: `${parts.length} values` };
    return { value: parts.join(", ") };
  }
  return { value: String(raw) };
}

function encodeTag(tag, value) {
  if (tag === USER_COMMENT)
    return "ASCII\0\0\0" + latin1Decode(utf8Encode(value));
  if (XP_TAGS.has(tag)) {
    const out = [];
    for (const ch of value) {
      const c = ch.charCodeAt(0);
      out.push(c & 0xff, c >> 8);
    }
    return [...out, 0, 0];
  }
  return latin1Decode(utf8Encode(value));
}

export function emptyExif() {
  return {
    "0th": {},
    Exif: {},
    GPS: {},
    Interop: {},
    "1st": {},
    thumbnail: null,
  };
}

// `segment` is a latin1 string starting with "Exif\0\0".
export function loadExif(segment) {
  return { ...emptyExif(), ...piexif.load(segment) };
}

export function exifEntries(obj, baseRef = {}) {
  const out = [];
  for (const ifd of IFDS) {
    for (const key of Object.keys(obj[ifd] || {})) {
      const tag = Number(key);
      if (POINTERS.has(tag)) continue;
      const info = piexif.TAGS[ifd]?.[tag];
      const name = info?.name ?? `Tag ${tag}`;
      const raw = obj[ifd][key];
      const { value, editable = false } = formatTag(ifd, tag, info?.type, raw);
      // Removing it would turn the picture on its side, so clearing
      // everything leaves it. It can still be removed by hand.
      const turns = ifd === "0th" && tag === ORIENTATION && raw > 1 && raw <= 8;
      out.push(
        entry({
          ...(turns && {
            keep: true,
            note: "Tells apps which way up to show the picture. It says nothing about you, so it stays unless you remove it here.",
          }),
          group: groupFor(ifd, name),
          label: LABELS[name] ?? humanize(name),
          value,
          editable,
          multiline: editable && value.length > 60,
          raw,
          ref: { ...baseRef, exif: { ifd, tag } },
        })
      );
    }
  }
  if (obj.thumbnail) {
    out.push(
      entry({
        group: "Thumbnail",
        label: "Embedded thumbnail",
        note: "Can show the picture as it was before it was cropped or edited. Safe to remove.",
        value: formatBytes(obj.thumbnail.length),
        picture: latin1Encode(obj.thumbnail),
        ref: { ...baseRef, exif: { thumbnail: true } },
      })
    );
  }
  return out;
}

// Applies edits to a copy of `obj`. Returns the new "Exif\0\0…" segment
// string, or null when nothing is left to carry.
export function writeExif(obj, entries) {
  const next = JSON.parse(JSON.stringify(obj));
  for (const ifd of [...IFDS, "1st"]) {
    next[ifd] ||= {};
    // piexif writes its own pointers between blocks; old ones would point
    // at nothing and keep an empty block alive.
    for (const tag of POINTERS) delete next[ifd][tag];
  }
  for (const e of entries) {
    const { ifd, tag, thumbnail } = e.ref.exif;
    if (thumbnail) {
      if (e.removed) {
        next.thumbnail = null;
        next["1st"] = {};
      }
      continue;
    }
    if (e.removed) delete next[ifd][tag];
    else if (e.added || e.value !== e.original)
      next[ifd][tag] = encodeTag(tag, e.value);
  }
  if (!next.thumbnail) {
    next.thumbnail = null;
    next["1st"] = {};
  }
  const empty =
    IFDS.every((k) => !Object.keys(next[k]).length) && !next.thumbnail;
  return empty ? null : piexif.dump(next);
}

// Tags a person can add to a JPEG that has none of them yet. Title,
// Subject and Keywords are the Windows fields that Explorer and most photo
// apps show.
export const ADDABLE_EXIF = [
  { key: "Title", ifd: "0th", tag: 40091 },
  { key: "Subject", ifd: "0th", tag: 40095 },
  {
    key: "Keywords",
    ifd: "0th",
    tag: 40094,
    placeholder: "Separate with semicolons",
  },
  { key: "Artist", ifd: "0th", tag: 315 },
  { key: "Copyright", ifd: "0th", tag: 33432 },
  { key: "Image description", ifd: "0th", tag: 270 },
  { key: "User comment", ifd: "Exif", tag: USER_COMMENT },
  {
    key: "Date taken",
    ifd: "Exif",
    tag: 36867,
    placeholder: "YYYY:MM:DD HH:MM:SS",
  },
  { key: "Make", ifd: "0th", tag: 271 },
  { key: "Model", ifd: "0th", tag: 272 },
  { key: "Software", ifd: "0th", tag: 305 },
];

export function newExifEntry({ key, ifd, tag }, baseRef = {}) {
  const name = piexif.TAGS[ifd]?.[tag]?.name ?? key;
  return entry({
    group: groupFor(ifd, name),
    label: key,
    editable: true,
    added: true,
    ref: { ...baseRef, exif: { ifd, tag } },
  });
}

function dms(parts, refValue) {
  if (!Array.isArray(parts) || parts.length !== 3) return null;
  const [d, m, s] = parts.map(ratio);
  const sign = /[SW]/.test(String(refValue)) ? -1 : 1;
  return sign * (d + m / 60 + s / 3600);
}

// Decimal coordinates from the GPS entries still present, or null.
export function coordinates(entries) {
  const raw = {};
  for (const e of entries) {
    if (!e.removed && e.ref?.exif?.ifd === "GPS") raw[e.ref.exif.tag] = e.raw;
  }
  const lat = dms(raw[2], raw[1]);
  const lon = dms(raw[4], raw[3]);
  if (lat == null || lon == null || (lat === 0 && lon === 0)) return null;
  return { lat, lon };
}
