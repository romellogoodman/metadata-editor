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
import EntryRow from "./components/EntryRow.jsx";
import AddField from "./components/AddField.jsx";
import Surface from "./components/Surface.jsx";
import "./App.scss";

const BROWSER_IMAGES = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;

// "3 removed, 1 added, 2 edited"
function countChanges(entries) {
  return {
    removed: entries.filter((e) => e.removed && !e.added).length,
    added: entries.filter((e) => e.added && !e.removed).length,
    edited: entries.filter(
      (e) => !e.added && !e.removed && e.value !== e.original
    ).length,
  };
}

function describeChanges({ removed, added, edited }) {
  return [
    removed && `${removed} removed`,
    added && `${added} added`,
    edited && `${edited} edited`,
  ]
    .filter(Boolean)
    .join(", ");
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
  const urls = useRef([]);
  // True when there are edits that haven't been downloaded.
  const unsaved = useRef(false);
  const input = useRef(null);
  const scroller = useRef(null);

  // The headline count is what the file came with and still carries:
  // it falls as things are removed and ignores fields the person adds.
  const present = entries.filter((e) => !e.removed && !e.added).length;
  const changes = entries.filter(isChanged).length;
  const tally = countChanges(entries);
  const kept = entries.filter((e) => !e.removed).length;
  const location = coordinates(entries);
  const readOnly = doc?.readOnly;

  async function openFile(file) {
    if (!file) return;
    if (
      unsaved.current &&
      entries.some(isChanged) &&
      !window.confirm(
        `Open ${file.name}? Your changes to ${doc.file.name} haven't been downloaded and will be lost.`
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setStatus("");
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
        readOnly: !!result.readOnly,
        preview: previewType ? blobUrl(bytes, previewType) : null,
      });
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
      const url = URL.createObjectURL(
        new Blob([out], { type: doc.file.type || "application/octet-stream" })
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      unsaved.current = false;
      const done = describeChanges(countChanges(entries));
      setStatus(
        `Downloaded ${doc.file.name}: ${done || "no changes"}. ${formatBytes(out.length)}, was ${formatBytes(doc.bytes.length)}.`
      );
    } catch (err) {
      setError(`Couldn't write the file. ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  const edit = (fn) => {
    setStatus("");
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
      es.flatMap((e) => (e.group === group && e.removable ? without(e) : [e]))
    );
  // Removes what the file came with; keeps fields the person added.
  const stripAll = () =>
    edit((es) =>
      es.map((e) => (e.removable && !e.added ? { ...e, removed: true } : e))
    );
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
    onDrop: (ev) => {
      ev.preventDefault();
      setDropping(false);
      openFile(ev.dataTransfer.files[0]);
    },
  };

  const facts = doc
    ? [
        ["Kind", doc.format.label],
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
  const ext = doc?.file.name.match(/\.([^.]+)$/)?.[1] ?? "file";
  const readable = doc && doc.format.id !== "unknown";
  const givesAway = readable ? summarize(entries, location) : [];

  const fieldList = (
    <>
      {groups.map((g) => {
        const removable = g.entries.some((e) => e.removable && !e.removed);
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
            <h1 className="sidebar__title">Metadata Editor</h1>
            {!doc && (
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
                  can&rsquo;t tell what this one carries. It reads JPEG, PNG,
                  PDF and SVG.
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
        </div>

        <div className="sidebar__footer">
          {readable && !readOnly && entries.length > 0 && (
            <div className="sidebar__pair">
              <button
                className="sidebar__button"
                onClick={stripAll}
                disabled={!entries.some((e) => e.removable && !e.removed)}
              >
                Remove everything
              </button>
              <button
                className="sidebar__button"
                onClick={restoreAll}
                disabled={!changes}
              >
                Undo all
              </button>
            </div>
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
          {status && <p className="sidebar__status">{status}</p>}
          <button
            className="sidebar__button"
            onClick={() => input.current.click()}
          >
            {doc ? "Open another file" : "Choose a file"}
          </button>
          <input
            ref={input}
            type="file"
            hidden
            onChange={(ev) => {
              openFile(ev.target.files[0]);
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
        {!doc && (
          <button className="dropzone" onClick={() => input.current.click()}>
            <span className="dropzone__title">
              {busy ? "Reading…" : "Drop a file"}
            </span>
            <span className="dropzone__meta">JPEG, PNG, PDF or SVG</span>
          </button>
        )}
        {doc && doc.preview && (
          <img
            className="preview"
            src={doc.preview}
            alt={doc.file.name}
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
