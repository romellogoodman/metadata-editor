import { useState } from "react";

// A message in a bottle: a message and a sender, then any field a person
// wants to name. Whatever is added travels inside the file, unseen.
export default function AddField({ options, onAdd }) {
  const [values, setValues] = useState({});
  const [customName, setCustomName] = useState("");
  const [customValue, setCustomValue] = useState("");

  const set = (key, v) => setValues((vs) => ({ ...vs, [key]: v }));

  function addOption(ev, key) {
    ev.preventDefault();
    const value = values[key] ?? "";
    if (!value.trim()) return;
    onAdd(key, value);
    set(key, "");
  }

  function addCustom(ev) {
    ev.preventDefault();
    if (!customName.trim()) return;
    onAdd(customName.trim(), customValue);
    setCustomName("");
    setCustomValue("");
  }

  return (
    <section className="group add">
      <h2 className="group__name">Leave something inside</h2>
      <p className="group__note">
        It travels with the file, out of sight, to whoever opens it next.
      </p>
      <ul className="group__list">
        {options.map((o) => {
          const value = values[o.key] ?? "";
          const id = `add-${o.key}`;
          return (
            <li className="entry" key={o.key}>
              <form
                className="add__row"
                onSubmit={(ev) => addOption(ev, o.key)}
              >
                <label className="entry__label" htmlFor={id}>
                  {o.key}
                </label>
                <div className="add__line">
                  {o.multiline ? (
                    <textarea
                      id={id}
                      className="entry__input entry__input--area"
                      rows={3}
                      placeholder={o.placeholder}
                      value={value}
                      onChange={(ev) => set(o.key, ev.target.value)}
                      onKeyDown={(ev) => {
                        // Enter leaves it; Shift+Enter starts a new line.
                        if (ev.key === "Enter" && !ev.shiftKey)
                          addOption(ev, o.key);
                      }}
                    />
                  ) : (
                    <input
                      id={id}
                      className="entry__input"
                      placeholder={o.placeholder}
                      value={value}
                      onChange={(ev) => set(o.key, ev.target.value)}
                    />
                  )}
                  <button
                    className="add__button"
                    aria-label={`Leave ${o.key}`}
                    disabled={!value.trim()}
                  >
                    Leave
                  </button>
                </div>
              </form>
            </li>
          );
        })}
        <li className="entry">
          <form className="add__row" onSubmit={addCustom}>
            <span className="entry__label">Anything else</span>
            <input
              className="entry__input"
              placeholder="Give it a name"
              aria-label="Name of your own field"
              value={customName}
              onChange={(ev) => setCustomName(ev.target.value)}
            />
            <div className="add__line">
              <input
                className="entry__input"
                placeholder="And what it holds"
                aria-label="What your own field holds"
                value={customValue}
                onChange={(ev) => setCustomValue(ev.target.value)}
              />
              <button
                className="add__button"
                aria-label="Leave your own field"
                disabled={!customName.trim()}
              >
                Leave
              </button>
            </div>
          </form>
        </li>
      </ul>
    </section>
  );
}
