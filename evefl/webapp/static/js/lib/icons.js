import { h } from "./dom.js";

// 24x24 outline icons (stroke = currentColor).
const PATHS = {
  home: ["M3 11.5 12 4l9 7.5", "M5.5 10v9.5h13V10", "M10 19.5v-5h4v5"],
  play: ["M7 5v14l12-7z"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  wave: ["M2.5 12h3l2-6.5 3.5 13 3-9.5 2 3h5.5"],
  pause: ["M8 5v14", "M16 5v14"],
  network: ["M4 5h5v4H4z", "M4 15h5v4H4z", "M15 10h5v4h-5z", "M9 7l6 4", "M9 17l6-4"],
};

export function icon(name) {
  const svg = h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.9", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
  for (const d of PATHS[name] || []) svg.append(h("path", { d }));
  return svg;
}
