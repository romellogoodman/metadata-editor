import { isChanged } from "../lib/entries.js";

export default function EntryRow({
  entry: e,
  readOnly,
  onChange,
  onRevert,
  onRemove,
}) {
  const changed = isChanged(e);
  const editing = e.editable && !e.removed && !readOnly;
  const cls = [
    "entry",
    e.removed && "entry--removed",
    changed && !e.removed && "entry--changed",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li className={cls}>
      <div className="entry__head">
        <span className="entry__label">{e.label}</span>
        {changed && !e.added && (
          <button
            className="entry__icon"
            title="Put it back"
            aria-label={`Put back ${e.label}`}
            onClick={() => onRevert(e.id)}
          >
            ↺
          </button>
        )}
        {e.removable && !e.removed && !readOnly && (
          <button
            className="entry__icon entry__icon--danger"
            title="Remove"
            aria-label={`Remove ${e.label}`}
            onClick={() => onRemove(e.id)}
          >
            ×
          </button>
        )}
      </div>
      {e.image && !e.removed && (
        <img className="entry__image" src={e.image} alt={e.label} />
      )}
      {editing && e.multiline && (
        <textarea
          className="entry__input entry__input--area"
          rows={Math.min(8, Math.ceil(e.value.length / 42) + 1)}
          value={e.value}
          aria-label={e.label}
          onChange={(ev) => onChange(e.id, ev.target.value)}
        />
      )}
      {editing && !e.multiline && (
        <input
          className="entry__input"
          type={e.input === "datetime" ? "datetime-local" : "text"}
          step={e.input === "datetime" ? 1 : undefined}
          value={e.value}
          aria-label={e.label}
          onChange={(ev) => onChange(e.id, ev.target.value)}
        />
      )}
      {!editing && <div className="entry__value">{e.value || "Empty"}</div>}
      {e.note && <div className="entry__note">{e.note}</div>}
    </li>
  );
}
