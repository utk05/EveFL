// Small form controls shared by the demo pages. Built with h() only. `onChange` fires when the user finishes a move (release, key press, click).
import { h } from "./dom.js";

// A labelled range slider with a live value readout. `format` turns the number into the text shown next to the label.
export function slider({ id, label, min, max, step, value, format = String, onChange }) {
  const out = h("output", { for: id }, format(value));
  const input = h("input", { id, type: "range", min, max, step, value });
  input.addEventListener("input", () => { out.textContent = format(Number(input.value)); });
  input.addEventListener("change", () => onChange(Number(input.value)));
  const set = (v) => { input.value = v; out.textContent = format(Number(input.value)); };
  return { el: h("div", { class: "ctl" }, h("label", { for: id }, label, out), input), input, set };
}

// A row of exclusive buttons. `options` is [[value, text], ...].
export function segmented({ label, options, value, onChange }) {
  const group = h("div", { class: "seg", role: "group", "aria-label": label });
  const buttons = new Map();
  const set = (v) => { for (const [key, button] of buttons) button.setAttribute("aria-pressed", String(key === v)); };
  for (const [key, text] of options) {
    const button = h("button", { type: "button", "aria-pressed": String(key === value), onclick: () => { set(key); onChange(key); } }, text);
    buttons.set(key, button);
    group.append(button);
  }
  return { el: group, set };
}
