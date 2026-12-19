// Readable lines out of an XMP packet and an IPTC block. Read-only: these
// blocks are offered whole for removal, not edited field by field.

import { humanize } from "./entries.js";
import { looseDecode } from "./bytes.js";

const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";

function leafText(el) {
  const items = el.getElementsByTagNameNS(RDF, "li");
  if (items.length) {
    return Array.from(items, (li) => li.textContent.trim())
      .filter(Boolean)
      .join(", ");
  }
  if (el.children.length === 0) return el.textContent.trim();
  return null;
}

export function xmpLines(xml) {
  const lines = [];
  let doc;
  try {
    doc = new DOMParser().parseFromString(
      xml.replace(/^[^<]*/, ""),
      "application/xml"
    );
  } catch {
    return [];
  }
  if (doc.getElementsByTagName("parsererror").length) return [];
  const descriptions = doc.getElementsByTagNameNS(RDF, "Description");
  for (const d of Array.from(descriptions)) {
    for (const attr of Array.from(d.attributes)) {
      if (
        attr.prefix === "xmlns" ||
        attr.name === "xmlns" ||
        attr.namespaceURI === RDF
      )
        continue;
      if (attr.value.trim())
        lines.push(`${humanize(attr.localName)}: ${attr.value.trim()}`);
    }
    for (const child of Array.from(d.children)) {
      const text = leafText(child);
      if (text) lines.push(`${humanize(child.localName)}: ${text}`);
      else if (child.children.length) {
        // Structured values like xmpMM:History: one line per item.
        for (const li of Array.from(child.getElementsByTagNameNS(RDF, "li"))) {
          const parts = [];
          for (const a of Array.from(li.attributes)) {
            if (a.prefix !== "xmlns" && a.namespaceURI !== RDF)
              parts.push(a.value);
          }
          for (const c of Array.from(li.getElementsByTagName("*"))) {
            if (!c.children.length && c.textContent.trim())
              parts.push(c.textContent.trim());
          }
          if (parts.length)
            lines.push(`${humanize(child.localName)}: ${parts.join(" · ")}`);
        }
      }
    }
  }
  return lines;
}

const IPTC_NAMES = {
  5: "Object name",
  25: "Keywords",
  40: "Special instructions",
  55: "Date created",
  60: "Time created",
  80: "By-line",
  85: "By-line title",
  90: "City",
  92: "Sublocation",
  95: "Province/State",
  101: "Country",
  105: "Headline",
  110: "Credit",
  115: "Source",
  116: "Copyright notice",
  120: "Caption",
  122: "Writer",
};

// `data` is a Photoshop "8BIM" resource block (APP13 minus its header).
export function iptcLines(data) {
  const lines = [];
  let p = 0;
  while (p + 12 <= data.length) {
    if (
      data[p] !== 0x38 ||
      data[p + 1] !== 0x42 ||
      data[p + 2] !== 0x49 ||
      data[p + 3] !== 0x4d
    )
      break;
    const id = (data[p + 4] << 8) | data[p + 5];
    let q = p + 6;
    const nameLen = data[q];
    q += 1 + nameLen + ((1 + nameLen) % 2);
    const size =
      ((data[q] << 24) |
        (data[q + 1] << 16) |
        (data[q + 2] << 8) |
        data[q + 3]) >>>
      0;
    q += 4;
    if (id === 0x0404) {
      const block = data.subarray(q, q + size);
      let r = 0;
      while (r + 5 <= block.length && block[r] === 0x1c) {
        const rec = block[r + 1];
        const ds = block[r + 2];
        const len = (block[r + 3] << 8) | block[r + 4];
        const value = looseDecode(block.subarray(r + 5, r + 5 + len)).trim();
        if (rec === 2 && IPTC_NAMES[ds] && value)
          lines.push(`${IPTC_NAMES[ds]}: ${value}`);
        r += 5 + len;
      }
    }
    p = q + size + (size % 2);
  }
  return lines;
}
