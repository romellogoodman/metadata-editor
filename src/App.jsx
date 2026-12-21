import { useEffect, useRef, useState } from "react";
import { detect } from "./lib/formats/index.js";
import {
  MESSAGE_FIELDS,
  groupEntries,
  isChanged,
  placeEntry,
} from "./lib/entries.js";
import { coordinates } from "./lib/exif.js";
import { summarize } from "./lib/summary.js";
import { formatBytes, sniffImageType } from "./lib/bytes.js";
import { copyName, countChanges, describeChanges } from "./lib/changes.js";
import { PRESETS, applyPreset, presetApplies } from "./lib/presets.js";
import { describeCheck, verify } from "./lib/verify.js";
import { drawSurface } from "./lib/surfaceImage.js";
import { clean, inspect } from "./lib/batch.js";
import { filesFromDrop, listFiles } from "./lib/drop.js";
import { zip } from "./lib/zip.js";
import Batch from "./components/Batch.jsx";
import Presets from "./components/Presets.jsx";
import EntryRow from "./components/EntryRow.jsx";
import AddField from "./components/AddField.jsx";
import Surface from "./components/Surface.jsx";
import "./App.scss";

const BROWSER_IMAGES = /^image\/(png|jpeg|gif|webp|avif|bmp|heic|heif)$/;

const KINDS = "JPEG, PNG, WebP, HEIC, PDF and SVG";
const files = (n) => `${n} ${n === 1 ? "file" : "files"}`;

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadImage(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}

const without = (e) => (e.added ? [] : [{ ...e, removed: true }]);

export default function App() {
  const [doc, setDoc] = useState(null);
  const [entries, setEntries] = useState([]);
  const [dims, setDims] = useState(null);
  const [surface, setSurface] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  // The result of checking a copy: { text, bad }.
  const [check, setCheck] = useState(null);
  // Files opened together, or null when looking at just one.
  const [batch, setBatch] = useState(null);
  const [preset, setPreset] = useState(PRESETS[0].id);
  const urls = useRef([]);
  // True when there are edits that haven't been downloaded.
  const unsaved = useRef(false);
  const input = useRef(null);
  const folderInput = useRef(null);
  const scroller = useRef(null);

  // The headline count is what the file came with and still carries:
  // it falls as things are removed and ignores fields the person adds.
  const present = entries.filter((e) => !e.removed && !e.added).length;
  const changes = entries.filter(isChanged).length;
  const tally = countChanges(entries);
  const kept = entries.filter((e) => !e.removed).length;
  const location = coordinates(entries);
  const readOnly = doc?.readOnly;

  const mayLeave = (what) =>
    !unsaved.current ||
    !entries.some(isChanged) ||
    window.confirm(
      `Open ${what}? Your changes to ${doc.file.name} haven't been downloaded and will be lost.`
    );

  const say = (text = "", result = null) => {
    setStatus(text);
    setCheck(result);
  };

  // One file opens on its own; several, or a folder, open as a list.
  function open(list, folder = false) {
    if (busy) return;
    if (folder && !list.length) setError("That folder is empty.");
    else if (folder || list.length > 1) openBatch(list);
    else openFile(list[0]?.file);
  }

  async function openBatch(list) {
    if (!mayLeave(files(list.length))) return;
    setBusy(true);
    setError("");
    unsaved.current = false;
    setDoc(null);
    setEntries([]);
    setSurface(false);
    setBatch([]);
    const items = [];
    for (const f of list) {
      say(`Reading ${items.length + 1} of ${list.length}`);
      items.push(await inspect(f));
    }
    setBatch(items);
    say();
    setBusy(false);
  }

  async function downloadBatch() {
    setBusy(true);
    setError("");
    const out = [];
    const next = [];
    let failed = 0;
    const doubts = [];
    const total = batch.filter((it) => !it.skip).length;
    for (const it of batch) {
      if (it.skip) {
        next.push(it);
        continue;
      }
      say(`Clearing ${out.length + failed + 1} of ${total}`);
      try {
        const done = await clean(it, preset);
        out.push({ name: done.name, bytes: done.bytes });
        const bad = !!(done.check?.fields.length || done.check?.traces.length);
        if (bad) doubts.push(it.path);
        next.push({
          ...it,
          warn: bad,
          result: done.check
            ? `${describeChanges(done.counts)}. ${describeCheck(done.check)}`
            : "Nothing to remove. Included as it was.",
        });
      } catch (err) {
        failed++;
        next.push({
          ...it,
          warn: true,
          result: `Left out. It couldn’t be rewritten. ${err.message}`,
        });
      }
    }
    setBatch(next);
    try {
      if (out.length) {
        save(
          new Blob([zip(out)], { type: "application/zip" }),
          "undertext.zip"
        );
      }
      const left = batch.length - out.length;
      say(
        out.length
          ? `Downloaded undertext.zip with ${files(out.length)}.${left ? ` ${files(left)} left out, marked in the list.` : ""}`
          : "Nothing was downloaded: none of the files could be rewritten.",
        out.length
          ? doubts.length
            ? {
                bad: true,
                text: `${files(doubts.length)} may still hold something you removed. See the list.`,
              }
            : { bad: false, text: "Checked every copy." }
          : null
      );
    } catch (err) {
      say();
      setError(`Couldn't make the zip. ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function openFile(file) {
    if (!file || !mayLeave(file.name)) return;
    setBusy(true);
    setError("");
    say();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const format = detect(bytes, file);
      const result = await format.read(bytes, file);

      urls.current.forEach((u) => URL.revokeObjectURL(u));
      urls.current = [];
      const blobUrl = (u8, type) => {
        const u = URL.createObjectURL(new Blob([u8], { type }));
        urls.current.push(u);
        return u;
      };
      const previewType =
        format.id === "svg"
          ? "image/svg+xml"
          : (sniffImageType(bytes) ??
            (BROWSER_IMAGES.test(file.type) ? file.type : null));

      setDoc({
        file,
        bytes,
        format,
        facts: result.facts ?? [],
        label: result.label ?? format.label,
        readOnly: !!result.readOnly,
        readOnlyNote: result.readOnlyNote,
        preview: previewType ? blobUrl(bytes, previewType) : null,
      });
      setBatch(null);
      setDims(result.dims ?? null);
      setEntries(
        result.entries.map((e) =>
          placeEntry(
            e.picture
              ? { ...e, image: blobUrl(e.picture, sniffImageType(e.picture)) }
              : e
          )
        )
      );
      setSurface(false);
      unsaved.current = false;
      scroller.current?.scrollTo(0, 0);
    } catch (err) {
      setError(`Couldn't read ${file.name}. ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    setBusy(true);
    setError("");
    try {
      const out = await doc.format.write(doc.bytes, entries);
      const counts = countChanges(entries);
      const name = copyName(doc.file.name, counts);
      save(
        new Blob([out], { type: doc.file.type || "application/octet-stream" }),
        name
      );
      unsaved.current = false;
      const text = `Downloaded ${name}: ${describeChanges(counts) || "no changes"}. ${formatBytes(out.length)}, was ${formatBytes(doc.bytes.length)}.`;
      say(text);
      if (counts.removed || counts.edited) {
        try {
          const result = await verify(doc.format, doc.bytes, out, entries);
          say(text, {
            text: describeCheck(result),
            bad: !!(result.fields.length || result.traces.length),
          });
        } catch {
          say(text, { text: "The copy couldn’t be checked.", bad: true });
        }
      }
    } catch (err) {
      setError(`Couldn't write the file. ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  // The picture with the red text over it, as a PNG of its own.
  async function saveSurface() {
    setBusy(true);
    setError("");
    try {
      const picture = doc.preview ? await loadImage(doc.preview) : null;
      const shown = entries.filter((e) => !e.removed);
      const runs = location
        ? [
            {
              text: `${location.lat.toFixed(5)}, ${location.lon.toFixed(5)}  `,
              bold: true,
            },
          ]
        : [];
      for (const e of shown) {
        runs.push({ text: e.label.toUpperCase(), label: true }, { text: " " });
        const image = e.image && (await loadImage(e.image).catch(() => null));
        if (image) runs.push({ image });
        else {
          const v = e.value;
          runs.push({
            text: v.length > 400 ? `${v.slice(0, 400)}… ` : `${v} `,
          });
        }
      }
      await document.fonts?.load('500 20px "Inter"').catch(() => {});
      const canvas = document.createElement("canvas");
      drawSurface(canvas, {
        picture,
        dims: picture && {
          width: picture.naturalWidth || dims?.width,
          height: picture.naturalHeight || dims?.height,
        },
        sheet: { ext, name: doc.file.name },
        runs,
      });
      const blob = await new Promise((ok) => canvas.toBlob(ok, "image/png"));
      if (!blob) throw new Error("The browser gave nothing back.");
      const name = `${doc.file.name.replace(/\.[^.]+$/, "")}-undertext.png`;
      save(blob, name);
      say(`Saved ${name}. The words are part of the picture now.`);
    } catch (err) {
      setError(`Couldn't save the picture. ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  const edit = (fn) => {
    say();
    unsaved.current = true;
    setEntries(fn);
  };
  const change = (id, value) =>
    edit((es) => es.map((e) => (e.id === id ? { ...e, value } : e)));
  const revert = (id) =>
    edit((es) =>
      es.flatMap((e) =>
        e.id !== id
          ? [e]
          : e.added
            ? []
            : [{ ...e, value: e.original, removed: false }]
      )
    );
  const remove = (id) =>
    edit((es) => es.flatMap((e) => (e.id === id ? without(e) : [e])));
  const removeGroup = (group) =>
    edit((es) =>
      es.flatMap((e) =>
        e.group === group && e.removable && !e.keep ? without(e) : [e]
      )
    );
  // Removes what the file came with; keeps fields the person added.
  const clear = (id) => edit((es) => applyPreset(id, es, doc.format));
  const restoreAll = () =>
    edit((es) =>
      es
        .filter((e) => !e.added)
        .map((e) => ({ ...e, value: e.original, removed: false }))
    );
  const add = (key, value) =>
    edit((es) => [...es, placeEntry({ ...doc.format.create(key), value })]);

  // Warn before leaving the page with edits that weren't downloaded.
  useEffect(() => {
    const onLeave = (ev) => {
      if (unsaved.current) ev.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, []);

  // S toggles the surface when focus isn't in a field; Escape leaves a field.
  useEffect(() => {
    const onKey = (ev) => {
      if (ev.target.closest("input, textarea, select")) {
        if (ev.key === "Escape") ev.target.blur();
        return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.key === "s" && doc) setSurface((s) => !s);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doc]);

  const drag = {
    onDragOver: (ev) => {
      ev.preventDefault();
      setDropping(true);
    },
    onDragLeave: (ev) => {
      if (!ev.currentTarget.contains(ev.relatedTarget)) setDropping(false);
    },
    onDrop: async (ev) => {
      ev.preventDefault();
      setDropping(false);
      const { folder, files: list } = await filesFromDrop(ev.dataTransfer);
      open(list, folder);
    },
  };

  const facts = doc
    ? [
        ["Kind", doc.label],
        ["Size", formatBytes(doc.bytes.length)],
        ...(dims ? [["Pixels", `${dims.width} × ${dims.height}`]] : []),
        ...doc.facts,
      ]
    : [];
  // Message and Sender, unless the file already holds one.
  const options = MESSAGE_FIELDS.filter(
    (f) =>
      !entries.some(
        (e) => !e.removed && e.label.toLowerCase() === f.key.toLowerCase()
      )
  );
  const groups = groupEntries(entries);
  const leftOut = batch?.filter((it) => it.skip).length ?? 0;
  const choose = (id) => {
    setPreset(id);
    say();
    // Results in the list belong to the last choice.
    setBatch((b) => b.map((it) => ({ ...it, result: null, warn: false })));
  };
  const ext = doc?.file.name.match(/\.([^.]+)$/)?.[1] ?? "file";
  const readable = doc && doc.format.id !== "unknown";
  const givesAway = readable ? summarize(entries, location) : [];

  const fieldList = (
    <>
      {groups.map((g) => {
        const removable = g.entries.some(
          (e) => e.removable && !e.removed && !e.keep
        );
        return (
          <section className="group" key={g.name}>
            <div className="group__head">
              <h2 className="group__name">{g.name}</h2>
              {removable && !readOnly && (
                <button
                  className="group__remove"
                  aria-label={`Remove all ${g.name} fields`}
                  onClick={() => removeGroup(g.name)}
                >
                  Remove {g.name.toLowerCase()}
                </button>
              )}
            </div>
            <p className="group__note">{g.note}</p>
            {g.name === "Location" && location && (
              <a
                className="group__place"
                href={`https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lon}#map=16/${location.lat}/${location.lon}`}
                target="_blank"
                rel="noreferrer"
              >
                {location.lat.toFixed(5)}, {location.lon.toFixed(5)} ↗
              </a>
            )}
            <ul className="group__list">
              {g.entries.map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  readOnly={readOnly}
                  onChange={change}
                  onRevert={revert}
                  onRemove={remove}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {readable && !readOnly && doc.format.freeKey && (
        <AddField options={options} onAdd={add} />
      )}
    </>
  );

  return (
    <div className="editor" {...drag}>
      <aside className="editor__sidebar sidebar">
        <div className="sidebar__scroll" ref={scroller}>
          <div className="sidebar__section">
            <h1 className="sidebar__title">Undertext</h1>
            {!doc && !batch && (
              <p className="sidebar__intro">
                A photograph remembers where it was taken. A document remembers
                who wrote it, and with what. Most of what a file carries was
                never meant to be seen. Open one to see what it holds, choose
                what it keeps, and leave something of your own inside.
              </p>
            )}
          </div>

          {doc && (
            <div className="sidebar__section">
              <div className="sidebar__filename">{doc.file.name}</div>
              <dl className="facts">
                {facts.map(([k, v]) => (
                  <div className="facts__row" key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              {!readable && (
                <p className="sidebar__note">
                  This tool can&rsquo;t look inside .{ext} files, so it
                  can&rsquo;t tell what this one carries. It reads {KINDS}.
                </p>
              )}
              {doc.readOnlyNote && (
                <p className="sidebar__note sidebar__note--apart">
                  {doc.readOnlyNote}
                </p>
              )}
            </div>
          )}

          {readable && entries.length > 0 && (
            <div className="sidebar__section">
              <div className="sidebar__count">{present}</div>
              <div className="sidebar__count-caption">
                {present === 1 ? "thing" : "things"} it carries that you
                can&rsquo;t see
                {changes > 0 && (
                  <span className="sidebar__changes">
                    {describeChanges(tally)}
                  </span>
                )}
              </div>
              {entries.some((e) => !e.removed) && (
                <button
                  className={`sidebar__tool${surface ? " sidebar__tool--active" : ""}`}
                  onClick={() => setSurface((s) => !s)}
                  aria-pressed={surface}
                >
                  <span>
                    {surface
                      ? "Hide them again"
                      : `Write ${present === 1 ? "it" : "them"} over the ${doc.preview ? "picture" : "page"}`}
                  </span>
                  <span className="sidebar__tool-key">S</span>
                </button>
              )}
              {surface && (
                <button
                  className="sidebar__tool sidebar__tool--next"
                  onClick={saveSurface}
                  disabled={busy}
                >
                  Save this as a picture
                </button>
              )}
            </div>
          )}

          {givesAway.length > 0 && (
            <div className="sidebar__section">
              <h2 className="sidebar__heading">It gives away</h2>
              <ul className="gives">
                {givesAway.map((g) => (
                  <li className="gives__item" key={g.label}>
                    {g.label}
                    {g.detail && (
                      <span className="gives__detail">{g.detail}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {readable && !entries.length && (
            <p className="sidebar__note">
              Nothing hidden inside. Leave it something below.
            </p>
          )}

          {readable && <div className="sidebar__fields">{fieldList}</div>}

          {batch && (
            <div className="sidebar__section">
              <div className="sidebar__count">{batch.length}</div>
              <div className="sidebar__count-caption">
                {batch.length === 1 ? "file" : "files"} open
                {leftOut > 0 && (
                  <span className="sidebar__changes">
                    {leftOut} will be left out, marked in the list
                  </span>
                )}
              </div>
              <Presets value={preset} onChange={choose} disabled={busy} />
            </div>
          )}
        </div>

        <div className="sidebar__footer">
          {readable && !readOnly && entries.length > 0 && (
            <div className="sidebar__pair">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  className="sidebar__button"
                  title={p.note}
                  onClick={() => clear(p.id)}
                  disabled={!presetApplies(p.id, entries, doc.format)}
                >
                  {p.label}
                </button>
              ))}
              <button
                className="sidebar__button"
                onClick={restoreAll}
                disabled={!changes}
              >
                Undo all
              </button>
            </div>
          )}
          {batch && (
            <button
              className="sidebar__button sidebar__button--primary"
              onClick={downloadBatch}
              disabled={busy || batch.length === leftOut}
            >
              Download {files(batch.length - leftOut)} as a zip
            </button>
          )}
          {readable && (
            <button
              className="sidebar__button sidebar__button--primary"
              onClick={download}
              disabled={busy || readOnly}
            >
              Download{" "}
              {kept > 0 && `with ${kept} ${kept === 1 ? "field" : "fields"}`}
            </button>
          )}
          <div role="status">
            {status && <p className="sidebar__status">{status}</p>}
            {check && (
              <p
                className={`sidebar__status${check.bad ? " sidebar__status--bad" : ""}`}
              >
                {check.text}
              </p>
            )}
          </div>
          <div className="sidebar__pair">
            <button
              className="sidebar__button"
              onClick={() => input.current.click()}
              disabled={busy}
            >
              {doc || batch ? "Open other files" : "Choose files"}
            </button>
            <button
              className="sidebar__button"
              onClick={() => folderInput.current.click()}
              disabled={busy}
            >
              {doc || batch ? "Open a folder" : "Choose a folder"}
            </button>
          </div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(ev) => {
              open(listFiles(ev.target.files));
              ev.target.value = "";
            }}
          />
          <input
            ref={folderInput}
            type="file"
            webkitdirectory=""
            hidden
            onChange={(ev) => {
              open(listFiles(ev.target.files), true);
              ev.target.value = "";
            }}
          />
          <p className="sidebar__fine">
            Files stay on this device. Nothing is uploaded.
          </p>
        </div>
      </aside>

      <main
        className={`editor__canvas-wrap${dropping ? " editor__canvas-wrap--dropping" : ""}${surface ? " editor__canvas-wrap--surfaced" : ""}`}
      >
        {batch && <Batch items={batch} />}
        {!doc && !batch && (
          <button className="dropzone" onClick={() => input.current.click()}>
            <span className="dropzone__title">
              {busy ? "Reading…" : "Drop a file, or a folder"}
            </span>
            <span className="dropzone__meta">{KINDS}</span>
          </button>
        )}
        {doc && doc.preview && (
          <img
            className="preview"
            src={doc.preview}
            alt={doc.file.name}
            // A kind the browser can't draw, like HEIC outside Safari.
            onError={() => setDoc((d) => d && { ...d, preview: null })}
            onLoad={(ev) =>
              setDims(
                (d) =>
                  d ?? {
                    width: ev.target.naturalWidth,
                    height: ev.target.naturalHeight,
                  }
              )
            }
          />
        )}
        {doc && !doc.preview && (
          <div className="sheet">
            <span className="sheet__ext">{ext}</span>
            <span className="sheet__name">{doc.file.name}</span>
          </div>
        )}
        {doc && surface && <Surface entries={entries} location={location} />}
        {dropping && <div className="editor__drop-overlay">Drop to open</div>}
        {error && (
          <div className="editor__error" role="alert">
            {error}
          </div>
        )}
      </main>
    </div>
  );
}
