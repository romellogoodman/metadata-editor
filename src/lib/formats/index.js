import { jpeg } from "./jpeg.js";
import { png } from "./png.js";
import { pdf } from "./pdf.js";
import { svg } from "./svg.js";

// Files this tool can't look inside: it still shows what the file system
// knows, but carries nothing to edit.
const unknown = {
  id: "unknown",
  label: "File",
  test: () => true,
  read: async () => ({ entries: [] }),
  write: async (u8) => u8,
  addOptions: () => [],
};

const FORMATS = [jpeg, png, pdf, svg, unknown];

export function detect(u8, file) {
  return FORMATS.find((f) => f.test(u8, file));
}
