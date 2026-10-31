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


def _checked(name: str, value: Any, *, integer: bool = False) -> Any:
    low, high = QBER_LIMITS[name]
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
