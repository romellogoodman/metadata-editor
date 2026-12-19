// pdf-lib is large, so it loads the first time a PDF is opened.
let lib;
const pdfLib = async () => (lib ??= await import("pdf-lib"));
import { entry } from "../entries.js";
import {
  countOccurrences,
  formatBytes,
  looseDecode,
  startsWith,
} from "../bytes.js";
import { xmpLines } from "../xmp.js";

const STANDARD = {
  Title: ["Description", "Title"],
  Author: ["Description", "Author"],
  Subject: ["Description", "Subject"],
  Keywords: ["Description", "Keywords"],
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

export async function readPdf(u8) {
  const doc = await load(u8);
  const { PDFName, PDFRawStream, PDFArray, decodePDFRawStream } = lib;
  const encrypted = doc.isEncrypted;
  const entries = [];
  const info = doc.getInfoDict();

  for (const [name, obj] of info.entries()) {
    const key = name.decodeText();
    const [group, label] = STANDARD[key] ?? ["Other", key];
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
        group: "XMP",
        label: "XMP",
        value,
        multiline: true,
        removable: !encrypted,
        ref: { xmp: true },
      })
    );
  }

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
        label: "Saves",
        value: `Saved ${saves} times. Earlier versions are still inside.`,
        removable: false,
        note: "Download writes it out as a single version.",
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
  return doc.save();
}

export const pdf = {
  id: "pdf",
  label: "PDF document",
  test: isPdf,
  read: readPdf,
  write: writePdf,
  freeKey: true,
  addOptions(entries) {
    const have = new Set(entries.filter((e) => !e.removed).map((e) => e.key));
    return Object.keys(STANDARD)
      .filter((k) => !have.has(k))
      .map((k) => STANDARD[k][1]);
  },
  create(label) {
    const key =
      Object.keys(STANDARD).find((k) => STANDARD[k][1] === label) ?? label;
    const [group] = STANDARD[key] ?? ["Other"];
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
