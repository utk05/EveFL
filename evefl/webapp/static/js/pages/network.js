// Live network: three hospitals send what they learned to one server. Put an eavesdropper on one link and watch the real controller
// and the three round policies respond, round by round. Everything is a simulated control-plane run from the real attack lab; it counts
// rounds and hospital-rounds, not accuracy.
import { h, mount } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { getJSON } from "../lib/api.js";
import { segmented, slider } from "../lib/controls.js";

const LINKS = ["0", "1", "2"];
const PATTERNS = [["static", "Every round"], ["step", "From a round onward"], ["window", "For a stretch of rounds"], ["intermittent", "Now and then"]];
const TARGETS = [["none", "Nobody"], ["0", "Hospital 0"], ["1", "Hospital 1"], ["2", "Hospital 2"]];
const KEY = { SECURE: "SECURE", CAUTION: "CAUTION", LOCKDOWN: "LOCKDOWN" };
const pct = (v, digits = 1) => `${(v * 100).toFixed(digits)}%`;
const MAP_NOTE = {
  global_binary: "This policy has two modes only: train everyone, or pause the whole round once the worst link reaches 11%. One tapped link stops everyone.",
  global: "This policy keeps one state for the whole network, set by the worst link, so a single tapped link changes how every hospital trains.",
  per_client: "This policy judges each link on its own: only the tapped link is set aside, and the clean hospitals keep training.",
};

// ---- the map ---------------------------------------------------------------------------------------------------------------------
const VIEW = { w: 760, h: 360 };
const HOSPITAL_Y = { 0: 66, 1: 180, 2: 294 };       // centre of each hospital box
const SERVER = { x: 598, y: 100, w: 140, h: 160 };
const SERVER_Y = { 0: 146, 1: 180, 2: 214 };         // where each link meets the server

function linkPath(id) { return `M194,${HOSPITAL_Y[id]} C380,${HOSPITAL_Y[id]} 412,${SERVER_Y[id]} ${SERVER.x},${SERVER_Y[id]}`; }
const midY = (id) => (HOSPITAL_Y[id] + SERVER_Y[id]) / 2;

function mapSvg(data, entry, policyKey) {
  const mine = entry.policies[policyKey];
  const svg = h("svg", { class: "net-svg", viewBox: `0 0 ${VIEW.w} ${VIEW.h}`, role: "img",
    "aria-label": `Round ${entry.round}: ${mine.included.length} of 3 hospitals trained${mine.discarded ? ", round paused" : ""}` });
  for (const id of LINKS) {
    const state = mine.states[id], trained = mine.included.includes(id);
    svg.append(h("path", { class: `link ${KEY[state]} ${trained ? "flow" : "off"}`, d: linkPath(id) }));
  }
  for (const id of LINKS) {
    const y = HOSPITAL_Y[id], trained = mine.included.includes(id);
    svg.append(h("g", { class: `node ${trained ? "" : "dim"}` },
      h("rect", { x: 24, y: y - 31, width: 170, height: 62, rx: 14 }),
      h("text", { class: "node-title", x: 42, y: y - 4 }, `Hospital ${id}`),
      h("text", { class: "node-sub", x: 42, y: y + 15 }, trained ? "trained this round" : mine.discarded ? "round paused" : "set aside this round")));
  }
  svg.append(h("g", { class: `node ${mine.discarded ? "paused" : ""}` },
    h("rect", { x: SERVER.x, y: SERVER.y, width: SERVER.w, height: SERVER.h, rx: 16 }),
    h("text", { class: "node-title", x: SERVER.x + 70, y: SERVER.y + 70, "text-anchor": "middle" }, "Server"),
    h("text", { class: "node-sub", x: SERVER.x + 70, y: SERVER.y + 92, "text-anchor": "middle" }, mine.discarded ? "round paused" : `combining ${mine.included.length} of 3`),
    h("text", { class: "node-sub", x: SERVER.x + 70, y: SERVER.y + 110, "text-anchor": "middle" }, mine.discarded ? "nothing is aggregated" : "updates")));
  for (const id of LINKS) {
    const y = midY(id);
    svg.append(h("g", { class: "qlabel" },
      h("rect", { x: 349, y: y - 30, width: 92, height: 20, rx: 8 }),
      h("text", { x: 395, y: y - 16, "text-anchor": "middle" }, `error ${pct(entry.qber[id])}`)));
  }
  const target = data.inputs.link;
  if (target !== null) {
    const y = midY(target), above = target === "0", ey = above ? y - 64 : y + 46;
    svg.append(h("g", { class: `eve ${entry.eve_active ? "" : "quiet"}` },
      h("line", { class: "tap", x1: 395, y1: above ? ey + 16 : ey - 16, x2: 395, y2: y }),
      h("circle", { cx: 395, cy: ey, r: 16 }),
      h("text", { x: 395, y: ey + 4, "text-anchor": "middle" }, "Eve"),
      h("text", { class: "node-sub", x: 421, y: ey + 4 }, entry.eve_active ? "listening" : "quiet this round")));
  }
  return svg;
}

// ---- the policy cards ------------------------------------------------------------------------------------------------------------
const CELL = 10, STRIP_H = 3 * CELL;

function strip(data, policyKey, idx, onPick) {
  const n = data.rounds.length;
  const svg = h("svg", { class: "strip", viewBox: `0 0 ${n * CELL} ${STRIP_H}`, preserveAspectRatio: "none", role: "img",
    "aria-label": "One row per hospital, one column per round, coloured by link state; faded means not trained" });
  data.rounds.forEach((entry, t) => {
    const mine = entry.policies[policyKey];
    LINKS.forEach((id, row) => {
      svg.append(h("rect", { class: `cell ${KEY[mine.states[id]]} ${mine.included.includes(id) ? "" : "faded"}`, x: t * CELL + 0.6, y: row * CELL + 0.6, width: CELL - 1.2, height: CELL - 1.2, rx: 1.6 }));
    });
  });
  svg.append(h("rect", { class: "now", x: idx * CELL, y: 0, width: CELL, height: STRIP_H, rx: 1.5 }));
  svg.addEventListener("click", (event) => {
    const box = svg.getBoundingClientRect();
    if (box.width > 0) onPick(Math.min(n - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * n))));
  });
  return svg;
}

function policyCard(data, policy, idx, shown, onPick) {
  let trained = 0, paused = 0;
  for (let t = 0; t <= idx; t++) { const m = data.rounds[t].policies[policy.key]; trained += m.included.length; if (m.discarded) paused += 1; }
  return h("div", { class: `policy ${shown ? "shown" : ""}` },
    h("h4", {}, policy.name, h("span", { class: "tag" }, `baseline ${policy.baseline}`)),
    h("div", { class: "blurb" }, policy.blurb),
    strip(data, policy.key, idx, onPick),
    h("div", { class: "counts" },
      h("span", {}, "hospital-rounds trained so far ", h("b", {}, `${trained} of ${3 * (idx + 1)}`)),
      h("span", {}, "rounds paused ", h("b", {}, paused))));
}

// ---- the summary -----------------------------------------------------------------------------------------------------------------
const bar = (value, bad) => h("div", { class: `pbar ${bad ? "bad" : ""}` }, h("div", { class: "track" }, h("i", { style: { width: `${Math.min(100, value)}%` } })), h("b", {}, `${value.toFixed(1)}%`));

function takeaway(data) {
  const { link, alpha } = data.inputs, name = (k) => data.policies.find((p) => p.key === k).name, trained = (k) => data.summary[k].client_rounds_trained_pct;
  if (link === null || alpha === 0) return "With nobody listening, every policy trains every hospital in every round.";
  return `With Eve on Hospital ${link}, "${name("per_client")}" trained ${trained("per_client").toFixed(0)}% of hospital-rounds, ` +
    `"${name("global")}" ${trained("global").toFixed(0)}% and "${name("global_binary")}" ${trained("global_binary").toFixed(0)}%.`;
}

function summaryCard(data) {
  const rows = data.policies.map((p) => h("tr", {},
    h("td", { class: "name" }, p.name, h("small", {}, p.baseline)),
    h("td", {}, bar(data.summary[p.key].client_rounds_trained_pct, false)),
    h("td", {}, bar(data.summary[p.key].rounds_discarded_pct, true)),
    h("td", {}, bar(data.summary[p.key].lockdown_share_pct, true))));
  return h("div", { class: "card" },
    h("div", { class: "result-head" }, h("h3", { style: { margin: 0 } }, "Over many runs"), h("span", { class: "badge simulated" }, "SIMULATED")),
    h("p", { class: "section-sub", style: { marginTop: 0 } }, `The average of ${data.inputs.reps} simulated runs of ${data.inputs.rounds} rounds on the same channel readings. The map above replays the first run.`),
    h("table", { class: "sumtable" },
      h("thead", {}, h("tr", {}, h("th", {}, "Policy"), h("th", {}, "Hospital-rounds trained"), h("th", {}, "Rounds paused"), h("th", {}, "Link-rounds in LOCKDOWN"))),
      h("tbody", {}, ...rows)));
}

// ---- the page --------------------------------------------------------------------------------------------------------------------
export async function render(view) {
  const q = { link: "0", alpha: 0.6, kind: "static", rounds: 30, noise: 0.01, seed: 0, start: 10, end: 20 };
  const st = { data: null, idx: 0, policy: "per_client", playing: false, speed: 1 };
  let token = 0, debounce = 0, ticker = 0;

  const status = h("div", {});
  const roundLabel = h("div", { class: "round-label", "aria-live": "polite" }, "");
  const scrub = h("input", { type: "range", min: 1, max: 30, step: 1, value: 1, "aria-label": "Round" });
  const mapNote = h("p", { class: "map-note" }), missBox = h("div", {});
  const mapBox = h("div", {}), policiesBox = h("div", { class: "policies" }), summaryBox = h("div", { style: { marginTop: "1rem" } }), takeBox = h("div", {});
  const playBtn = h("button", { class: "btn small", type: "button" });
  const extras = h("div", { class: "controls", style: { gridColumn: "1 / -1" } });

  const stop = () => { st.playing = false; clearInterval(ticker); ticker = 0; paintPlay(); };
  const paintPlay = () => mount(playBtn, icon(st.playing ? "pause" : "play"), st.playing ? "Pause" : st.idx >= (st.data?.rounds.length ?? 1) - 1 ? "Replay" : "Play");
  const start = () => {
    if (!st.data) return;
    if (st.idx >= st.data.rounds.length - 1) st.idx = 0;
    st.playing = true; clearInterval(ticker);
    ticker = setInterval(() => { if (st.idx < st.data.rounds.length - 1) { st.idx += 1; draw(); } else stop(); }, 650 / st.speed);
    paintPlay(); draw();
  };

  function draw() {
    const data = st.data;
    if (!data) return;
    const entry = data.rounds[st.idx], n = data.rounds.length;
    scrub.max = n; scrub.value = st.idx + 1;
    roundLabel.textContent = `Round ${entry.round} of ${n}`;
    const pick = (t) => { stop(); st.idx = t; draw(); };
    mount(mapBox, mapSvg(data, entry, st.policy));
    mapNote.textContent = MAP_NOTE[st.policy];
    const link = data.inputs.link, mine = entry.policies[st.policy];
    mount(missBox, link !== null && entry.eve_active && mine.included.includes(link)
      ? h("div", { class: "callout" }, "Eve is listening in this round, but the sampled error rate came in under the line, so this policy still used the link. A reading is a small sample and can miss her.") : "");
    mount(policiesBox, ...data.policies.map((p) => policyCard(data, p, st.idx, p.key === st.policy, pick)));
    paintPlay();
  }

  async function load() {
    const mine = ++token;
    stop();
    mount(status, h("p", { class: "section-sub" }, "Running the simulation…"));
    const params = new URLSearchParams({ link: q.link, alpha: q.alpha, kind: q.kind, rounds: q.rounds, noise: q.noise, seed: q.seed, reps: 150 });
    if (q.kind === "step" || q.kind === "window") params.set("start", q.start);
    if (q.kind === "window") params.set("end", q.end);
    try {
      const data = await getJSON(`/api/network/run?${params}`, { timeout: 60000 });
      if (mine !== token) return;
      st.data = data; st.idx = 0;
      mount(status, "");
      mount(takeBox, h("div", { class: "takeaway" }, takeaway(data)));
      mount(summaryBox, summaryCard(data), h("p", { class: "honest" }, data.label, " ", ...data.notes.map((n) => `${n} `)));
      draw(); start();
    } catch (err) {
      if (mine === token) { st.data = null; mount(status, h("div", { class: "banner bad" }, `Could not run the simulation: ${err.message}`)); }
    }
  }
  const later = () => { clearTimeout(debounce); debounce = setTimeout(load, 200); };

  // controls
  const target = segmented({ label: "Where Eve is listening", options: TARGETS, value: q.link, onChange: (v) => { q.link = v; load(); } });
  const strength = slider({ id: "net-alpha", label: "How much Eve intercepts (alpha)", min: 0, max: 1, step: 0.05, value: q.alpha, format: (v) => v.toFixed(2), onChange: (v) => { q.alpha = v; later(); } });
  const pattern = segmented({ label: "When Eve listens", options: PATTERNS, value: q.kind, onChange: (v) => { q.kind = v; paintExtras(); load(); } });
  const rounds = slider({ id: "net-rounds", label: "Rounds", min: 10, max: 60, step: 5, value: q.rounds, format: String,
    onChange: (v) => { q.rounds = v; q.start = Math.min(q.start, v); q.end = Math.min(Math.max(q.end, q.start), v); paintExtras(); later(); } });
  const noise = slider({ id: "net-noise", label: "Background noise on every link", min: 0, max: 0.05, step: 0.005, value: q.noise, format: (v) => pct(v), onChange: (v) => { q.noise = v; later(); } });
  const seed = h("input", { id: "net-seed", type: "number", min: 0, max: 10000, value: q.seed });
  seed.addEventListener("change", () => { const v = Math.round(Number(seed.value)); q.seed = Number.isFinite(v) ? Math.min(10000, Math.max(0, v)) : 0; seed.value = q.seed; later(); });
  function paintExtras() {
    const parts = [];
    if (q.kind === "step" || q.kind === "window") parts.push(slider({ id: "net-start", label: "Eve starts at round", min: 1, max: q.rounds, step: 1, value: q.start, format: String,
      onChange: (v) => { q.start = v; q.end = Math.max(q.end, v); paintExtras(); later(); } }).el);
    if (q.kind === "window") parts.push(slider({ id: "net-end", label: "Eve stops after round", min: q.start, max: q.rounds, step: 1, value: Math.max(q.end, q.start), format: String,
      onChange: (v) => { q.end = v; later(); } }).el);
    mount(extras, ...parts);
    extras.style.display = parts.length ? "" : "none";
  }
  paintExtras();

  const policyTabs = segmented({ label: "Policy shown on the map", options: [["global_binary", "All or nothing"], ["global", "One state for everyone"], ["per_client", "Each hospital on its own"]], value: st.policy,
    onChange: (v) => { st.policy = v; draw(); } });
  const speedTabs = segmented({ label: "Playback speed", options: [["1", "1×"], ["2", "2×"], ["4", "4×"]], value: "1",
    onChange: (v) => { st.speed = Number(v); if (st.playing) start(); } });
  playBtn.addEventListener("click", () => { if (st.playing) stop(); else start(); });
  scrub.addEventListener("input", () => { stop(); st.idx = Number(scrub.value) - 1; draw(); });

  mount(view,
    h("h2", { class: "section", style: { marginTop: 0 } }, "Live network"),
    h("p", { class: "section-sub" }, "Three hospitals each send what they have learned to one server; their raw images never leave the building. Put an eavesdropper on a link and watch how each way of reacting copes."),
    h("div", { class: "card" },
      h("div", { class: "net-controls" },
        h("div", { class: "ctl-block" }, h("span", { class: "cap" }, "Where is Eve listening?"), target.el),
        strength.el,
        h("div", { class: "ctl-block" }, h("span", { class: "cap" }, "When does she listen?"), pattern.el),
        extras),
      h("details", { class: "more" }, h("summary", {}, "More settings"),
        h("div", { class: "controls" }, rounds.el, noise.el, h("div", { class: "ctl" }, h("label", { for: "net-seed" }, "Random seed"), seed)))),
    status, takeBox,
    h("div", { class: "playbar" }, playBtn, scrub, roundLabel, speedTabs.el),
    h("div", { class: "stage" },
      h("div", { class: "card" },
        h("div", { class: "result-head" }, h("span", { class: "what" }, "Policy shown on the map"), policyTabs.el),
        mapNote, mapBox, missBox,
        h("div", { class: "key" }, h("span", {}, h("i", { class: "SECURE" }), "SECURE: error rate under 5%"), h("span", {}, h("i", { class: "CAUTION" }), "CAUTION: 5% to 11%"), h("span", {}, h("i", { class: "LOCKDOWN" }), "LOCKDOWN: 11% or more"),
          h("span", {}, "moving dashes: this hospital's update was used"))),
      policiesBox),
    summaryBox);
  await load();
  return () => { token += 1; clearTimeout(debounce); stop(); };
}
