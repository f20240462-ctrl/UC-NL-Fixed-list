// Shared helpers for both pages: data loading, escaping, number formats, tiles and SVG bar charts.
export const COLORS = { blue: "#257de0", orange: "#f47230", grey: "#9c9c9c" };
export const SOURCES = { play_store: "Google Play", app_store: "App Store", reddit: "Reddit", youtube: "YouTube", manual: "Added by hand" };

export async function loadJSON(name, fallback = null) {
  try {
    const r = await fetch(`/data/${name}.json`, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch {
    return fallback;
  }
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
export const pct = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x) ? "–" : `${(x * 100).toFixed(d)}%`);
export const num = (x) => (x === null || x === undefined ? "–" : Number(x).toLocaleString("en-IN"));
export const nice = (s) => String(s ?? "").replaceAll("_", " ");
export const cap = (s) => { s = nice(s); return s.charAt(0).toUpperCase() + s.slice(1); };
export const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "")) ? esc(u) : "");

// Same normalisation as analyze.py, so "is the quote in the text word for word?" gives the same answer.
export function normText(s) {
  return String(s || "").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[^a-z0-9ऀ-ॿ' ]+/g, " ").replace(/\s+/g, " ").trim();
}

export function tiles(items) {
  return `<div class="tiles">${items.map(([v, l]) => `<div class="tile"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`).join("")}</div>`;
}

export function table(cols, rows, { numeric = [] } = {}) {
  const head = cols.map((c) => `<th class="${numeric.includes(c) ? "num" : ""}">${esc(c)}</th>`).join("");
  const body = rows.map((r) => `<tr>${cols.map((c, i) => `<td class="${numeric.includes(c) ? "num" : ""}">${r[i]}</td>`).join("")}</tr>`).join("");
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

// ---------------------------------------------------------------- tooltip
const tip = document.createElement("div");
tip.id = "tip";
tip.setAttribute("role", "tooltip");
document.body.appendChild(tip);
document.addEventListener("pointermove", (e) => {
  const t = e.target.closest?.("[data-tip]");
  if (!t) { tip.style.opacity = 0; return; }
  tip.textContent = t.getAttribute("data-tip");
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 10);
  const y = Math.max(10, e.clientY - tip.offsetHeight - 12);
  tip.style.left = `${x}px`; tip.style.top = `${y}px`; tip.style.opacity = 1;
});

// ---------------------------------------------------------------- charts
function barPath(x, y, w, h, r = 4) {
  if (w <= 0) return "";
  r = Math.min(r, w / 2, h / 2);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
}

function ticks(v) {
  // round step (1, 2 or 5 x 10^k) giving about 4 gridlines, so axis labels read 10%, 20%... not 13%, 38%
  if (v <= 0) return { max: 1, step: 0.25 };
  const raw = v / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * p).find((m) => m >= raw);
  return { max: step * Math.ceil(v / step - 1e-9), step };
}

/**
 * Horizontal bar chart (one or more series, bars grouped per row).
 * rows: [{label, values: [..], tips: [..]}], series: [{name, color}], fmt: value -> text
 */
function drawBars(el, rows, series, fmt) {
  const W = Math.max(280, el.clientWidth || 640);
  const stacked = W < 560;                       // phones: label on its own line above the bars
  const labelW = stacked ? 0 : Math.min(300, Math.max(150, Math.round(W * 0.42)));
  const labelH = stacked ? 20 : 0;
  const valueW = 56, barH = 18, gap = 2, rowPad = stacked ? 14 : 12;
  const rowH = labelH + series.length * barH + (series.length - 1) * gap + rowPad;
  const H = rows.length * rowH + 26;
  const plotW = W - labelW - valueW;
  const { max, step } = ticks(Math.max(...rows.flatMap((r) => r.values), 0));
  const x = (v) => labelW + (v / max) * plotW;
  const every = Math.max(1, Math.ceil(46 / ((step / max) * plotW)));   // skip tick labels that would collide
  let s = `<svg width="${W}" height="${H}" role="img">`;
  s += `<g class="grid axis">`;
  let k = 0;
  for (let v = 0; v <= max + 1e-9; v += step, k++) {
    const gx = x(v);
    s += `<line x1="${gx}" x2="${gx}" y1="0" y2="${H - 22}"/>`;
    if (k % every === 0) s += `<text x="${gx}" y="${H - 6}" text-anchor="middle">${esc(fmt(v, true))}</text>`;
  }
  s += `</g>`;
  rows.forEach((r, i) => {
    const y0 = i * rowH + rowPad / 2;
    if (stacked) {
      s += `<text class="lbl" x="0" y="${y0 + 13}">${esc(trim(r.label, W - 10))}</text>`;
    } else {
      const midY = y0 + (rowH - rowPad) / 2;
      s += `<text class="lbl" x="${labelW - 10}" y="${midY}" dy=".35em" text-anchor="end">${esc(trim(r.label, labelW))}</text>`;
    }
    r.values.forEach((v, j) => {
      const by = y0 + labelH + j * (barH + gap);
      const t = r.tips?.[j] || `${r.label}: ${fmt(v)}`;
      s += `<path d="${barPath(labelW, by, Math.max(0, x(v) - labelW), barH)}" fill="${series[j].color}" data-tip="${esc(t)}"><title>${esc(r.label)}: ${esc(fmt(v))}</title></path>`;
      s += `<text class="val" x="${x(v) + 6}" y="${by + barH / 2}" dy=".35em">${esc(fmt(v))}</text>`;
    });
  });
  el.innerHTML = s + `</svg>`;
}

function trim(text, px) {
  const maxChars = Math.floor(px / 7.4);
  return text.length > maxChars ? text.slice(0, maxChars - 1) + "…" : text;
}

const charts = [];
export function barChart(el, rows, { series = [{ name: "", color: COLORS.blue }], fmt = (v) => pct(v) } = {}) {
  const draw = () => drawBars(el, rows, series, fmt);
  charts.push(draw);
  draw();
  if (series.length > 1) {
    el.insertAdjacentHTML("beforebegin", `<div class="legend">${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>`);
  }
}
let rt;
window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => charts.forEach((d) => d()), 150); });

export function footer() {
  return `<footer><div class="wrap">Independent student research prototype for a product management course. Not affiliated with or
    endorsed by Urban Company. It never books a service, contacts anyone or opens an account; it works only from public
    posts, our own survey answers and what you type here.</div></footer>`;
}
