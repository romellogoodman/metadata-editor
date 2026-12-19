// An entry is one thing a file carries. Formats produce entries on read and
// consume them (with the person's edits) on write. `ref` is the format's own
// locator for where the entry lives in the bytes.

let counter = 0;

export function entry(fields) {
  const value = fields.value ?? "";
  return {
    id: `e${++counter}`,
    group: "Other data",
    label: "",
    editable: false,
    removable: true,
    multiline: false,
    input: "text",
    removed: false,
    added: false,
    ...fields,
    value,
    original: fields.added ? "" : value,
  };
}

export const isChanged = (e) => e.added || e.removed || e.value !== e.original;

export const isPresent = (e) => !e.removed;

// The two fields offered to everyone: a message in a bottle.
export const MESSAGE_FIELDS = [
  {
    key: "Message",
    multiline: true,
    placeholder: "Something for whoever finds it",
  },
  { key: "Sender", placeholder: "Who it's from" },
];

const MESSAGE_KEYS = new Set(MESSAGE_FIELDS.map((f) => f.key.toLowerCase()));

// Messages and senders read back into their own section, wherever the
// format stored them.
export function placeEntry(e) {
  if (!MESSAGE_KEYS.has(e.label.toLowerCase())) return e;
  return {
    ...e,
    group: "Message",
    multiline: e.label.toLowerCase() === "message",
  };
}

// Groups in display order, each with the line shown under its name.
export const GROUPS = [
  ["Message", "Left inside it for whoever opens it next."],
  ["Location", "Where it was made."],
  ["Time", "When it was made, and when it changed."],
  ["Words", "Names and words left inside it."],
  ["Device", "What made it."],
  ["Settings", "How it was made."],
  ["Thumbnail", "A smaller copy of itself, sometimes from before an edit."],
  ["After the end", "Bytes past the point where the file says it ends."],
  ["Fingerprints", "IDs that tie this file to its copies."],
  ["History", "Earlier saves of this file."],
  ["Content credentials", "A signed record of how it was made."],
  ["Editing notes", "Notes from editing software, often with its history."],
  ["Captions and credits", "Captions and credits for newsrooms and archives."],
  ["Color", "How its colors should look. Removing it can change them."],
  ["Drawing program", "Traces of the program it was drawn in."],
  ["Other data", "Data this tool can name but not read."],
];

export function groupEntries(entries) {
  const byGroup = new Map();
  for (const e of entries) {
    if (!byGroup.has(e.group)) byGroup.set(e.group, []);
    byGroup.get(e.group).push(e);
  }
  return GROUPS.filter(([name]) => byGroup.has(name)).map(([name, note]) => ({
    name,
    note,
    entries: byGroup.get(name),
  }));
}

export function humanize(name) {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ");
}
