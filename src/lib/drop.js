// Files out of a drop, looking inside folders. Returns [{ file, path }].

async function walk(item) {
  const path = item.fullPath.replace(/^\//, "");
  // What can't be opened is passed on without a file, to be listed as such.
  const failed = [{ file: null, path }];
  if (item.isFile) {
    return new Promise((ok) =>
      item.file(
        (file) => ok([{ file, path }]),
        () => ok(failed)
      )
    );
  }
  const reader = item.createReader();
  const out = [];
  // A folder hands over its contents a hundred at a time.
  for (;;) {
    const some = await new Promise((ok) =>
      reader.readEntries(ok, () => ok(null))
    );
    if (!some) return [...out, ...failed];
    if (!some.length) return out;
    for (const child of some) out.push(...(await walk(child)));
  }
}

export async function filesFromDrop(transfer) {
  // The list empties once this function first waits, so read it all now.
  const items = Array.from(transfer.items ?? [])
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean);
  if (!items.some((i) => i.isDirectory))
    return { folder: false, files: listFiles(transfer.files) };
  const files = [];
  for (const i of items) files.push(...(await walk(i)));
  return { folder: true, files };
}

export const listFiles = (files) =>
  Array.from(files, (file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
