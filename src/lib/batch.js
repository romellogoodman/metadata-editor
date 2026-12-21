// Many files at once: look at each, then clean each with a preset. Only
// counts are held between the two, so a big folder doesn't fill memory.

import { countChanges, copyName } from "./changes.js";
import { isChanged, placeEntry } from "./entries.js";
import { coordinates } from "./exif.js";
import { detect } from "./formats/index.js";
import { applyPreset } from "./presets.js";
import { summarize } from "./summary.js";
import { verify } from "./verify.js";

const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());

// { file, path } -> { file, path, kind, carries, gives, skip }
// `skip` says why a file will be left out, or is null.
export async function inspect({ file, path }) {
  const item = { file, path, kind: "", carries: 0, gives: [], skip: null };
  if (!file) return { ...item, skip: "Couldn’t be opened." };
  try {
    const u8 = await bytesOf(file);
    const format = detect(u8, file);
    if (format.id === "unknown")
      return { ...item, skip: "Not a kind of file this can look inside." };
    const result = await format.read(u8, file);
    const entries = result.entries.map(placeEntry);
    return {
      ...item,
      kind: (result.label ?? format.label).split(" ")[0],
      carries: entries.length,
      gives: summarize(entries, coordinates(entries)).map((g) => g.label),
      skip: result.readOnly ? "Can be read but not rewritten." : null,
    };
  } catch (err) {
    return { ...item, skip: `Couldn’t be read. ${err.message}` };
  }
}

// Returns { name, bytes, counts, check }. Throws if it can't be done.
export async function clean({ file, path }, preset) {
  const u8 = await bytesOf(file);
  const format = detect(u8, file);
  const read = await format.read(u8, file);
  const entries = applyPreset(preset, read.entries.map(placeEntry), format);
  const counts = countChanges(entries);
  if (!entries.some(isChanged))
    return { name: path, bytes: u8, counts, check: null };
  const bytes = await format.write(u8, entries);
  const check = await verify(format, u8, bytes, entries);
  const slash = path.lastIndexOf("/") + 1;
  const name = path.slice(0, slash) + copyName(path.slice(slash), counts);
  return { name, bytes, counts, check };
}
