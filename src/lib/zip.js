// A plain zip, stored without compression: photos and PDFs are compressed
// already.

import { concat, crc32, utf8Encode } from "./bytes.js";

const LIMIT = 0xffffffff;

function record(size, fields) {
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  for (const [at, bytes, value] of fields)
    if (bytes === 2) dv.setUint16(at, value, true);
    else dv.setUint32(at, value, true);
  return out;
}

// `files` is [{ name, bytes }]. Names that repeat get a number.
export function zip(files) {
  const taken = new Set();
  const parts = [];
  const index = [];
  let offset = 0;
  if (files.length > 0xffff) throw new Error("Too many files for one zip.");
  for (const { name, bytes } of files) {
    let unique = name;
    for (let n = 2; taken.has(unique.toLowerCase()); n++)
      unique = name.replace(/(\.[^./]*)?$/, (ext) => ` ${n}${ext}`);
    taken.add(unique.toLowerCase());
    const path = utf8Encode(unique);
    // Shared by both headers: UTF-8 names, stored, dated 1980-01-01 so the
    // zip doesn't say when it was made.
    const common = (at) => [
      [at, 2, 20],
      [at + 2, 2, 0x0800],
      [at + 8, 2, 0x21],
      [at + 10, 4, crc32(bytes)],
      [at + 14, 4, bytes.length],
      [at + 18, 4, bytes.length],
      [at + 22, 2, path.length],
    ];
    const head = record(30, [[0, 4, 0x04034b50], ...common(4)]);
    index.push(
      record(46, [
        [0, 4, 0x02014b50],
        [4, 2, 20],
        ...common(6),
        [42, 4, offset],
      ]),
      path
    );
    parts.push(head, path, bytes);
    offset += head.length + path.length + bytes.length;
    if (offset > LIMIT)
      throw new Error("That is over 4 GB, too much for one zip.");
  }
  const directory = concat(index);
  const end = record(22, [
    [0, 4, 0x06054b50],
    [8, 2, files.length],
    [10, 2, files.length],
    [12, 4, directory.length],
    [16, 4, offset],
  ]);
  return concat([...parts, directory, end]);
}
