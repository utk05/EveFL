// A small SVG line chart with threshold lines. Everything is built with `h()` (text nodes, never HTML), so API values cannot inject markup.
import { h } from "./dom.js";

const M = { left: 54, right: 18, top: 14, bottom: 42 };

// series: [{ name, cls, points: [[x, y], ...], dots?: boolean }]   lines: [{ y, label, cls }]
export function lineChart({ width = 640, height = 300, xMax = 1, yMax = 1, xTicks = 5, yTicks = 5, xLabel = "", yLabel = "",
  fmtX = (v) => String(v), fmtY = (v) => String(v), series = [], lines = [], label = "Line chart" }) {
  const w = width - M.left - M.right, ht = height - M.top - M.bottom;
  const sx = (x) => M.left + (Math.min(Math.max(x, 0), xMax) / xMax) * w;
  const sy = (y) => M.top + ht - (Math.min(Math.max(y, 0), yMax) / yMax) * ht;
  const svg = h("svg", { class: "chart-svg", viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label });

  for (let i = 0; i <= yTicks; i++) {
    const v = (yMax * i) / yTicks;
    svg.append(h("line", { class: "gridline", x1: M.left, x2: M.left + w, y1: sy(v), y2: sy(v) }));
    svg.append(h("text", { class: "axis", x: M.left - 8, y: sy(v) + 4, "text-anchor": "end" }, fmtY(v)));
  }
  for (let i = 0; i <= xTicks; i++) {
    const v = (xMax * i) / xTicks;
    svg.append(h("text", { class: "axis", x: sx(v), y: M.top + ht + 18, "text-anchor": "middle" }, fmtX(v)));
  }
  if (xLabel) svg.append(h("text", { class: "axis-title", x: M.left + w / 2, y: height - 6, "text-anchor": "middle" }, xLabel));
  if (yLabel) svg.append(h("text", { class: "axis-title", x: 14, y: M.top + ht / 2, "text-anchor": "middle", transform: `rotate(-90 14 ${M.top + ht / 2})` }, yLabel));

  for (const line of lines) {
    svg.append(h("line", { class: `threshold ${line.cls || ""}`, x1: M.left, x2: M.left + w, y1: sy(line.y), y2: sy(line.y) }));
    svg.append(h("text", { class: `threshold-label ${line.cls || ""}`, x: M.left + w - 4, y: sy(line.y) - 5, "text-anchor": "end" }, line.label));
  }
  for (const s of series) {
    const pts = s.points.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
    if (pts.length > 1) svg.append(h("polyline", { class: `series ${s.cls || ""}`, points: pts.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ") }));
    if (s.dots) for (const [x, y] of pts) svg.append(h("circle", { class: `dot ${s.cls || ""}`, cx: sx(x), cy: sy(y), r: 3.4 }, h("title", {}, `${s.name}: ${fmtX(x)}, ${fmtY(y)}`)));
  }
  return svg;
}

// A legend row for the series of a chart: [{ name, cls }].
export function legend(items) {
  return h("div", { class: "legend" }, ...items.map((s) => h("span", { class: "legend-item" }, h("i", { class: `swatch ${s.cls}` }), s.name)));
}
