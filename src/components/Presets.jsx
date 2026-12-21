import { PRESETS } from "../lib/presets.js";

// A choice of what to clear from every file in a batch.
export default function Presets({ value, onChange, disabled }) {
  return (
    <fieldset className="presets" disabled={disabled}>
      <legend className="sidebar__heading">From each file</legend>
      {PRESETS.map((p) => (
        <label className="presets__item" key={p.id}>
          <input
            type="radio"
            name="preset"
            checked={value === p.id}
            onChange={() => onChange(p.id)}
          />
          <span>
            {p.label}
            <span className="presets__note">{p.note}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
