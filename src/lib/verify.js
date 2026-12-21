// Opens a file that was just written and looks for what was removed, both
// as fields and as text anywhere in its bytes.

import { latin1Decode, utf8Encode } from "./bytes.js";

// Shorter values turn up by chance, or inside other words.
const MIN_LENGTH = 6;
const MAX_LENGTH = 120;
const COMMON = /^[\d\s.,:;/+-]{1,10}$/;

// The pieces of a value worth searching for: the lines of a block, without
// the "Creator: " in front of each.
function pieces(text) {
  return text
    .split("\n")
    .flatMap((line) => [line, line.replace(/^[^:]{1,40}: /, "")])
    .flatMap((line) => [line, ...line.split(/ · |, /)])
    .map((s) => s.trim());
}

// The ways a piece of text may be stored.
function spellings(s) {
  const wide = (big) =>
    Array.from({ length: s.length }, (_, i) => {
      const c = s.charCodeAt(i);
      const pair = [c >> 8, c & 0xff];
      return String.fromCharCode(...(big ? pair : pair.reverse()));
    }).join("");
  const xml = s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return [
    ...new Set([
      s,
      latin1Decode(utf8Encode(s)),
      latin1Decode(utf8Encode(xml)),
      wide(true),
      wide(false),
    ]),
  ];
}

const textsOf = async (format, u8) =>
  format.texts ? format.texts(u8) : [latin1Decode(u8)];

const fieldKey = (e, value) => `${e.label}\n${value}`;

// Returns { fields, traces, searched, short }:
//   fields    labels of removed fields that are still there
//   traces    labels whose text still appears somewhere in the file
//   searched  how many pieces of text were looked for
//   short     whether some were too short to look for
export async function verify(format, before, after, entries) {
  const gone = entries.filter(
    (e) =>
      !e.added && e.original.trim() && (e.removed || e.value !== e.original)
  );
  const kept = entries.filter((e) => !e.removed);

  // As fields: compare what is there with what should be.
  const expected = new Map();
  for (const e of kept) {
    const k = fieldKey(e, e.value);
    expected.set(k, (expected.get(k) ?? 0) + 1);
  }
  const { entries: again } = await format.read(after);
  const found = new Map();
  for (const e of again) {
    const k = fieldKey(e, e.value);
    found.set(k, (found.get(k) ?? 0) + 1);
  }
  const fields = new Set();
  for (const e of gone) {
    const k = fieldKey(e, e.original);
    if ((found.get(k) ?? 0) > (expected.get(k) ?? 0)) fields.add(e.label);
  }

  // As text: only what could be found in the original can be missed here.
  const keptText = kept.map((e) => `${e.label}\n${e.value}`).join("\n");
  const wanted = new Map();
  let short = false;
  for (const e of gone) {
    if (e.picture) continue;
    for (const p of pieces(e.original)) {
      if (!p) continue;
      if (p.length < MIN_LENGTH || COMMON.test(p)) short = true;
      else {
        const s = p.slice(0, MAX_LENGTH);
        if (!keptText.includes(s) && !wanted.has(s)) wanted.set(s, e.label);
      }
    }
  }
  const traces = new Set();
  let searched = 0;
  if (wanted.size) {
    const was = await textsOf(format, before);
    const is = await textsOf(format, after);
    const holds = (texts, s) =>
      spellings(s).some((x) => texts.some((t) => t.includes(x)));
    for (const [s, label] of wanted) {
      if (!holds(was, s)) continue;
      searched++;
      if (!fields.has(label) && holds(is, s)) traces.add(label);
    }
  }
  return { fields: [...fields], traces: [...traces], searched, short };
}

const list = (labels) =>
  labels.length > 3
    ? `${labels.slice(0, 3).join(", ")} and ${labels.length - 3} more`
    : labels.join(", ");

// One plain line about the result, or "" when nothing was removed.
export function describeCheck({ fields, traces, searched, short }) {
  if (fields.length)
    return `Checked the copy: it still holds ${list(fields)}. Don’t rely on it being clean.`;
  if (traces.length)
    return `Checked the copy: the fields are gone, but the words from ${list(traces)} still appear somewhere in it, maybe in what it shows.`;
  if (searched)
    return `Checked the copy: what you removed isn’t in it.${short ? " Very short values were only checked as fields." : ""}`;
  return "Checked the copy: the fields you removed are gone.";
}
