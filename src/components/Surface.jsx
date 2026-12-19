import { useLayoutEffect, useRef, useState } from "react";

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

// Everything the file still carries, set over it as one block of red text.
// Type size scales so the text fills the canvas whether there are three
// fields or three hundred.
export default function Surface({ entries, location }) {
  const ref = useRef(null);
  const [size, setSize] = useState(16);
  const present = entries.filter((e) => !e.removed);
  const chars =
    present.reduce(
      (n, e) => n + e.label.length + clip(e.value, 400).length + 4,
      0
    ) + (location ? 40 : 0);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // Each character takes roughly 0.55em × 1.2em; leave a fifth empty.
      const area = el.clientWidth * el.clientHeight * 0.8;
      const fitted = Math.sqrt(area / (Math.max(chars, 1) * 0.55 * 1.2));
      setSize(Math.max(9, Math.min(56, fitted)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [chars]);

  return (
    <div
      className="surface"
      ref={ref}
      style={{ fontSize: size }}
      aria-hidden="true"
    >
      {location && (
        <span className="surface__item surface__item--place">
          {location.lat.toFixed(5)}, {location.lon.toFixed(5)}{" "}
        </span>
      )}
      {present.map((e) => (
        <span className="surface__item" key={e.id}>
          <span className="surface__label">{e.label}</span>{" "}
          {e.image ? (
            <img className="surface__image" src={e.image} alt="" />
          ) : (
            clip(e.value, 400)
          )}{" "}
        </span>
      ))}
    </div>
  );
}
