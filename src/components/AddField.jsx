import { useState } from "react";

const OTHER = "__other";

export default function AddField({ options, freeKey, onAdd }) {
  const [picked, setPicked] = useState("");
  const [custom, setCustom] = useState("");
  const [value, setValue] = useState("");

  // Options shrink as fields are added; fall back to the first still offered.
  const key =
    picked === OTHER || options.includes(picked)
      ? picked
      : (options[0] ?? (freeKey ? OTHER : ""));
  const name = key === OTHER ? custom.trim() : key;

  if (!options.length && !freeKey) return null;

  function submit(ev) {
    ev.preventDefault();
    if (!name) return;
    onAdd(name, value);
    setValue("");
    setCustom("");
  }

  return (
    <form className="add" onSubmit={submit}>
      <div className="panel__label">Add a field</div>
      <label className="sidebar__field">
        <span className="sidebar__field-label">Field</span>
        <select
          className="sidebar__select"
          value={key}
          onChange={(ev) => setPicked(ev.target.value)}
        >
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
          {freeKey && <option value={OTHER}>Other…</option>}
        </select>
      </label>
      {key === OTHER && (
        <label className="sidebar__field">
          <span className="sidebar__field-label">Name</span>
          <input
            className="sidebar__field-input"
            value={custom}
            onChange={(ev) => setCustom(ev.target.value)}
          />
        </label>
      )}
      <label className="sidebar__field">
        <span className="sidebar__field-label">Value</span>
        <input
          className="sidebar__field-input"
          value={value}
          onChange={(ev) => setValue(ev.target.value)}
        />
      </label>
      <button className="sidebar__button" disabled={!name}>
        Add
      </button>
    </form>
  );
}
