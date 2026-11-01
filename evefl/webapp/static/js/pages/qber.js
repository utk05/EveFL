// BB84 / QBER Explorer: move Eve's interception and watch the error rate and the controller's state respond. Every number is a
// simulated exchange computed by the real library on this machine.
import { h, mount } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { getJSON } from "../lib/api.js";
import { lineChart, legend } from "../lib/chart.js";

const pct = (v, digits = 2) => `${(v * 100).toFixed(digits)}%`;
const STATE_NOTE = {
  SECURE: "Below 5%: the link is trusted and training goes on as normal.",
  CAUTION: "From 5% up to 11%: the link is used with care (proximal term, anomaly check).",
  LOCKDOWN: "11% or more: the link is not used this round. The 11% bound is fixed in the code and cannot be configured lower.",
};
const GAUGE_MAX = 0.3;     // the gauge shows QBER from 0 to 30%; full interception sits near 25%
const SVG = { w: 640, h: 92, left: 14, right: 14 };

function slider({ id, label, min, max, step, value, format, onChange }) {
  const out = h("output", { for: id }, format(value));
  const input = h("input", { id, type: "range", min, max, step, value });
  input.addEventListener("input", () => { out.textContent = format(Number(input.value)); });
  input.addEventListener("change", () => onChange(Number(input.value)));
  return { el: h("div", { class: "ctl" }, h("label", { for: id }, label, out), input), input, out, format };
}

function gauge(result) {
  // A bar from 0 to 30% QBER with the three zones; a white dot marks the measured value, a dashed tick the expected one.
  const span = SVG.w - SVG.left - SVG.right;
  const x = (v) => SVG.left + (Math.min(v, GAUGE_MAX) / GAUGE_MAX) * span;
  const { secure_max: a, caution_max: b } = result.thresholds;
  const svg = h("svg", { class: "gauge-svg", viewBox: `0 0 ${SVG.w} ${SVG.h}`, role: "img", "aria-label": `Measured error rate ${pct(result.qber)}, state ${result.state}` });
  svg.append(h("rect", { class: "zone-secure", x: x(0), y: 30, width: x(a) - x(0), height: 22, rx: 6 }));
  svg.append(h("rect", { class: "zone-caution", x: x(a), y: 30, width: x(b) - x(a), height: 22 }));
  svg.append(h("rect", { class: "zone-lockdown", x: x(b), y: 30, width: x(GAUGE_MAX) - x(b), height: 22, rx: 6 }));
  svg.append(h("text", { class: "gauge-text", x: x(0), y: 72 }, "0%"));
  svg.append(h("text", { class: "gauge-text", x: x(a), y: 72, "text-anchor": "middle" }, pct(a, 0)));
  svg.append(h("text", { class: "gauge-text", x: x(b), y: 72, "text-anchor": "middle" }, pct(b, 0)));
  svg.append(h("text", { class: "gauge-text", x: x(GAUGE_MAX), y: 72, "text-anchor": "end" }, pct(GAUGE_MAX, 0)));
  svg.append(h("line", { class: "gauge-expected", x1: x(result.expected_qber), x2: x(result.expected_qber), y1: 22, y2: 60 }));
  svg.append(h("text", { class: "gauge-text", x: x(result.expected_qber), y: 14, "text-anchor": "middle" }, `expected ${pct(result.expected_qber, 1)}`));
  svg.append(h("circle", { class: "gauge-marker", cx: x(result.qber), cy: 41, r: 8 }, h("title", {}, `measured ${pct(result.qber)}`)));
  svg.append(h("text", { class: "gauge-text strong", x: x(result.qber), y: 88, "text-anchor": "middle" }, `measured ${pct(result.qber)}`));
  return svg;
}

const mini = (key, value, note) => h("div", { class: "mini" }, h("div", { class: "k" }, key), h("div", { class: "v" }, value), h("div", { class: "n" }, note));

function resultCard(r) {
  return h("div", { class: "card" },
    h("div", { class: "result-head" },
      h("div", {}, h("div", { class: "state-chip " + r.state }, r.state), h("div", { class: "what" }, STATE_NOTE[r.state])),
      h("span", { class: "badge simulated" }, "SIMULATED")),
    gauge(r),
    h("div", { class: "mini-kpis" },
      mini("Measured QBER", pct(r.qber), `${r.sample_errors} errors in a public sample of ${r.sample_size} bits`),
      mini("Expected QBER", pct(r.expected_qber), "e + (1 - 2e) x alpha / 4, from the channel model"),
      mini("Qubits sent", r.n_qubits_sent, `${r.n_sifted} kept after basis sifting`),
      mini("Eve intercepted", r.n_intercepted, "qubits (she is simulated, so we know)"),
      mini("True QBER, all sifted bits", pct(r.sim_only_true_qber), "only a simulator can see this; the controller never does")));
}

export async function render(view) {
  const state = { n: 1024, alpha: 0.0, noise: 0.0, seed: 42 };
  const resultBox = h("div", {});
  const sweepBox = h("div", { class: "chart" });
  const sweepNote = h("p", { class: "section-sub" }, "");
  let runToken = 0, sweepToken = 0, timer = 0;

  async function run() {
    const mine = ++runToken;
    try {
      const r = await getJSON(`/api/qber/run?n=${state.n}&alpha=${state.alpha}&noise=${state.noise}&seed=${state.seed}`);
      if (mine === runToken) mount(resultBox, resultCard(r));
    } catch (err) {
      if (mine === runToken) mount(resultBox, h("div", { class: "banner bad" }, `Could not run the exchange: ${err.message}`));
    }
  }
  async function sweep() {
    const mine = ++sweepToken;
    mount(sweepNote, "Running 21 exchanges…");
    try {
      const s = await getJSON(`/api/qber/sweep?n=${state.n}&noise=${state.noise}&seed=${state.seed}&points=21`);
      if (mine !== sweepToken) return;
      const { secure_max: a, caution_max: b } = s.thresholds;
      mount(sweepNote, `${s.inputs.points} simulated exchanges of ${s.inputs.n_qubits} qubits, one per value of Eve's interception probability. Each dot is one run, so it scatters around the line.`);
      mount(sweepBox,
        lineChart({
          xMax: 1, yMax: GAUGE_MAX, xTicks: 5, yTicks: 6, xLabel: "Eve's interception probability (alpha)", yLabel: "QBER",
          fmtX: (v) => v.toFixed(1), fmtY: (v) => pct(v, 0), label: "Measured and expected QBER against Eve's interception probability",
          lines: [{ y: a, label: `CAUTION from ${pct(a, 0)}`, cls: "t-caution" }, { y: b, label: `LOCKDOWN from ${pct(b, 0)}`, cls: "t-lockdown" }],
          series: [{ name: "expected", cls: "s-theory", points: s.points.map((p) => [p.alpha, p.expected_qber]) },
            { name: "measured", cls: "s-measured", dots: true, points: s.points.map((p) => [p.alpha, p.qber]) }],
        }),
        legend([{ name: "measured (one simulated run per point)", cls: "s-measured" }, { name: "expected from the channel model", cls: "s-theory" }]));
    } catch (err) {
      if (mine === sweepToken) { mount(sweepNote, ""); mount(sweepBox, h("div", { class: "banner bad" }, `Could not run the sweep: ${err.message}`)); }
    }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { run(); sweep(); }, 150); };

  const alpha = slider({ id: "ctl-alpha", label: "Eve's interception probability", min: 0, max: 1, step: 0.05, value: state.alpha, format: (v) => v.toFixed(2),
    onChange: (v) => { state.alpha = v; run(); } });
  const qubits = slider({ id: "ctl-n", label: "Qubits sent", min: 64, max: 4096, step: 64, value: state.n, format: (v) => String(v),
    onChange: (v) => { state.n = v; later(); } });
  const noise = slider({ id: "ctl-noise", label: "Channel noise (bit flips)", min: 0, max: 0.1, step: 0.005, value: state.noise, format: (v) => pct(v, 1),
    onChange: (v) => { state.noise = v; later(); } });
  const seed = h("input", { id: "ctl-seed", type: "number", min: 0, max: 99999, value: state.seed });
  seed.addEventListener("change", () => { const v = Math.round(Number(seed.value)); state.seed = Number.isFinite(v) ? Math.min(99999, Math.max(0, v)) : 42; seed.value = state.seed; later(); });

  const preset = (text, value) => h("button", { class: "btn small", onclick: () => {
    state.alpha = value; alpha.input.value = value; alpha.out.textContent = alpha.format(value); run();
  } }, text);
  const rerun = h("button", { class: "btn small", onclick: () => { state.seed = (state.seed + 1) % 100000; seed.value = state.seed; later(); } }, icon("play"), "New random draw");

  mount(view,
    h("h2", { class: "section", style: { marginTop: 0 } }, "BB84 / QBER Explorer"),
    h("p", { class: "section-sub" }, "Alice sends qubits to Bob. An eavesdropper who measures and resends some of them disturbs them, and the disturbance shows up as errors in the bits Alice and Bob compare. That error rate (QBER) is the signal the controller acts on."),
    h("div", { class: "card" },
      h("div", { class: "controls" }, alpha.el, qubits.el, noise.el, h("div", { class: "ctl" }, h("label", { for: "ctl-seed" }, "Random seed"), seed)),
      h("div", { class: "presets" }, h("span", { class: "hint" }, "Try:"), preset("No Eve", 0), preset("Eve on 20%", 0.2), preset("Eve on 40%", 0.4), preset("Eve on every qubit", 1), rerun)),
    h("div", { style: { marginTop: "1rem" } }, resultBox),
    h("h2", { class: "section" }, "The error rate follows Eve"),
    sweepNote,
    h("div", { class: "card" }, sweepBox),
    h("p", { class: "honest" }, "A simulated exchange on the fast NumPy simulator, which passed a recorded statistical comparison with the Qiskit simulator (docs/validation/backend_crosscheck.json). No quantum hardware is involved, and the keys here are determined by the seed, so they are not secret. The 5% line is a configurable heuristic; the 11% line is the BB84 bound and is fixed."));
  await Promise.all([run(), sweep()]);
  return () => { clearTimeout(timer); runToken += 1; sweepToken += 1; };
}
