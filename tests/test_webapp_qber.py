"""
The QBER Explorer page of the demo web app: its data functions (`api.qber_run`, `api.qber_sweep`) and their two routes.

The page runs the fast NumPy BB84 backend on every slider change, so the tests check three things: the numbers follow the physics
the library documents (QBER = e + (1 - 2e) * alpha / 4), bad input is refused with a clear message instead of a trace, and the
page's data layer never pulls in Qiskit (a slow import that would make the first slider move hang for seconds).
"""

import http.client
import json
import math
import subprocess
import sys
import threading

import pytest

from evefl.webapp import api, server

# ---- one exchange ---------------------------------------------------------------------------------------------------

def test_without_eve_the_error_rate_is_zero_and_the_link_is_secure():
    result = api.qber_run(n_qubits=1024, alpha=0.0, noise=0.0, seed=42)
    assert result["qber"] == 0.0 and result["expected_qber"] == 0.0
    assert result["state"] == "SECURE" and result["kind"] == "simulated"
    assert result["n_intercepted"] == 0


def test_full_interception_gives_about_a_quarter_and_locks_the_link_down():
    result = api.qber_run(n_qubits=4096, alpha=1.0, noise=0.0, seed=7)
    assert result["expected_qber"] == pytest.approx(0.25)
    assert abs(result["qber"] - 0.25) < 0.08            # about 4 standard deviations at this sample size
    assert result["state"] == "LOCKDOWN"
    assert result["n_intercepted"] == result["n_qubits_sent"]


def test_channel_noise_adds_to_the_expected_error_rate():
    result = api.qber_run(n_qubits=1024, alpha=0.4, noise=0.02, seed=1)
    assert result["expected_qber"] == pytest.approx(0.02 + (1 - 2 * 0.02) * 0.4 / 4)


def test_the_same_inputs_give_the_same_result_and_a_new_seed_changes_it():
    first = api.qber_run(n_qubits=512, alpha=0.5, noise=0.0, seed=3)
    assert api.qber_run(n_qubits=512, alpha=0.5, noise=0.0, seed=3) == first
    assert api.qber_run(n_qubits=512, alpha=0.5, noise=0.0, seed=4) != first


def test_the_result_reports_the_sample_the_estimate_came_from_and_the_fixed_thresholds():
    result = api.qber_run(n_qubits=1024, alpha=0.6, noise=0.0, seed=5)
    assert result["qber"] == pytest.approx(result["sample_errors"] / result["sample_size"])
    assert 0 < result["sample_size"] <= result["n_sifted"] <= result["n_qubits_sent"] == 1024
    assert result["thresholds"] == {"secure_max": 0.05, "caution_max": 0.11}


def test_the_result_is_json_safe_and_labels_the_simulator_only_truth():
    result = api.qber_run(n_qubits=256, alpha=0.3, noise=0.0, seed=9)
    json.dumps(result, allow_nan=False)
    assert "sim_only_true_qber" in result            # shown on the page as visible to the simulator only, never to the controller


@pytest.mark.parametrize("kwargs", [
    {"n_qubits": 10}, {"n_qubits": 100000}, {"n_qubits": 100.5}, {"n_qubits": True}, {"n_qubits": math.nan}, {"seed": math.inf},
    {"alpha": -0.1}, {"alpha": 1.5}, {"alpha": math.nan}, {"alpha": math.inf},
    {"noise": -0.01}, {"noise": 0.9}, {"seed": -1}, {"seed": 10 ** 9}, {"seed": 1.5},
])
def test_out_of_range_input_is_refused_with_a_message(kwargs):
    with pytest.raises(api.InputError) as caught:
        api.qber_run(**kwargs)
    assert str(caught.value)


# ---- the sweep ------------------------------------------------------------------------------------------------------

def test_the_sweep_covers_zero_to_one_and_follows_alpha_over_four():
    sweep = api.qber_sweep(n_qubits=2048, noise=0.0, seed=123, points=21)
    points = sweep["points"]
    assert len(points) == 21 and points[0]["alpha"] == 0.0 and points[-1]["alpha"] == 1.0
    assert [p["alpha"] for p in points] == sorted(p["alpha"] for p in points)
    assert all(p["expected_qber"] == pytest.approx(p["alpha"] / 4) for p in points)
    assert points[0]["qber"] == 0.0 and points[-1]["qber"] > 0.15
    assert sweep["kind"] == "simulated" and sweep["thresholds"] == {"secure_max": 0.05, "caution_max": 0.11}
    json.dumps(sweep, allow_nan=False)


def test_the_sweep_is_reproducible():
    assert api.qber_sweep(n_qubits=512, noise=0.0, seed=5, points=11) == api.qber_sweep(n_qubits=512, noise=0.0, seed=5, points=11)


@pytest.mark.parametrize("kwargs", [{"points": 1}, {"points": 500}, {"n_qubits": 5}, {"noise": 0.7}])
def test_the_sweep_refuses_bad_input(kwargs):
    with pytest.raises(api.InputError):
        api.qber_sweep(**kwargs)


def test_the_explorer_data_layer_does_not_import_qiskit():
    code = ("import sys; from evefl.webapp import api; api.qber_run(); api.qber_sweep(points=5); "
            "sys.exit(1 if 'qiskit' in sys.modules else 0)")
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr


# ---- the routes -----------------------------------------------------------------------------------------------------

@pytest.fixture(scope="module")
def running(tmp_path_factory):
    httpd = server.make_server(port=0, checkpoint_dir=tmp_path_factory.mktemp("no_checkpoints"))
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield httpd
    httpd.shutdown()
    httpd.server_close()


def _get(httpd, path):
    host, port = httpd.server_address[:2]
    conn = http.client.HTTPConnection(host, port, timeout=60)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        return response.status, response.getheader("Content-Type"), response.read()
    finally:
        conn.close()


def test_the_run_route_returns_one_exchange(running):
    status, content_type, body = _get(running, "/api/qber/run?n=512&alpha=0.5&noise=0&seed=11")
    assert status == 200 and content_type.startswith("application/json")
    assert json.loads(body) == api.qber_run(n_qubits=512, alpha=0.5, noise=0.0, seed=11)


def test_the_run_route_uses_defaults_when_no_query_is_given(running):
    status, _, body = _get(running, "/api/qber/run")
    assert status == 200 and json.loads(body)["inputs"]["n_qubits"] == 1024


def test_the_sweep_route_returns_the_points(running):
    status, _, body = _get(running, "/api/qber/sweep?n=512&noise=0&seed=2&points=11")
    assert status == 200 and len(json.loads(body)["points"]) == 11


@pytest.mark.parametrize("query", ["alpha=2", "alpha=abc", "n=12.5", "seed=-3", "noise=nan", "n=99999"])
def test_a_bad_query_is_a_400_with_a_message_and_no_stack_trace(running, query):
    status, content_type, body = _get(running, f"/api/qber/run?{query}")
    assert status == 400 and content_type.startswith("application/json")
    assert json.loads(body)["error"] and "Traceback" not in body.decode()
