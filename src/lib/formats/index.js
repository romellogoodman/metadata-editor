import { jpeg } from "./jpeg.js";
import { png } from "./png.js";
import { pdf } from "./pdf.js";
import { svg } from "./svg.js";
import { webp } from "./webp.js";
import { heic } from "./heic.js";

// Files this tool can't look inside: it still shows what the file system
// knows, but carries nothing to edit.
const unknown = {
  id: "unknown",
  label: "File",
  test: () => true,
  read: async () => ({ entries: [] }),
  write: async (u8) => u8,
};

const FORMATS = [jpeg, png, webp, heic, pdf, svg, unknown];

export function detect(u8, file) {
  return FORMATS.find((f) => f.test(u8, file));
}
