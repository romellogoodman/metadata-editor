import { describe, expect, it } from "vitest";
import piexif from "piexifjs";
import { PDFDocument } from "pdf-lib";
import { concat, latin1Decode, latin1Encode } from "../bytes.js";
import { coordinates } from "../exif.js";
import { jpeg, parseJpeg } from "./jpeg.js";
import { png, buildChunk, textChunk } from "./png.js";
import { pdf } from "./pdf.js";
import { svg } from "./svg.js";
import { detect } from "./index.js";

// 4×4 JPEG written by macOS sips (it carries a little EXIF and IPTC of its own).
const SIPS_JPEG =
  "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAABKADAAQAAAABAAAABAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgABAAEAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMADw8PDw8PGg8PGiQaGhokMSQkJCQxPjExMTExPks+Pj4+Pj5LS0tLS0tLS1paWlpaWmlpaWlpdnZ2dnZ2dnZ2dv/bAEMBEhMTHhweNBwcNHtURVR7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e3t7e//dAAQAAf/aAAwDAQACEQMRAD8AqUUUV5p75//Z";
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const BARE = latin1Encode(piexif.remove(latin1Decode(fromB64(SIPS_JPEG))));

function jpegWithExif() {
  const exif = piexif.dump({
    "0th": { 271: "Canon", 272: "EOS 5D", 315: "Someone" },
    Exif: { 36867: "2024:05:01 10:00:00" },
    GPS: {
      1: "N",
      2: [
        [40, 1],
        [42, 1],
        [4608, 100],
      ],
      3: "W",
      4: [
        [74, 1],
        [0, 1],
        [2160, 100],
      ],
    },
  });
  const withExif = piexif.insert(exif, latin1Decode(BARE));
  // A comment, and a second image hidden after the end.
  const bytes = latin1Encode(withExif);
  const com = new Uint8Array([0xff, 0xfe, 0, 7, ...latin1Encode("hello")]);
  return concat([bytes.subarray(0, 2), com, bytes.subarray(2), BARE]);
}

describe("jpeg", () => {
  it("reads exif, location, comments and trailing images", async () => {
    const u8 = jpegWithExif();
    expect(detect(u8, {}).id).toBe("jpeg");
    const { entries } = await jpeg.read(u8);
    const labels = entries.map((e) => e.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        "Make",
        "Model",
        "Artist",
        "Comment",
        "Another image",
      ])
    );
    const loc = coordinates(entries);
    expect(loc.lat).toBeCloseTo(40.7128, 3);
    expect(loc.lon).toBeCloseTo(-74.006, 3);
  });

  it("removes location, edits text, keeps the picture", async () => {
    const u8 = jpegWithExif();
    const { entries } = await jpeg.read(u8);
    const edited = entries.map((e) => {
      if (e.group === "Location" || e.ref.trailing)
        return { ...e, removed: true };
      if (e.label === "Artist") return { ...e, value: "Nobody" };
      if (e.label === "Comment") return { ...e, value: "changed" };
      return e;
    });
    const out = await jpeg.write(u8, edited);
    const again = await jpeg.read(out);
    expect(again.entries.some((e) => e.group === "Location")).toBe(false);
    expect(again.entries.find((e) => e.label === "Artist").value).toBe(
      "Nobody"
    );
    expect(again.entries.find((e) => e.label === "Comment").value).toBe(
      "changed"
    );
    expect(again.entries.some((e) => e.ref.trailing)).toBe(false);
    // Image data survives byte for byte.
    const sos = (b) => parseJpeg(b).segs.find((s) => s.marker === 0xda).raw;
    expect(Array.from(sos(out))).toEqual(Array.from(sos(u8)));
  });

  it("strips everything down to a bare image", async () => {
    const u8 = jpegWithExif();
    const { entries } = await jpeg.read(u8);
    const out = await jpeg.write(
      u8,
      entries.map((e) => ({ ...e, removed: e.removable }))
    );
    expect((await jpeg.read(out)).entries).toEqual([]);
  });

  it("adds exif to a jpeg that has none", async () => {
    const u8 = BARE;
    const e = { ...jpeg.create("Copyright"), value: "© 2026" };
    const out = await jpeg.write(u8, [e]);
    const { entries } = await jpeg.read(out);
    expect(entries.find((x) => x.label === "Copyright").value).toBe("© 2026");
  });

  it("leaves an untouched file byte for byte", async () => {
    const u8 = jpegWithExif();
    const { entries } = await jpeg.read(u8);
    expect(Array.from(await jpeg.write(u8, entries))).toEqual(Array.from(u8));
  });
});

function tinyPng(extra = []) {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = buildChunk(
    "IHDR",
    new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])
  );
  const idat = buildChunk(
    "IDAT",
    new Uint8Array([0x78, 0x9c, 0x63, 0x60, 0, 0, 0, 2, 0, 1])
  );
  return concat([
    sig,
    ihdr,
    ...extra,
    idat,
    buildChunk("IEND", new Uint8Array()),
  ]);
}

describe("png", () => {
  it("reads, edits, removes and adds text", async () => {
    const u8 = tinyPng([
      textChunk("Author", "Ana"),
      textChunk("Software", "Paint"),
      textChunk("Title", "Señal 信号"),
    ]);
    const { entries, dims } = await png.read(u8);
    expect(dims).toEqual({ width: 1, height: 1 });
    expect(entries.find((e) => e.label === "Title").value).toBe("Señal 信号");
    const next = entries.map((e) =>
      e.label === "Author"
        ? { ...e, value: "Bea" }
        : e.label === "Software"
          ? { ...e, removed: true }
          : e
    );
    next.push({ ...png.create("Copyright"), value: "mine" });
    const out = await png.write(u8, next);
    const again = (await png.read(out)).entries;
    expect(again.map((e) => [e.label, e.value])).toEqual([
      ["Author", "Bea"],
      ["Title", "Señal 信号"],
      ["Copyright", "mine"],
    ]);
  });

  it("finds bytes after IEND", async () => {
    const u8 = concat([tinyPng(), latin1Encode("secret note")]);
    const { entries } = await png.read(u8);
    expect(entries[0].value).toContain("secret note");
    const out = await png.write(u8, [{ ...entries[0], removed: true }]);
    expect(out.length).toBe(u8.length - 11);
  });
});

describe("pdf", () => {
  it("edits the document info and drops the ID", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setTitle("Draft");
    doc.setAuthor("Someone");
    doc.setCreator("Writer 9");
    const u8 = await doc.save();
    expect(detect(u8, {}).id).toBe("pdf");
    const { entries, facts } = await pdf.read(u8);
    expect(facts[0]).toEqual(["Pages", "1"]);
    const next = entries.map((e) =>
      e.key === "Title"
        ? { ...e, value: "Final" }
        : e.key === "Author" || e.ref.id
          ? { ...e, removed: true }
          : e
    );
    next.push({ ...pdf.create("Keywords"), value: "a, b" });
    const out = await pdf.write(u8, next);
    const again = (await pdf.read(out)).entries;
    expect(again.find((e) => e.key === "Title").value).toBe("Final");
    expect(again.find((e) => e.key === "Keywords").value).toBe("a, b");
    expect(again.some((e) => e.key === "Author")).toBe(false);
    expect(again.find((e) => e.label === "Made with").value).toBe("Writer 9");
  });
});

describe("svg", () => {
  const source = `<?xml version="1.0"?>
<!-- Generator: Adobe Illustrator 28.0 -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:version="1.3" width="10" height="10">
  <title>Old</title>
  <metadata><dc>someone</dc></metadata>
  <rect width="10" height="10" inkscape:label="box"/>
</svg>`;

  it("reads and strips what editors leave", async () => {
    const u8 = latin1Encode(source);
    expect(detect(u8, { name: "a.svg" }).id).toBe("svg");
    const { entries } = await svg.read(u8);
    expect(entries.map((e) => e.label)).toEqual([
      "Title",
      "Metadata block",
      "Comment",
      "Inkscape",
    ]);
    const out = await svg.write(
      u8,
      entries.map((e) =>
        e.label === "Title" ? { ...e, value: "New" } : { ...e, removed: true }
      )
    );
    const text = latin1Decode(out);
    expect(text).toContain("<title>New</title>");
    expect(text).not.toContain("inkscape:label");
    expect(text).not.toContain("Illustrator");
    expect(text).not.toContain("<metadata");
  });
});

describe("custom fields", () => {
  it("adds, reads back, edits and removes a custom JPEG field", async () => {
    const u8 = jpegWithExif();
    const first = await jpeg.write(u8, [
      ...(await jpeg.read(u8)).entries,
      { ...jpeg.create("Project code"), value: "Harbor 7" },
      { ...jpeg.create("Title"), value: "Dusk" },
    ]);
    let { entries } = await jpeg.read(first);
    const field = entries.find((e) => e.label === "Project code");
    expect(field.value).toBe("Harbor 7");
    expect(field.editable).toBe(true);
    expect(entries.find((e) => e.label === "Title").value).toBe("Dusk");
    expect(entries.some((e) => e.label === "XMP")).toBe(false);

    const second = await jpeg.write(
      first,
      entries.map((e) => (e === field ? { ...e, value: "Harbor 8" } : e))
    );
    entries = (await jpeg.read(second)).entries;
    expect(entries.find((e) => e.label === "Project code").value).toBe(
      "Harbor 8"
    );

    const third = await jpeg.write(
      second,
      entries.map((e) => (e.ref.xmpCustom ? { ...e, removed: true } : e))
    );
    expect(
      parseJpeg(third).segs.some(
        (s) =>
          s.marker === 0xe1 &&
          latin1Decode(s.data).startsWith("http://ns.adobe.com/xap")
      )
    ).toBe(false);
  });

  it("keeps an existing XMP packet when adding a custom field", async () => {
    const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="Lightroom"/></rdf:RDF></x:xmpmeta>`;
    const body = concat([
      latin1Encode("http://ns.adobe.com/xap/1.0/\0"),
      latin1Encode(xmp),
    ]);
    const seg = concat([
      new Uint8Array([
        0xff,
        0xe1,
        (body.length + 2) >> 8,
        (body.length + 2) & 0xff,
      ]),
      body,
    ]);
    const u8 = concat([BARE.subarray(0, 2), seg, BARE.subarray(2)]);
    const { entries } = await jpeg.read(u8);
    expect(entries.find((e) => e.label === "XMP").value).toContain("Lightroom");
    const out = await jpeg.write(u8, [
      ...entries,
      { ...jpeg.create("Client"), value: "Port Authority" },
    ]);
    const again = (await jpeg.read(out)).entries;
    expect(again.find((e) => e.label === "XMP").value).toContain("Lightroom");
    expect(again.find((e) => e.label === "Client").value).toBe(
      "Port Authority"
    );
  });

  it("adds a custom SVG field into its metadata", async () => {
    const u8 = latin1Encode(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`
    );
    const out = await svg.write(u8, [
      { ...svg.create("Licence"), value: "CC BY" },
    ]);
    const { entries } = await svg.read(out);
    expect(entries.map((e) => [e.label, e.value])).toEqual([
      ["Licence", "CC BY"],
    ]);
    const removed = await svg.write(
      out,
      entries.map((e) => ({ ...e, removed: true }))
    );
    expect(latin1Decode(removed)).not.toContain("metadata");
  });
});

describe("summary", () => {
  it("says what a file gives away", async () => {
    const { summarize } = await import("../summary.js");
    const photo = (await jpeg.read(jpegWithExif())).entries;
    const labels = summarize(photo, coordinates(photo)).map((l) => l.label);
    expect(labels).toEqual(
      expect.arrayContaining([
        "Where it was made",
        "Who made it",
        "What made it",
        "When it was made",
      ])
    );

    const art = (
      await png.read(tinyPng([textChunk("parameters", "a harbor, steps 30")]))
    ).entries;
    expect(summarize(art, null)[0].label).toBe(
      "That it was made with an AI image tool"
    );

    const drawing = (
      await svg.read(
        latin1Encode(
          `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:export-filename="C:\\Users\\jo\\secret\\logo.png"/>`
        )
      )
    ).entries;
    const line = summarize(drawing, null)[0];
    expect(line.detail).toContain("secret");

    // Removing a field takes its line away.
    expect(
      summarize(
        photo.map((e) => ({ ...e, removed: e.group === "Location" })),
        null
      ).some((l) => l.label === "Where it was made")
    ).toBe(false);
  });
});

describe("summary details", () => {
  it("finds people and rights in SVG text, and prefers the creation date", async () => {
    const { summarize } = await import("../summary.js");
    const drawing = (
      await svg.read(
        latin1Encode(
          `<svg xmlns="http://www.w3.org/2000/svg" xmlns:dc="http://purl.org/dc/elements/1.1/"><!-- Created with Inkscape by j.ortega on WORKSTATION-07 --><metadata><dc:creator>Jamie Ortega</dc:creator><dc:rights>Not for distribution</dc:rights></metadata></svg>`
        )
      )
    ).entries;
    const lines = summarize(drawing, null);
    expect(lines.find((l) => l.label === "Who made it").detail).toBe(
      "Jamie Ortega"
    );
    expect(
      lines.find((l) => l.label === "Notes about who may use it").detail
    ).toBe("Not for distribution");

    const doc = await PDFDocument.create();
    doc.addPage();
    doc.setCreationDate(new Date("2023-11-02T09:14:00"));
    doc.setModificationDate(new Date("2026-12-19T16:04:00"));
    const pdfLines = summarize(
      (await pdf.read(await doc.save())).entries,
      null
    );
    expect(
      pdfLines.find((l) => l.label === "When it was made").detail
    ).toContain("2023-11-02");
  });
});

describe("message in a bottle", () => {
  it("leaves a message and sender that read back into the Message section", async () => {
    const { placeEntry } = await import("../entries.js");
    for (const [format, u8] of [
      [jpeg, BARE],
      [png, tinyPng()],
    ]) {
      const out = await format.write(u8, [
        {
          ...format.create("Message"),
          value: "If you find this, the harbor\nwas quiet that night.",
        },
        { ...format.create("Sender"), value: "R." },
      ]);
      const entries = (await format.read(out)).entries.map(placeEntry);
      const message = entries.find((e) => e.label === "Message");
      expect(message.value).toBe(
        "If you find this, the harbor\nwas quiet that night."
      );
      expect(message.group).toBe("Message");
      expect(entries.find((e) => e.label === "Sender").group).toBe("Message");
    }
  });
});
