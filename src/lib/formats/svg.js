import { entry, isChanged } from "../entries.js";
import { utf8Decode, utf8Encode } from "../bytes.js";
import { CUSTOM_NS, CUSTOM_PREFIX, customLabel, customName } from "../xmp.js";

const SVG_NS = "http://www.w3.org/2000/svg";

// Namespaces that drawing programs leave behind.
const EDITORS = [
  ["Inkscape", /inkscape|sodipodi/i],
  ["Adobe Illustrator", /ns\.adobe\.com|adobe/i],
  ["Sketch", /bohemiancoding|sketch/i],
  ["Affinity", /serif\.com/i],
  ["Figma", /figma/i],
];

export const isSvg = (u8, file) =>
  file?.type === "image/svg+xml" ||
  /\.svg$/i.test(file?.name ?? "") ||
  /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(
    utf8Decode(u8.subarray(0, 4096))
  );

function parse(u8) {
  const doc = new DOMParser().parseFromString(utf8Decode(u8), "image/svg+xml");
  if (doc.getElementsByTagName("parsererror").length)
    throw new Error("This SVG could not be read.");
  return doc;
}

function comments(doc) {
  const out = [];
  const walk = doc.createTreeWalker(doc, 128 /* NodeFilter.SHOW_COMMENT */);
  while (walk.nextNode()) out.push(walk.currentNode);
  return out;
}

// Every element and attribute an editor namespace left, by editor name.
function editorTraces(doc) {
  const traces = new Map();
  const add = (name, item) => {
    if (!traces.has(name)) traces.set(name, []);
    traces.get(name).push(item);
  };
  const editorFor = (uri) => EDITORS.find(([, re]) => re.test(uri ?? ""))?.[0];
  for (const el of Array.from(doc.getElementsByTagName("*"))) {
    const elEditor = el.namespaceURI !== SVG_NS && editorFor(el.namespaceURI);
    if (elEditor) {
      add(elEditor, { el });
      continue;
    }
    for (const attr of Array.from(el.attributes)) {
      const editor =
        editorFor(attr.namespaceURI) ||
        (attr.prefix === "xmlns" ? editorFor(attr.value) : null);
      if (editor) add(editor, { el, attr: attr.name, value: attr.value });
    }
  }
  return traces;
}

const direct = (root, tag) =>
  Array.from(root.children).find((c) => c.localName === tag);

function customEntry(name, value = "", added = false) {
  return entry({
    group: "Words",
    label: customLabel(name),
    key: name,
    value,
    editable: true,
    added,
    multiline: value.length > 60,
    ref: { svgCustom: name },
  });
}

// What the traces say, so a file path or name left behind is visible.
function traceLines(items) {
  const lines = items
    .filter((t) => t.attr && !t.attr.startsWith("xmlns"))
    .map((t) => `${t.attr.replace(/^[^:]+:/, "")}: ${t.value}`);
  const elements = items.filter((t) => !t.attr).length;
  if (elements)
    lines.push(
      `${elements} settings ${elements === 1 ? "element" : "elements"}`
    );
  return (
    lines.slice(0, 12).join("\n") +
    (lines.length > 12 ? `\n…and ${lines.length - 12} more` : "")
  );
}

// Inkscape wraps names as creator > Agent > title. Name the line after the
// part that says what it is.
function lineName(el, block) {
  for (let p = el; p && p !== block; p = p.parentElement)
    if (/^(creator|rights|publisher|contributor)$/.test(p.localName))
      return p.localName;
  return el.localName;
}

export async function readSvg(u8) {
  const doc = parse(u8);
  const root = doc.documentElement;
  const entries = [];

  for (const tag of ["title", "desc"]) {
    const el = direct(root, tag);
    if (el) {
      const value = el.textContent.trim();
      entries.push(
        entry({
          group: "Words",
          label: tag === "title" ? "Title" : "Description",
          value,
          editable: true,
          multiline: value.length > 60,
          ref: { el: tag },
        })
      );
    }
  }
  for (const el of Array.from(doc.getElementsByTagNameNS(CUSTOM_NS, "*"))) {
    entries.push(customEntry(el.localName, el.textContent));
  }
  Array.from(doc.getElementsByTagNameNS(SVG_NS, "metadata")).forEach(
    (el, index) => {
      const own = Array.from(el.getElementsByTagName("*")).filter(
        (c) => c.namespaceURI !== CUSTOM_NS
      );
      // A block that holds only custom fields isn't shown on its own.
      if (!own.length && el.children.length) return;
      const lines = own
        .filter((c) => !c.children.length && c.textContent.trim())
        .map((c) => `${lineName(c, el)}: ${c.textContent.trim()}`);
      entries.push(
        entry({
          group: "Editing notes",
          label: "Metadata block",
          value: lines.join("\n") || "Empty",
          multiline: true,
          ref: { metadata: index },
        })
      );
    }
  );
  comments(doc).forEach((c, index) => {
    const value = c.data.trim();
    entries.push(
      entry({
        group: "Words",
        label: "Comment",
        value,
        editable: true,
        multiline: value.length > 60,
        ref: { comment: index },
      })
    );
  });
  for (const [name, items] of editorTraces(doc)) {
    entries.push(
      entry({
        group: "Drawing program",
        label: name,
        value: traceLines(items),
        multiline: true,
        ref: { editor: name },
      })
    );
  }
  return { entries };
}

export async function writeSvg(u8, entries) {
  if (!entries.some(isChanged)) return u8;
  const doc = parse(u8);
  const root = doc.documentElement;
  const metas = Array.from(doc.getElementsByTagNameNS(SVG_NS, "metadata"));
  const notes = comments(doc);
  const traces = editorTraces(doc);

  for (const e of entries) {
    const r = e.ref ?? {};
    if (r.el) {
      const el = direct(root, r.el);
      if (e.removed) el?.remove();
      else if (e.value !== e.original) el.textContent = e.value;
    } else if (r.newEl && !e.removed) {
      const el = doc.createElementNS(SVG_NS, r.newEl);
      el.textContent = e.value;
      root.insertBefore(
        el,
        r.newEl === "desc" && direct(root, "title")
          ? direct(root, "title").nextSibling
          : root.firstChild
      );
    } else if (r.newComment && !e.removed) {
      root.insertBefore(doc.createComment(` ${e.value} `), root.firstChild);
    } else if (r.metadata != null && e.removed) {
      metas[r.metadata]?.remove();
    } else if (r.comment != null) {
      const c = notes[r.comment];
      if (e.removed) c?.remove();
      else if (e.value !== e.original) c.data = ` ${e.value} `;
    } else if (r.editor && e.removed) {
      for (const { el, attr } of traces.get(r.editor) ?? []) {
        if (attr) el.removeAttribute(attr);
        else el.remove();
      }
    }
  }
  writeCustom(doc, entries);
  return utf8Encode(new XMLSerializer().serializeToString(doc));
}

// Custom fields go in a <metadata> element, one child each.
function writeCustom(doc, entries) {
  const custom = entries.filter((e) => e.ref?.svgCustom);
  if (!custom.some(isChanged)) return;
  const root = doc.documentElement;
  Array.from(doc.getElementsByTagNameNS(CUSTOM_NS, "*")).forEach((el) =>
    el.remove()
  );
  const fields = custom.filter((e) => !e.removed);
  let meta = doc.getElementsByTagNameNS(SVG_NS, "metadata")[0];
  if (!meta && fields.length) {
    meta = doc.createElementNS(SVG_NS, "metadata");
    const after = direct(root, "desc") || direct(root, "title");
    root.insertBefore(meta, after ? after.nextSibling : root.firstChild);
  }
  for (const e of fields) {
    const el = doc.createElementNS(CUSTOM_NS, `${CUSTOM_PREFIX}:${e.key}`);
    el.textContent = e.value;
    meta.appendChild(el);
  }
  if (meta && !meta.childNodes.length) meta.remove();
}

export const svg = {
  id: "svg",
  label: "SVG drawing",
  freeKey: true,
  test: isSvg,
  read: readSvg,
  write: writeSvg,
  create(key) {
    if (!["Title", "Description", "Comment"].includes(key)) {
      return customEntry(customName(key), "", true);
    }
    const ref =
      key === "Comment"
        ? { newComment: true }
        : { newEl: key === "Title" ? "title" : "desc" };
    return entry({
      group: "Words",
      label: key,
      editable: true,
      added: true,
      ref,
    });
  },
};
