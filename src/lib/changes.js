// Counting and naming what was changed.

export function countChanges(entries) {
  return {
    removed: entries.filter((e) => e.removed && !e.added).length,
    added: entries.filter((e) => e.added && !e.removed).length,
    edited: entries.filter(
      (e) => !e.added && !e.removed && e.value !== e.original
    ).length,
  };
}

// "3 removed, 1 added, 2 edited"
export function describeChanges({ removed, added, edited }) {
  return [
    removed && `${removed} removed`,
    added && `${added} added`,
    edited && `${edited} edited`,
  ]
    .filter(Boolean)
    .join(", ");
}

// "beach.jpg" -> "beach-clean.jpg", so the copy never passes for the original.
export function copyName(name, { removed, added, edited }) {
  const suffix = removed ? "clean" : added || edited ? "edited" : "copy";
  const dot = name.lastIndexOf(".");
  return dot > 0
    ? `${name.slice(0, dot)}-${suffix}${name.slice(dot)}`
    : `${name}-${suffix}`;
}
