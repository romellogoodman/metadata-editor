// Ways to clear a file in one go. Each works on the entries a format read,
// and leaves alone what the person added. Entries marked `keep` (which way
// up a picture goes) stay unless removed by hand.

import { latin1Decode } from "./bytes.js";
import { isChanged } from "./entries.js";

export const PRESETS = [
  {
    id: "everything",
    label: "Remove everything",
    note: "Clears all of it, except which way up a picture goes.",
  },
  {
    id: "location",
    label: "Remove location",
    note: "Clears where it was made. Blocks that mention a place, or can’t be read, go too.",
  },
  {
    id: "credit",
    label: "Keep only credit",
    note: "Clears all but the names of who made it and who owns it.",
  },
];

const PLACE_LINE =
  /^[^:\n]*(gps|latitude|longitude|\bcity\b|sublocation|country|province|\bstate\b|location)[^:\n]*:/im;
// A block shown only as its size, "1.2 KB", couldn't be read.
const ONLY_SIZE = /^[\d.]+ (B|KB|MB)$/;

function holdsPlace(e) {
  if (e.group === "Location") return true;
  if (e.label === "Unreadable EXIF" || /^raw profile/i.test(e.label))
    return true;
  if (e.group === "After the end")
    return !!e.picture && latin1Decode(e.picture).includes("Exif\0\0");
  if (["Editing notes", "Captions and credits"].includes(e.group))
    return PLACE_LINE.test(e.value) || ONLY_SIZE.test(e.value);
  return false;
}

const MAKERS = ["artist", "author", "authors", "by-line", "creator"];
const OWNERS = ["copyright", "copyright notice", "rights"];
const isOne = (labels) => (e) =>
  e.editable && labels.includes(e.label.toLowerCase()) && e.value.trim();

// Names in a block that can only go whole, like XMP: "Creator: Jamie".
function nameIn(entries, pattern) {
  for (const e of entries) {
    if (e.editable) continue;
    const m = e.value.match(pattern);
    if (m) return m[1].trim();
  }
  return null;
}
const MAKER_LINE = /^(?:creator|author|artist|by-line)\s*:\s*(.+)$/im;
const OWNER_LINE = /^(?:rights|copyright notice|copyright)\s*:\s*(.+)$/im;

function keepCredit(entries, format) {
  const isMaker = isOne(MAKERS);
  const isOwner = isOne(OWNERS);
  const live = entries.filter((e) => !e.removed);
  const next = clear(entries, (e) => !isMaker(e) && !isOwner(e));
  // The credit may sit only in a block that is about to go. Carry it over.
  const lift = (has, pattern, key) => {
    const value = live.some(has) ? null : nameIn(live, pattern);
    if (value) next.push({ ...format.create(key), value });
  };
  const byExif = format.id === "jpeg" || format.id === "webp";
  lift(isMaker, MAKER_LINE, byExif ? "Artist" : "Author");
  lift(isOwner, OWNER_LINE, "Copyright");
  return next;
}

const clear = (entries, test) =>
  entries.map((e) =>
    e.removable && !e.added && !e.keep && !e.removed && test(e)
      ? { ...e, removed: true }
      : e
  );

export function applyPreset(id, entries, format) {
  if (id === "credit") return keepCredit(entries, format);
  if (id !== "location") return clear(entries, () => true);
  const next = clear(entries, holdsPlace);
  // The index of extra pictures is no use once they are gone.
  return next.some((e) => e.ref?.trailing && e.removed)
    ? clear(next, (e) => e.label === "Index of extra images")
    : next;
}

// Whether a preset would do anything.
export const presetApplies = (id, entries, format) =>
  applyPreset(id, entries, format).filter(isChanged).length >
  entries.filter(isChanged).length;
