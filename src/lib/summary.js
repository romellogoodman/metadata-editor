// Plain lines about what a file gives away, built from the entries it
// still carries. Shown in the sidebar so people see the stakes before
// they read every field.

const present = (entries) => entries.filter((e) => !e.removed && !e.added);
const find = (entries, labels) =>
  entries.find((e) => labels.includes(e.label) && e.value.trim());

const PERSON = ["Artist", "Author", "Authors", "By-line", "Camera Owner Name"];
const OWNER = ["Copyright", "Copyright notice"];
const CREATED = ["Date Time Original", "Date taken", "Created", "Date created"];
// "creator: Jamie Ortega" in XMP or SVG metadata; "by j.ortega" in comments.
const PERSON_LINE = /^(creator|author|artist|by-line|owner name)\s*:\s*(.+)$/im;
const BY_LINE = /\bby ([\w.-]+(?: [\w.-]+)?)(?: on ([\w.-]+))?/i;

function personFromText(es) {
  for (const e of es) {
    const m = e.value.match(PERSON_LINE);
    if (m) return m[2].trim();
  }
  for (const e of es.filter((x) => x.label === "Comment")) {
    const m = e.value.match(BY_LINE);
    if (m) return m[2] ? `${m[1]}, on ${m[2]}` : m[1];
  }
  return null;
}

const DEVICE = [
  "Make",
  "Model",
  "Made with",
  "Converted by",
  "Software",
  "Lens Model",
];
const AI_KEYS =
  /^(parameters|prompt|workflow|negative prompt|sd-metadata|invokeai_metadata|dream)$/i;
const AI_SOFTWARE =
  /midjourney|dall.?e|stable diffusion|comfyui|automatic1111|firefly|imagen|leonardo|novelai|invoke/i;

export function summarize(entries, location) {
  const es = present(entries);
  const lines = [];

  const message = es.find(
    (e) => e.group === "Message" && /^message$/i.test(e.label)
  );
  if (message) {
    const sender = es.find(
      (e) => e.group === "Message" && /^sender$/i.test(e.label)
    );
    lines.push({
      label: sender ? `A message from ${sender.value}` : "A message",
      detail: message.value.slice(0, 120),
    });
  }

  const ai =
    es.find((e) => AI_KEYS.test(e.key ?? e.label)) ||
    es.find((e) => e.group === "Device" && AI_SOFTWARE.test(e.value));
  if (ai) {
    lines.push({
      label: "That it was made with an AI image tool",
      detail: `${ai.label}: ${ai.value.slice(0, 80)}`,
    });
  }
  if (es.some((e) => e.group === "Location")) {
    lines.push({
      label: "Where it was made",
      detail: location
        ? `${location.lat.toFixed(4)}, ${location.lon.toFixed(4)}`
        : null,
    });
  }
  const person = find(es, PERSON)?.value ?? personFromText(es);
  if (person) lines.push({ label: "Who made it", detail: person });
  const owner = find(es, OWNER);
  if (owner) lines.push({ label: "Who owns it", detail: owner.value });
  const rights = es.find((e) => /^rights\s*:/im.test(e.value));
  if (rights) {
    lines.push({
      label: "Notes about who may use it",
      detail: rights.value.match(/^rights\s*:\s*(.+)$/im)[1],
    });
  }
  const made = DEVICE.map((l) => find(es, [l]))
    .filter(Boolean)
    .slice(0, 2)
    .map((e) => e.value);
  if (made.length)
    lines.push({ label: "What made it", detail: made.join(", ") });
  const when =
    find(es, CREATED) || es.find((e) => e.group === "Time" && e.value.trim());
  if (when) lines.push({ label: "When it was made", detail: when.value });
  const editor = es.find((e) => e.group === "Drawing program");
  if (editor) {
    const path = editor.value.match(/[A-Za-z]:\\[^\n]+|\/(Users|home)\/[^\n]+/);
    lines.push({
      label: path
        ? "The program it was drawn in, and where"
        : "The program it was drawn in",
      detail: path ? path[0] : editor.label,
    });
  }
  if (es.some((e) => e.group === "History")) {
    lines.push({
      label: "Earlier versions of itself",
      detail: "Dropped when you download",
    });
  }
  if (es.some((e) => e.picture)) {
    lines.push({ label: "Other pictures hidden inside it", detail: null });
  }
  if (es.some((e) => e.group === "Content credentials")) {
    lines.push({ label: "A signed record of how it was made", detail: null });
  }
  return lines;
}
