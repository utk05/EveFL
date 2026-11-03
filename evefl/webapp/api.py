"""
The data behind the demonstration web app, as plain functions that return JSON-ready dictionaries.

Nothing here touches HTTP, so each function is tested directly. Numbers come from the recorded files or from running the library; a
value that is not a finite number becomes `None` (JSON has no NaN). QBER values are fractions in [0, 1].
"""

from __future__ import annotations

import dataclasses
import math
from pathlib import Path
from typing import Any, Dict, Iterator, Optional, Tuple

import numpy as np

from evefl import selfcheck, showcase
from evefl.orchestration.state_machine import StateController, StateThresholds
from evefl.quantum.base import ChannelModel
from evefl.quantum.bb84_numpy import BB84NumpyProtocol

TAGLINE = ("Hospitals train a chest X-ray AI together without sharing a single image. A simulated quantum link watches each "
           "hospital's connection, and a controller decides, round by round, whose update can be trusted.")


def to_jsonable(value: Any) -> Any:
    """Make `value` safe for `json.dumps(..., allow_nan=False)`: NaN and infinity become None, NumPy values become Python values."""
    if isinstance(value, dict):
        return {str(k): to_jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [to_jsonable(v) for v in value]
    if isinstance(value, np.ndarray):
        return to_jsonable(value.tolist())
    if isinstance(value, np.generic):
        return to_jsonable(value.item())
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, Path):
        return str(value)
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return to_jsonable(dataclasses.asdict(value))
    return value


def summary(root: Optional[Path] = None) -> Dict[str, Any]:
    """The home page: the headline numbers (each with a label and a source file) and the controller's fixed thresholds."""
    thresholds = StateThresholds()
    return to_jsonable({
        "title": "EveFL",
        "tagline": TAGLINE,
        "headline": showcase.headline_numbers(root),
        "thresholds": {"secure_max": thresholds.secure_max, "caution_max": thresholds.caution_max},
    })


def check_plan(checkpoint_dir: Optional[Path] = None) -> Dict[str, Any]:
    """The checks that a live run will perform, so the page can show the queue before the first result arrives."""
    return {"checks": [{"name": c.name, "title": c.title, "what": c.what, "kind": c.kind}
                       for c in selfcheck.selected_checks(checkpoint_dir=checkpoint_dir)]}


def check_events(checkpoint_dir: Optional[Path] = None) -> Iterator[Tuple[str, Dict[str, Any]]]:
    """Run the live checks one at a time: ("result", {...}) for each, then ("done", summary)."""
    results = []
    for result in selfcheck.iter_checks(checkpoint_dir=checkpoint_dir):
        results.append(result)
        yield "result", to_jsonable(result)
    yield "done", to_jsonable(selfcheck.summarise(results))


# ---- BB84 / QBER Explorer -----------------------------------------------------------------------------------------------
# The page calls these on every slider change, so they use the fast exact NumPy backend (never Qiskit: its import alone takes
# seconds). Limits are enforced here, not only in the page, because the page is not the only possible caller.

class InputError(ValueError):
    """A request value is missing, not a number, or outside the range the demo allows. The message is safe to show."""


QBER_LIMITS = {"n_qubits": (64, 4096), "alpha": (0.0, 1.0), "noise": (0.0, 0.2), "seed": (0, 99999), "points": (2, 41)}


def _checked(name: str, value: Any, *, integer: bool = False, limits: Optional[Dict[str, Tuple[float, float]]] = None) -> Any:
    low, high = (limits or QBER_LIMITS)[name]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputError(f"{name} must be a number")
    if not math.isfinite(value) or not low <= value <= high:
        raise InputError(f"{name} must be between {low} and {high}")
    if integer and float(value) != int(value):
        raise InputError(f"{name} must be a whole number")
    return int(value) if integer else float(value)


def _thresholds() -> Dict[str, float]:
    thresholds = StateThresholds()
    return {"secure_max": thresholds.secure_max, "caution_max": thresholds.caution_max}


def qber_run(n_qubits: Any = 1024, alpha: Any = 0.0, noise: Any = 0.0, seed: Any = 42) -> Dict[str, Any]:
    """One simulated BB84 exchange with Eve intercepting each qubit with probability `alpha` and a bit-flip channel `noise`.

    `qber` is the sampled estimate, the only value the controller may use. `sim_only_true_qber` is what only a simulator can
    see; the page shows it apart and says so.
    """
    n = _checked("n_qubits", n_qubits, integer=True)
    a, e, s = _checked("alpha", alpha), _checked("noise", noise), _checked("seed", seed, integer=True)
    channel = ChannelModel(intercept_probability=a, bit_flip_probability=e)
    result = BB84NumpyProtocol(seed=s).run_exchange(n, channel=channel)
    meta = result.metadata
    return to_jsonable({
        "kind": "simulated",
        "inputs": {"n_qubits": n, "alpha": a, "noise": e, "seed": s},
        "qber": result.qber,
        "expected_qber": channel.expected_qber,
        "state": StateController().classify(result.qber).value,
        "n_qubits_sent": result.n_qubits_sent,
        "n_sifted": result.n_sifted,
        "sample_size": meta["qber_sample_size"],
        "sample_errors": meta["qber_sample_errors"],
        "n_intercepted": meta["n_intercepted"],
        "sim_only_true_qber": meta["sim_only_true_qber"],
        "thresholds": _thresholds(),
    })


def qber_sweep(n_qubits: Any = 512, noise: Any = 0.0, seed: Any = 123, points: Any = 21) -> Dict[str, Any]:
    """QBER for `points` values of Eve's interception probability from 0 to 1, each with its own seed (seed + index)."""
    n, e = _checked("n_qubits", n_qubits, integer=True), _checked("noise", noise)
    s, count = _checked("seed", seed, integer=True), _checked("points", points, integer=True)
    rows = []
    for i in range(count):
        alpha = i / (count - 1)
        channel = ChannelModel(intercept_probability=alpha, bit_flip_probability=e)
        result = BB84NumpyProtocol(seed=s + i).run_exchange(n, channel=channel)
        rows.append({"alpha": alpha, "qber": result.qber, "expected_qber": channel.expected_qber})
    return to_jsonable({"kind": "simulated", "inputs": {"n_qubits": n, "noise": e, "seed": s, "points": count},
                        "points": rows, "thresholds": _thresholds()})


# ---- Live network ---------------------------------------------------------------------------------------------------------
# The real attack lab (`evefl.attack_lab`): per-link QBER trajectories from the exact count-level model, fed to the real policy
# classes. Counts rounds and client-rounds only; it trains no model, so it says nothing about accuracy.

NETWORK_LIMITS = {"alpha": (0.0, 1.0), "noise": (0.0, 0.05), "rounds": (10, 100), "reps": (20, 400), "seed": (0, 10000),
                  "start": (1, 100), "end": (1, 100), "probability": (0.05, 1.0)}
NETWORK_LINKS = ("0", "1", "2")
NETWORK_POLICIES = [
    {"key": "global_binary", "name": "All or nothing", "baseline": "B2",
     "blurb": "Pauses the whole round as soon as any link reaches 11%."},
    {"key": "global", "name": "One state for everyone", "baseline": "B3",
     "blurb": "Three states for the whole system at once: normal, careful, stopped."},
    {"key": "per_client", "name": "Each hospital on its own", "baseline": "B4",
     "blurb": "Sets aside only the tapped link; the other hospitals keep training."},
]


def _link(value: Any) -> Optional[str]:
    if value is None or str(value).lower() == "none":
        return None
    if str(value) not in NETWORK_LINKS:
        raise InputError("link must be none, 0, 1 or 2")
    return str(value)


def network_run(link: Any = "0", alpha: Any = 0.6, kind: Any = "static", rounds: Any = 30, noise: Any = 0.01, seed: Any = 0,
                reps: Any = 150, start: Any = None, end: Any = None, probability: Any = 0.3) -> Dict[str, Any]:
    """Eve on one link (or none) and the three round policies reacting to the same simulated channels, round by round.

    `rounds[i]` holds that round's QBER on every link (shared by the three policies) and, per policy, each link's state, which
    hospitals were trained and whether the whole round was discarded. `summary` is the mean over `reps` simulated runs.
    """
    from evefl import attack_lab as lab  # imported here: pandas is slow to load and other pages do not need it
    from evefl.fl.channels import ATTACK_KINDS

    attacked = _link(link)
    a = _checked("alpha", alpha, limits=NETWORK_LIMITS)
    e = _checked("noise", noise, limits=NETWORK_LIMITS)
    n = _checked("rounds", rounds, integer=True, limits=NETWORK_LIMITS)
    r = _checked("reps", reps, integer=True, limits=NETWORK_LIMITS)
    s = _checked("seed", seed, integer=True, limits=NETWORK_LIMITS)
    p = _checked("probability", probability, limits=NETWORK_LIMITS)
    if kind not in ATTACK_KINDS:
        raise InputError(f"kind must be one of {', '.join(ATTACK_KINDS)}")
    first = n // 3 + 1 if start is None else _checked("start", start, integer=True, limits=NETWORK_LIMITS)
    last = 2 * n // 3 if end is None else _checked("end", end, integer=True, limits=NETWORK_LIMITS)
    if kind in ("step", "window") and not 1 <= first <= n:
        raise InputError(f"start must be between 1 and the number of rounds ({n})")
    if kind == "window" and not first <= last <= n:
        raise InputError(f"end must be between start ({first}) and the number of rounds ({n})")

    settings = lab.LabSettings(attacked_link=attacked, alpha=a, attack_kind=kind, attack_start=first, attack_end=last,
                               attack_probability=p, noise=e, rounds=n, reps=r, seed=s)
    result = lab.run_lab(settings)
    modes = list(settings.modes)
    attack = lab.plan_for(settings, 0).attacks.get(attacked) if attacked is not None else None     # the trace is simulated run 0
    by_round: Dict[int, Dict[str, Any]] = {}
    for mode in modes:
        for row in result.trace[mode].to_dict(orient="records"):
            rnd, link_id = int(row["round"]), str(row["link"])
            entry = by_round.setdefault(rnd, {
                "round": rnd, "qber": {}, "policies": {},
                "eve_active": bool(attack is not None and attack.alpha > 0 and attacked is not None and attack.active(rnd, attacked)),
            })
            if mode == modes[0]:
                entry["qber"][link_id] = float(row["qber"])
            policy = entry["policies"].setdefault(mode, {"states": {}, "included": [], "discarded": bool(row["discarded"])})
            policy["states"][link_id] = str(row["state"])
            if row["included"]:
                policy["included"].append(link_id)
    return to_jsonable({
        "kind": "simulated",
        "label": lab.LABEL,
        "inputs": {"link": attacked, "alpha": a, "attack_kind": kind, "rounds": n, "noise": e, "seed": s, "reps": r,
                   "start": first, "end": last, "probability": p},
        "links": list(settings.links),
        "thresholds": _thresholds(),
        "policies": NETWORK_POLICIES,
        "summary": result.summary.to_dict(orient="index"),
        "rounds": [by_round[k] for k in sorted(by_round)],
        "notes": result.notes,
    })
