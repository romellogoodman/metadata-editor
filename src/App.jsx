import { useEffect, useRef, useState } from "react";
import { detect } from "./lib/formats/index.js";
import { groupEntries, isChanged } from "./lib/entries.js";
import { coordinates } from "./lib/exif.js";
import { formatBytes, sniffImageType } from "./lib/bytes.js";
import EntryRow from "./components/EntryRow.jsx";
import AddField from "./components/AddField.jsx";
import Surface from "./components/Surface.jsx";
import "./App.scss";

const BROWSER_IMAGES = /^image\/(png|jpeg|gif|webp|avif|bmp)$/;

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
  const input = useRef(null);

  const present = entries.filter((e) => !e.removed).length;
  const changes = entries.filter(isChanged).length;
  const location = coordinates(entries);
  const readOnly = doc?.readOnly;

  async function openFile(file) {
    if (!file) return;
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
          e.picture
            ? { ...e, image: blobUrl(e.picture, sniffImageType(e.picture)) }
            : e
        )
      );
      setSurface(false);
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
      setStatus(
        `Downloaded, ${formatBytes(out.length)}. The original was ${formatBytes(doc.bytes.length)}.`
      );
    } catch (err) {
      setError(`Couldn't write the file. ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  const edit = (fn) => {
    setStatus("");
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
  const stripAll = () =>
    edit((es) => es.flatMap((e) => (e.removable ? without(e) : [e])));
  const restoreAll = () =>
    edit((es) =>
      es
        .filter((e) => !e.added)
        .map((e) => ({ ...e, value: e.original, removed: false }))
    );
  const add = (key, value) =>
    edit((es) => [...es, { ...doc.format.create(key), value }]);

  // S toggles the surface when focus isn't in a field.
  useEffect(() => {
    const onKey = (ev) => {
      if (ev.target.closest("input, textarea, select")) return;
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
        ["Modified", new Date(doc.file.lastModified).toLocaleString()],
      ]
    : [];
  const options = doc && !readOnly ? doc.format.addOptions(entries) : [];
  const groups = groupEntries(entries);
  const ext = doc?.file.name.match(/\.([^.]+)$/)?.[1] ?? "file";

  return (
    <div className="editor" {...drag}>
      <aside className="editor__sidebar sidebar">
        <div className="sidebar__section">
          <h1 className="sidebar__title">Metadata Editor</h1>
          {!doc && (
            <p className="sidebar__intro">
              A photograph remembers where it was taken. A document remembers
              who wrote it, and with what. Most of what a file carries was never
              meant to be seen. Open one to see what it holds, and choose what
              it keeps.
            </p>
          )}
        </div>

        {doc && (
          <>
            <div className="sidebar__section">
              <div className="sidebar__label">File</div>
              <div className="sidebar__filename">{doc.file.name}</div>
              <dl className="facts">
                {facts.map(([k, v]) => (
                  <div className="facts__row" key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="sidebar__section">
              <div className="sidebar__label">Out of sight</div>
              <div className="sidebar__count">{present}</div>
              <div className="sidebar__count-caption">
                {present === 1 ? "thing" : "things"} it carries that you
                can&rsquo;t see
              </div>
              <button
                className={`sidebar__tool${surface ? " sidebar__tool--active" : ""}`}
                onClick={() => setSurface((s) => !s)}
                aria-pressed={surface}
              >
                <span>Surface</span>
                <span className="sidebar__tool-key">S</span>
              </button>
            </div>

            {!readOnly && entries.length > 0 && (
              <div className="sidebar__section">
                <div className="sidebar__label">
                  Edit
                  {changes > 0 && (
                    <span className="sidebar__label-meta">
                      {changes} changed
                    </span>
                  )}
                </div>
                <button
                  className="sidebar__button"
                  onClick={stripAll}
                  disabled={!entries.some((e) => e.removable && !e.removed)}
                >
                  Strip all
                </button>
                <button
                  className="sidebar__button"
                  onClick={restoreAll}
                  disabled={!changes}
                >
                  Restore
                </button>
              </div>
            )}
          </>
        )}

        <div className="sidebar__spacer" />

        <div className="sidebar__section">
          {doc && doc.format.id !== "unknown" && (
            <button
              className="sidebar__button sidebar__button--primary"
              onClick={download}
              disabled={busy || readOnly}
            >
              Download
            </button>
          )}
          {status && <p className="sidebar__status">{status}</p>}
          <button
            className="sidebar__button"
            onClick={() => input.current.click()}
          >
            {doc ? "Open another" : "Choose a file"}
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
        {dropping && <div className="editor__drop-overlay">DROP TO OPEN</div>}
        {error && (
          <div className="editor__error" role="alert">
            {error}
          </div>
        )}
      </main>

      <aside className="editor__panel">
        <div className="panel__header">
          <span className="panel__label">Carried</span>
          {doc && (
            <span className="panel__count">
              {present} of {entries.length}
            </span>
          )}
        </div>
        <div className="panel__body">
          {!doc && <div className="panel__empty">Nothing open</div>}
          {doc && !entries.length && (
            <div className="panel__empty">
              {doc.format.id === "unknown"
                ? "This tool can't read inside this kind of file. It works with JPEG, PNG, PDF and SVG."
                : "This file carries nothing hidden."}
            </div>
          )}
          {groups.map((g) => {
            const removable = g.entries.some((e) => e.removable && !e.removed);
            return (
              <section className="group" key={g.name}>
                <div className="group__head">
                  <h2 className="group__name">{g.name}</h2>
                  {removable && !readOnly && (
                    <button
                      className="group__remove"
                      onClick={() => removeGroup(g.name)}
                    >
                      Remove all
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
        </div>
        {doc && options.length + (doc.format.freeKey ? 1 : 0) > 0 && (
          <AddField
            options={options}
            freeKey={doc.format.freeKey && !readOnly}
            onAdd={add}
          />
        )}
      </aside>
    </div>
  );
}
