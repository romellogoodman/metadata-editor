// pdf-lib is large, so it loads the first time a PDF is opened.
let lib;
const pdfLib = async () => (lib ??= await import("pdf-lib"));
import { entry } from "../entries.js";
import {
  countOccurrences,
  formatBytes,
  inflateLoose,
  latin1Decode,
  looseDecode,
  startsWith,
} from "../bytes.js";
import { xmpLines } from "../xmp.js";

const STANDARD = {
  Title: ["Words", "Title"],
  Author: ["Words", "Author"],
  Subject: ["Words", "Subject"],
  Keywords: ["Words", "Keywords"],
  Creator: ["Device", "Made with"],
  Producer: ["Device", "Converted by"],
  CreationDate: ["Time", "Created"],
  ModDate: ["Time", "Modified"],
};
const DATES = new Set(["CreationDate", "ModDate"]);

export const isPdf = (u8) => {
  for (let i = 0; i < Math.min(1024, u8.length - 4); i++)
    if (startsWith(u8, "%PDF", i)) return true;
  return false;
};

const load = async (u8) =>
  (await pdfLib()).PDFDocument.load(u8, {
    updateMetadata: false,
    ignoreEncryption: true,
  });

// "YYYY-MM-DDTHH:mm:ss" in local time, for <input type="datetime-local">.
function toLocalInput(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function readValue(doc, key, obj) {
  const { PDFString, PDFHexString } = lib;
  const v = doc.context.lookup(obj);
  if (v instanceof PDFString || v instanceof PDFHexString) {
    if (DATES.has(key)) {
      try {
        return { value: toLocalInput(v.decodeDate()), input: "datetime" };
      } catch {
        return { value: v.decodeText() };
      }
    }
    return { value: v.decodeText() };
  }
  return { value: String(v), readOnly: true };
}

function pageCount(doc) {
  try {
    return [["Pages", String(doc.getPageCount())]];
  } catch {
    return [];
  }
}

// Everything the document still points to, starting from its trailer.
function reachable(doc) {
  const { PDFRef, PDFDict, PDFArray, PDFStream } = lib;
  const { Root, Info, Encrypt, ID } = doc.context.trailerInfo;
  const seen = new Set();
  const stack = [Root, Info, Encrypt, ID];
  while (stack.length) {
    const obj = stack.pop();
    if (obj instanceof PDFRef) {
      if (seen.has(obj)) continue;
      seen.add(obj);
      stack.push(doc.context.lookup(obj));
    } else if (obj instanceof PDFDict) stack.push(...obj.values());
    else if (obj instanceof PDFArray) stack.push(...obj.asArray());
    else if (obj instanceof PDFStream) stack.push(obj.dict);
  }
  return seen;
}

// pdf-lib writes out every object it knows, linked or not. Deleting a link
// alone would leave the removed data in the file, so drop what's unlinked.
function sweep(doc) {
  const seen = reachable(doc);
  for (const [ref] of doc.context.enumerateIndirectObjects())
    if (!seen.has(ref)) doc.context.delete(ref);
}

// Pages, images and fonts can carry notes of their own, apart from the
// document's. Returns [{ kind, key, dict }].
function nestedNotes(doc) {
  const { PDFDict, PDFStream, PDFName } = lib;
  const seen = reachable(doc);
  const out = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!seen.has(ref)) continue;
    const dict = obj instanceof PDFStream ? obj.dict : obj;
    if (!(dict instanceof PDFDict)) continue;
    const is = (key, name) => dict.get(PDFName.of(key)) === PDFName.of(name);
    if (dict.has(PDFName.of("PieceInfo")))
      out.push({ kind: "app", key: "PieceInfo", dict });
    if (dict !== doc.catalog && dict.has(PDFName.of("Metadata"))) {
      const kind = is("Type", "Page")
        ? "page"
        : is("Subtype", "Image")
          ? "image"
          : "other";
      out.push({ kind, key: "Metadata", dict });
    }
  }
  return out;
}

const NESTED = {
  page: { group: "Editing notes", label: "Notes on pages" },
  image: { group: "Editing notes", label: "Notes on pictures" },
  other: { group: "Editing notes", label: "Notes on other parts" },
  app: {
    group: "Drawing program",
    label: "Private app data",
    note: "Working data an app kept for itself. The pages look the same without it, but the app may not be able to edit them as before.",
  },
};

function streamText(stream) {
  try {
    return looseDecode(lib.decodePDFRawStream(stream).decode());
  } catch {
    return "";
  }
}

function nestedEntries(doc, removable) {
  const { PDFName, PDFDict, PDFRawStream } = lib;
  const byKind = new Map();
  for (const n of nestedNotes(doc)) {
    if (!byKind.has(n.kind)) byKind.set(n.kind, []);
    byKind.get(n.kind).push(n);
  }
  return [...byKind].map(([kind, notes]) => {
    const lines = new Set();
    for (const { key, dict } of notes) {
      const v = dict.lookup(PDFName.of(key));
      if (v instanceof PDFRawStream)
        xmpLines(streamText(v)).forEach((l) => lines.add(l));
      else if (kind === "app" && v instanceof PDFDict)
        v.keys().forEach((k) => lines.add(k.decodeText()));
    }
    return entry({
      ...NESTED[kind],
      value: [...lines].join("\n") || `Found in ${notes.length} places`,
      multiline: true,
      removable,
      ref: { nested: kind },
    });
  });
}

export async function readPdf(u8) {
  const doc = await load(u8);
  const { PDFName, PDFRawStream, PDFArray, decodePDFRawStream } = lib;
  const encrypted = doc.isEncrypted;
  const entries = [];
  const info = doc.getInfoDict();

  for (const [name, obj] of info.entries()) {
    const key = name.decodeText();
    const [group, label] = STANDARD[key] ?? ["Words", key];
    const { value, input = "text", readOnly } = readValue(doc, key, obj);
    entries.push(
      entry({
        group,
        label,
        key,
        value,
        input,
        editable: !encrypted && !readOnly,
        removable: !encrypted,
        multiline: value.length > 60,
        ref: { info: key },
      })
    );
  }

  const meta = doc.catalog.lookup(PDFName.of("Metadata"));
  if (meta instanceof PDFRawStream) {
    let value = formatBytes(meta.contents.length);
    try {
      const lines = xmpLines(looseDecode(decodePDFRawStream(meta).decode()));
      if (lines.length) value = lines.join("\n");
    } catch {
      // Compressed with a filter pdf-lib can't undo: show the size only.
    }
    entries.push(
      entry({
        group: "Editing notes",
        label: "XMP",
        value,
        multiline: true,
        removable: !encrypted,
        ref: { xmp: true },
      })
    );
  }

  entries.push(...nestedEntries(doc, !encrypted));

  const id = doc.context.trailerInfo.ID;
  if (id instanceof PDFArray) {
    const value = id
      .asArray()
      .map((x) => (x.asString ? x.asString() : String(x)))
      .join("\n");
    entries.push(
      entry({
        group: "Fingerprints",
        label: "Document ID",
        value,
        multiline: true,
        removable: !encrypted,
        ref: { id: true },
      })
    );
  }

  const saves = countOccurrences(u8, "%%EOF");
  if (saves > 1) {
    entries.push(
      entry({
        group: "History",
        label: "Earlier versions",
        value: `This file holds ${saves} saves of itself, one on top of another.`,
        removable: false,
        note: "Downloading drops the earlier saves and keeps only the latest.",
        ref: {},
      })
    );
  }

  return {
    entries,
    facts: [
      ...pageCount(doc),
      ...(encrypted ? [["Locked", "Encrypted, read only"]] : []),
    ],
    readOnly: encrypted,
    readOnlyNote: encrypted
      ? "This PDF is encrypted, so it can be read here but not rewritten."
      : null,
  };
}

export async function writePdf(u8, entries) {
  const doc = await load(u8);
  const { PDFName, PDFString, PDFHexString } = lib;
  if (doc.isEncrypted)
    throw new Error("This PDF is encrypted, so it can't be rewritten.");
  const info = doc.getInfoDict();
  for (const e of entries) {
    if (e.ref?.info || e.ref?.newInfo) {
      const name = PDFName.of(e.key);
      if (e.removed) info.delete(name);
      else if (e.added || e.value !== e.original) {
        if (DATES.has(e.key) && !Number.isNaN(new Date(e.value).getTime())) {
          info.set(name, PDFString.fromDate(new Date(e.value)));
        } else {
          info.set(name, PDFHexString.fromText(e.value));
        }
      }
    } else if (e.ref?.xmp && e.removed) {
      doc.catalog.delete(PDFName.of("Metadata"));
    } else if (e.ref?.id && e.removed) {
      doc.context.trailerInfo.ID = undefined;
    }
  }
  const nested = new Set(
    entries.filter((e) => e.ref?.nested && e.removed).map((e) => e.ref.nested)
  );
  for (const { kind, key, dict } of nestedNotes(doc))
    if (nested.has(kind)) dict.delete(PDFName.of(key));
  if (!info.entries().length) doc.context.trailerInfo.Info = undefined;
  sweep(doc);
  return doc.save({ addDefaultPage: false, updateFieldAppearances: false });
}

// PDF strings can be written as hex or with escapes; read both plainly.
function plainStrings(s) {
  const hex = s.replace(/<([0-9A-Fa-f\s]{8,})>/g, (_, h) =>
    h
      .replace(/\s/g, "")
      .replace(/../g, (b) => String.fromCharCode(parseInt(b, 16)))
  );
  return hex
    .replace(/\\([0-7]{1,3})/g, (_, o) =>
      String.fromCharCode(parseInt(o, 8) & 0xff)
    )
    .replace(/\\([()\\])/g, "$1");
}

// Every place text can sit, for checking a file after it is written: the
// raw bytes and each compressed stream opened up. Scans the bytes instead of
// asking pdf-lib, which wouldn't show data that nothing links to.
export async function textsPdf(u8) {
  const raw = latin1Decode(u8);
  const out = [raw, plainStrings(raw)];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    if (raw.slice(m.index - 3, m.index) === "end") continue;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    re.lastIndex = end + 9;
    const head = raw.slice(Math.max(0, m.index - 400), m.index);
    const dict = head.slice(head.lastIndexOf(" obj") + 1);
    if (/\/Subtype\s*\/Image/.test(dict)) continue; // Pixels, not text.
    const text = latin1Decode(await inflateLoose(u8.subarray(start, end)));
    if (text) out.push(text, plainStrings(text));
  }
  return out;
}

export const pdf = {
  id: "pdf",
  label: "PDF document",
  test: isPdf,
  read: readPdf,
  write: writePdf,
  texts: textsPdf,
  freeKey: true,
  create(label) {
    const key =
      Object.keys(STANDARD).find((k) => STANDARD[k][1] === label) ?? label;
    const [group] = STANDARD[key] ?? ["Words"];
    return entry({
      group,
      label,
      key,
      editable: true,
      added: true,
      input: DATES.has(key) ? "datetime" : "text",
      ref: { newInfo: true },
    });
  },
};
