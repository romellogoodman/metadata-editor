// Byte helpers shared by every format. Pure, no DOM beyond Blob/streams.

export function latin1Decode(u8) {
  let s = "";
  for (let i = 0; i < u8.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  }
  return s;
}

export function latin1Encode(s) {
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xff;
  return u;
}

export const utf8Encode = (s) => new TextEncoder().encode(s);
export const utf8Decode = (u8) => new TextDecoder().decode(u8);

// Decode bytes as UTF-8 when they are valid UTF-8, otherwise as latin1.
export function looseDecode(u8) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    return latin1Decode(u8);
  }
}

export function isLatin1(s) {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 0xff) return false;
  return true;
}

export function concat(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function startsWith(u8, prefix, at = 0) {
  if (typeof prefix === "string") prefix = latin1Encode(prefix);
  if (u8.length < at + prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (u8[at + i] !== prefix[i]) return false;
  }
  return true;
}

export function countOccurrences(u8, needle) {
  const n = latin1Encode(needle);
  let count = 0;
  outer: for (let i = 0; i <= u8.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (u8[i + j] !== n[j]) continue outer;
    count++;
  }
  return count;
}

export async function inflate(u8) {
  const stream = new Blob([u8])
    .stream()
    .pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Like inflate, but keeps whatever came out before an error. PDF streams
// often have a stray line break after the compressed data.
export async function inflateLoose(u8) {
  const reader = new Response(u8).body
    .pipeThrough(new DecompressionStream("deflate"))
    .getReader();
  const parts = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
  } catch {
    // Not compressed, or bytes after the end: keep what there is.
  }
  return concat(parts);
}

let CRC_TABLE;
export function crc32(u8) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++)
    c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export function sniffImageType(u8) {
  if (startsWith(u8, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(u8, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (startsWith(u8, "RIFF") && startsWith(u8, "WEBP", 8)) return "image/webp";
  return null;
}
