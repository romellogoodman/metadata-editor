// Draws the red text over a picture, onto a canvas, so it can be saved. The
// text fills the frame the way Surface.jsx does on screen.

const RED = "#cc4722";
const FONT = '"Inter", system-ui, sans-serif';
const LINE = 1.2;
const LABEL = 0.55;
const MAX_EDGE = 2400;
const MIN_EDGE = 1200;

// The picture's own proportions, at a size where the text can be read.
export function frameSize(width, height) {
  if (!width || !height) return { width: 1500, height: 2000 };
  const long = Math.max(width, height);
  const scale = Math.min(MAX_EDGE, Math.max(MIN_EDGE, long)) / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// Breaks runs of text into placed pieces. `runs` is
// [{ text, label?, bold? } | { image }]; `measure(text, run)` gives a width
// in the same units as `width`. Returns { pieces, height }.
export function layout(runs, size, width, measure) {
  const line = size * LINE;
  const pieces = [];
  let x = 0;
  let y = 0;
  const wrap = () => {
    x = 0;
    y += line;
  };
  const place = (run, text, w) => {
    pieces.push({ run, text, x, y, w });
    x += w;
  };
  for (const run of runs) {
    if (run.image) {
      const h = size * 2.4;
      const w = Math.min(width, (h * run.image.width) / run.image.height);
      if (x && x + w > width) wrap();
      pieces.push({
        run,
        x,
        y,
        w,
        h: (w * run.image.height) / run.image.width,
      });
      x += w + size * 0.3;
      y += line; // Two lines tall: the text goes on beside its foot.
      continue;
    }
    for (const token of run.text.split(/(\n|[^\S\n]+)/)) {
      if (!token) continue;
      if (token === "\n") {
        wrap();
        continue;
      }
      const w = measure(token, run);
      if (/^\s+$/.test(token)) {
        if (x) x += w;
        continue;
      }
      if (x && x + w > width) wrap();
      if (w <= width) {
        place(run, token, w);
        continue;
      }
      // Longer than a line: break it wherever it reaches the edge.
      let part = "";
      for (const ch of token) {
        if (part && x + measure(part + ch, run) > width) {
          place(run, part, measure(part, run));
          wrap();
          part = "";
        }
        part += ch;
      }
      if (part) place(run, part, measure(part, run));
    }
  }
  return { pieces, height: y + line };
}

// The largest type that still fits all of it.
export function fitSize(height, min, max, heightAt) {
  if (heightAt(max) <= height) return max;
  let lo = min;
  let hi = max;
  while (hi - lo > 0.25) {
    const mid = (lo + hi) / 2;
    if (heightAt(mid) <= height) lo = mid;
    else hi = mid;
  }
  return lo;
}

const fontOf = (run, size) =>
  run.label
    ? `500 ${size * LABEL}px ${FONT}`
    : `${run.bold ? 600 : 400} ${size}px ${FONT}`;

// `picture` is a loaded image, or null to draw `sheet` ({ ext, name }).
export function drawSurface(canvas, { picture, dims, sheet, runs }) {
  const { width, height } = frameSize(dims?.width, dims?.height);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("There was no room to draw it.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.globalAlpha = 0.3;
  if (picture) ctx.drawImage(picture, 0, 0, width, height);
  else {
    ctx.fillStyle = "#1b1b1b";
    ctx.textBaseline = "top";
    ctx.font = `600 ${width * 0.18}px ${FONT}`;
    ctx.fillText(sheet.ext.toUpperCase(), width * 0.05, width * 0.05);
    ctx.font = `400 ${width * 0.025}px ${FONT}`;
    ctx.textBaseline = "bottom";
    ctx.fillText(sheet.name, width * 0.05, height - width * 0.05, width * 0.9);
  }
  ctx.globalAlpha = 1;

  const margin = Math.min(width, height) * 0.03;
  const inner = { w: width - margin * 2, h: height - margin * 2 };
  const at = (size) => {
    const widths = new Map();
    return layout(runs, size, inner.w, (text, run) => {
      const font = fontOf(run, size);
      const key = `${font}|${text}`;
      if (!widths.has(key)) {
        ctx.font = font;
        widths.set(key, ctx.measureText(text).width);
      }
      return widths.get(key);
    });
  };
  const size = fitSize(
    inner.h,
    Math.max(6, height / 220),
    height / 14,
    (s) => at(s).height
  );
  ctx.save();
  ctx.beginPath();
  ctx.rect(margin, margin, inner.w, inner.h);
  ctx.clip();
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = RED;
  ctx.strokeStyle = RED;
  ctx.lineWidth = Math.max(1, width / 1200);
  for (const p of at(size).pieces) {
    const x = margin + p.x;
    const y = margin + p.y;
    if (p.run.image) {
      ctx.drawImage(p.run.image, x, y, p.w, p.h);
      ctx.strokeRect(x, y, p.w, p.h);
      continue;
    }
    ctx.font = fontOf(p.run, size);
    ctx.fillText(p.text, x, y + size * (p.run.label ? 0.8 : 0.95));
  }
  ctx.restore();
}
