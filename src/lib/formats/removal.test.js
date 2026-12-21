// What was removed must be gone from the bytes, not only from the list.

import { describe, expect, it } from "vitest";
import piexif from "piexifjs";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  concat,
  inflateLoose,
  latin1Decode,
  latin1Encode,
  utf8Encode,
} from "../bytes.js";
import { placeEntry } from "../entries.js";
import { applyPreset, presetApplies } from "../presets.js";
import { describeCheck, verify } from "../verify.js";
import { copyName } from "../changes.js";
import { clean, inspect } from "../batch.js";
import { zip } from "../zip.js";
import { fitSize, frameSize, layout } from "../surfaceImage.js";
import { detect } from "./index.js";
import { pdf, textsPdf } from "./pdf.js";
import { buildChunk, png, textChunk } from "./png.js";
import { svg } from "./svg.js";
import { parseWebp, webp, webpChunk } from "./webp.js";
import { heic } from "./heic.js";

const xmp = (inner) =>
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/">${inner}</rdf:Description></rdf:RDF></x:xmpmeta>`;

const read = async (format, u8) => (await format.read(u8)).entries;
const all = (entries, format) => applyPreset("everything", entries, format);

// Finds text in raw bytes and in every deflated stream, without going
// through the code under test.
async function deepText(u8) {
  const raw = latin1Decode(u8);
  let out = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const from = m.index + m[0].length;
    const end = raw.indexOf("endstream", from);
    if (end > from)
      out += latin1Decode(await inflateLoose(u8.subarray(from, end)));
  }
  return out;
}
const hexOf = (s) =>
  Array.from(s, (c) =>
    c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()
  ).join("");

async function secretPdf(options) {
  const doc = await PDFDocument.create();
  const { context, catalog } = doc;
  const stream = (text) =>
    context.register(context.flateStream(text, { Type: "Metadata" }));
  const page = doc.addPage([200, 200]);
  doc.setAuthor("SECRETAUTHOR");
  // An info value held in an object of its own.
  doc
    .getInfoDict()
    .set(PDFName.of("Client"), context.register(PDFString.of("SECRETCLIENT")));
  catalog.set(
    PDFName.of("Metadata"),
    stream(xmp("<dc:creator>SECRETXMP</dc:creator>"))
  );
  page.node.set(
    PDFName.of("Metadata"),
    stream(xmp("<dc:creator>SECRETPAGE</dc:creator>"))
  );
  page.node.set(
    PDFName.of("PieceInfo"),
    context.obj({ Illustrator: { Private: stream("SECRETPIECE") } })
  );
  // Left over from an earlier edit; nothing links to it.
  stream("SECRETORPHAN");
  return doc.save(options);
}

describe("pdf removal", () => {
  for (const useObjectStreams of [true, false]) {
    it(`leaves nothing in the bytes (object streams: ${useObjectStreams})`, async () => {
      const u8 = await secretPdf({ useObjectStreams });
      const before = await deepText(u8);
      for (const s of ["XMP", "PAGE", "PIECE", "ORPHAN", "CLIENT"])
        expect(before).toContain(`SECRET${s}`);

      const entries = await read(pdf, u8);
      expect(entries.map((e) => e.label)).toEqual(
        expect.arrayContaining(["XMP", "Notes on pages", "Private app data"])
      );
      const next = all(entries, pdf);
      const out = await pdf.write(u8, next);
      const after = await deepText(out);
      expect(after).not.toContain("SECRET");
      expect(after.toUpperCase()).not.toContain(hexOf("SECRET"));
      expect((await textsPdf(out)).join("")).not.toContain("SECRET");
      expect(await read(pdf, out)).toEqual([]);
      expect((await PDFDocument.load(out)).getPageCount()).toBe(1);

      const check = await verify(pdf, u8, out, next);
      expect(check).toMatchObject({ fields: [], traces: [] });
      expect(check.searched).toBeGreaterThan(3);
    });
  }

  it("removes one thing and keeps the rest", async () => {
    const u8 = await secretPdf();
    const next = (await read(pdf, u8)).map((e) =>
      e.label === "XMP" ? { ...e, removed: true } : e
    );
    const out = await pdf.write(u8, next);
    const after = await deepText(out);
    expect(after).not.toContain("SECRETXMP");
    expect(after).toContain("SECRETPAGE");
    expect(after).toContain("SECRETPIECE");
  });

  it("forgets the old value of an edited field", async () => {
    const u8 = await secretPdf();
    const next = (await read(pdf, u8)).map((e) =>
      e.key === "Client" ? { ...e, value: "Someone else" } : e
    );
    expect(await deepText(await pdf.write(u8, next))).not.toContain(
      "SECRETCLIENT"
    );
  });
});

describe("verify", () => {
  it("notices when a value is still in the file", async () => {
    const u8 = await secretPdf();
    const next = all(await read(pdf, u8), pdf);
    const asField = await verify(pdf, u8, u8, next);
    expect(asField.fields).toContain("Author");
    expect(describeCheck(asField)).toMatch(/still holds/);

    // Unlinked but present, as pdf-lib leaves it without the sweep.
    const doc = await PDFDocument.load(u8, { updateMetadata: false });
    doc.catalog.delete(PDFName.of("Metadata"));
    const only = next.map((e) =>
      e.label === "XMP" ? e : { ...e, removed: false }
    );
    const check = await verify(pdf, u8, await doc.save(), only);
    expect(check.fields).toEqual([]);
    expect(check.traces).toEqual(["XMP"]);
  });

  it("says so when the words are in the drawing itself", async () => {
    const u8 = utf8Encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><title>Harbour at dusk</title><text>Harbour at dusk</text></svg>'
    );
    const next = all(await read(svg, u8), svg);
    const check = await verify(svg, u8, await svg.write(u8, next), next);
    expect(check).toMatchObject({ fields: [], traces: ["Title"] });
  });

  it("doesn't raise an alarm over short values or ones kept elsewhere", async () => {
    const u8 = utf8Encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><title>rect</title><desc>by Jamie Ortega</desc><!--Jamie Ortega--><rect/></svg>'
    );
    const next = (await read(svg, u8)).map((e) =>
      e.label === "Description" ? e : { ...e, removed: true }
    );
    const check = await verify(svg, u8, await svg.write(u8, next), next);
    expect(check).toMatchObject({ fields: [], traces: [], short: true });
  });
});

const EXIF = piexif.dump({
  "0th": { 271: "SecretCam", 274: 6, 315: "Jamie Ortega" },
  Exif: {},
  GPS: {
    1: "N",
    2: [
      [40, 1],
      [42, 1],
      [0, 1],
    ],
    3: "W",
    4: [
      [74, 1],
      [0, 1],
      [0, 1],
    ],
  },
});
const TIFF = latin1Encode(EXIF.slice(6));

// 1×1 lossless WebP.
const WEBP = Uint8Array.from(
  atob("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="),
  (c) => c.charCodeAt(0)
);

function riff(chunks, tail = new Uint8Array()) {
  const body = concat([latin1Encode("WEBP"), ...chunks]);
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, body.length, true);
  return concat([latin1Encode("RIFF"), size, body, tail]);
}

function richWebp() {
  const vp8l = parseWebp(WEBP).chunks[0].raw;
  return riff(
    [
      webpChunk("VP8X", new Uint8Array([0x2c, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
      webpChunk("ICCP", new Uint8Array(200)),
      vp8l,
      webpChunk("EXIF", TIFF),
      webpChunk(
        "XMP ",
        utf8Encode(xmp("<photoshop:City>Secretville</photoshop:City>"))
      ),
    ],
    latin1Encode("tail")
  );
}
const flags = (u8) => {
  const x = parseWebp(u8).chunks.find((c) => c.type === "VP8X");
  return x ? x.data[0] : null;
};
const pixels = (u8) =>
  Array.from(parseWebp(u8).chunks.find((c) => c.type === "VP8L").raw);

describe("webp", () => {
  it("reads what it carries", async () => {
    const u8 = richWebp();
    expect(detect(u8, {}).id).toBe("webp");
    const { entries, dims } = await webp.read(u8);
    expect(dims).toEqual({ width: 1, height: 1 });
    expect(entries.map((e) => e.label)).toEqual(
      expect.arrayContaining([
        "Make",
        "Orientation",
        "Color profile",
        "XMP",
        "Trailing bytes",
      ])
    );
    expect(await webp.write(u8, entries)).toBe(u8);
  });

  it("clears everything but the way up, with the flags to match", async () => {
    const u8 = richWebp();
    const next = all(await read(webp, u8), webp);
    const out = await webp.write(u8, next);
    expect((await read(webp, out)).map((e) => e.label)).toEqual([
      "Orientation",
    ]);
    expect(flags(out)).toBe(0x08);
    expect(pixels(out)).toEqual(pixels(u8));
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
    expect(latin1Decode(out)).not.toMatch(/Secret|tail/);

    const bare = await webp.write(
      u8,
      next.map((e) => ({ ...e, removed: true }))
    );
    expect(await read(webp, bare)).toEqual([]);
    expect(flags(bare)).toBe(0);
  });

  it("adds to a file that had nothing, and takes it away again", async () => {
    const out = await webp.write(WEBP, [
      { ...webp.create("Copyright"), value: "Jamie" },
      { ...webp.create("Message"), value: "hello" },
    ]);
    expect(flags(out) & 0x0c).toBe(0x0c);
    const again = await webp.read(out);
    expect(again.dims).toEqual({ width: 1, height: 1 });
    const value = (l) => again.entries.find((e) => e.label === l)?.value;
    expect(value("Copyright")).toBe("Jamie");
    expect(value("Message")).toBe("hello");
    const back = await webp.write(
      out,
      again.entries.map((e) => ({ ...e, removed: true }))
    );
    expect(await read(webp, back)).toEqual([]);
  });
});

const box = (type, ...parts) => {
  const body = concat(parts.map((p) => new Uint8Array(p)));
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, body.length + 8);
  head.set(latin1Encode(type), 4);
  return concat([head, body]);
};
const be = (n, size) =>
  Array.from({ length: size }, (_, i) => (n >>> (8 * (size - 1 - i))) & 0xff);
const str = (s) => Array.from(latin1Encode(s));

// The boxes of a HEIC that hold its metadata, with no picture.
function tinyHeic(brand = "heic") {
  const exif = concat([new Uint8Array(4), TIFF]);
  const packet = utf8Encode(xmp("<dc:creator>Jamie Ortega</dc:creator>"));
  const build = (at) =>
    concat([
      box("ftyp", str(brand), be(0, 4), str("mif1")),
      box(
        "meta",
        be(0, 4),
        box(
          "iinf",
          be(0, 4),
          be(2, 2),
          box("infe", [2, 0, 0, 0], be(1, 2), be(0, 2), str("Exif\0")),
          box(
            "infe",
            [2, 0, 0, 0],
            be(2, 2),
            be(0, 2),
            str("mime\0application/rdf+xml\0")
          )
        ),
        box(
          "iloc",
          [1, 0, 0, 0],
          [0x44, 0x00],
          be(2, 2),
          [...be(1, 2), ...be(0, 2), ...be(0, 2), ...be(1, 2)],
          [...be(at, 4), ...be(exif.length, 4)],
          [...be(2, 2), ...be(1, 2), ...be(0, 2), ...be(1, 2)],
          [...be(0, 4), ...be(packet.length, 4)]
        ),
        box("idat", packet),
        box(
          "iprp",
          box(
            "ipco",
            box("ispe", be(0, 4), be(512, 4), be(512, 4)),
            box("ispe", be(0, 4), be(4032, 4), be(3024, 4)),
            box("irot", [1])
          )
        )
      ),
      box("mdat", exif),
    ]);
  return build(build(0).length - exif.length);
}

describe("heic", () => {
  it("reads EXIF, XMP and size, and is read only", async () => {
    const u8 = tinyHeic();
    expect(detect(u8, {}).id).toBe("heic");
    const r = await heic.read(u8);
    expect(r.readOnly).toBe(true);
    expect(r.readOnlyNote).toMatch(/HEIC/);
    expect(r.dims).toEqual({ width: 3024, height: 4032 });
    expect(r.entries.find((e) => e.label === "Make").value).toBe("SecretCam");
    expect(r.entries.find((e) => e.label === "XMP").value).toMatch(/Jamie/);
    expect(r.entries.some((e) => e.editable || e.removable)).toBe(false);
    await expect(heic.write()).rejects.toThrow();
  });

  it("names AVIF as itself", async () => {
    expect((await heic.read(tinyHeic("avif"))).label).toBe("AVIF image");
  });
});

const PNG = concat([
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  buildChunk("IHDR", new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0])),
  buildChunk("eXIf", TIFF),
  textChunk(
    "XML:com.adobe.xmp",
    xmp(
      "<dc:rights>© Jamie</dc:rights><photoshop:City>Secretville</photoshop:City>"
    )
  ),
  buildChunk("IEND", new Uint8Array()),
]);

describe("presets", () => {
  it("keep the way up, which can still go by hand", async () => {
    const next = all(await read(png, PNG), png);
    const out = await png.write(PNG, next);
    const again = await read(png, out);
    expect(again.map((e) => e.label)).toEqual(["Orientation"]);
    expect(presetApplies("everything", again, png)).toBe(false);
    expect(
      await read(png, await png.write(out, [{ ...again[0], removed: true }]))
    ).toEqual([]);
  });

  it("location clears places, and blocks that name one", async () => {
    const next = applyPreset("location", await read(png, PNG), png);
    const left = next.filter((e) => !e.removed).map((e) => e.label);
    expect(left).toEqual(["Make", "Orientation", "Artist"]);
    expect(latin1Decode(await png.write(PNG, next))).not.toContain(
      "Secretville"
    );
  });

  it("credit keeps names, even out of a block that goes", async () => {
    const next = applyPreset("credit", await read(png, PNG), png);
    const again = await read(png, await png.write(PNG, next));
    expect(Object.fromEntries(again.map((e) => [e.label, e.value]))).toEqual({
      Orientation: "6",
      Artist: "Jamie Ortega",
      Copyright: "© Jamie",
    });
  });
});

const fileOf = (name, bytes) => ({
  file: { name, type: "", arrayBuffer: async () => bytes.slice().buffer },
  path: name,
});

describe("batch", () => {
  it("clears what it can and says why it left the rest", async () => {
    const items = [
      await inspect(fileOf("trip/a.png", PNG)),
      await inspect(fileOf("trip/b.heic", tinyHeic())),
      await inspect(fileOf("trip/c.txt", utf8Encode("hi"))),
      await inspect(fileOf("trip/d.svg", utf8Encode("<svg"))),
      await inspect({ file: null, path: "trip/e.jpg" }),
    ];
    expect(items.map((i) => !!i.skip)).toEqual([false, true, true, true, true]);
    const done = await clean(items[0], "everything");
    expect(done.name).toBe("trip/a-clean.png");
    expect(done.check.fields).toEqual([]);
    expect(done.check.traces).toEqual([]);
  });

  it("numbers names that repeat in the zip", () => {
    const text = latin1Decode(
      zip([
        { name: "a.jpg", bytes: utf8Encode("one") },
        { name: "a.jpg", bytes: utf8Encode("two") },
      ])
    );
    expect(text).toContain("a 2.jpg");
  });
});

describe("names", () => {
  it("say what was done", () => {
    expect(copyName("a.b.jpg", { removed: 1 })).toBe("a.b-clean.jpg");
    expect(copyName("a.jpg", { added: 1 })).toBe("a-edited.jpg");
    expect(copyName("scan", {})).toBe("scan-copy");
  });
});

describe("text over the picture", () => {
  const measure = (text, size) => text.length * size * 0.5;
  it("wraps inside the frame, breaking words that are too long", () => {
    const { pieces, height } = layout(
      [{ text: "one two\nthree " }, { text: "x".repeat(50) }],
      10,
      100,
      (t) => measure(t, 10)
    );
    expect(Math.max(...pieces.map((p) => p.x + p.w))).toBeLessThanOrEqual(100);
    expect(pieces.map((p) => p.text).join("")).toBe(
      "onetwothree" + "x".repeat(50)
    );
    expect(height).toBeGreaterThan(48);
  });

  it("picks the largest size that fits", () => {
    expect(fitSize(100, 5, 50, (s) => s * 4)).toBeCloseTo(25, 0);
    expect(frameSize(300, 100)).toEqual({ width: 1200, height: 400 });
  });
});

// The placement of Message and Sender doesn't depend on the format.
it("webp messages read back into their own section", async () => {
  const out = await webp.write(WEBP, [
    { ...webp.create("Message"), value: "hi" },
  ]);
  expect((await read(webp, out)).map(placeEntry)[0].group).toBe("Message");
});
