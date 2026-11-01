"""
The Live network page of the demo web app: `api.network_run` and its route.

The page replays one simulated run round by round: three hospital links, Eve on one of them, and the three round policies reacting to
the same channel readings. The data comes from the real attack lab (`evefl.attack_lab`), so the tests check the shape the page relies
on and the behaviours the demo claims (a clean network trains every round, the per-client policy keeps training the clean hospitals,
the all-or-nothing policy stops the whole round), plus input refusal and the fact that this is labelled simulated.
"""

import http.client
import json
import subprocess
import sys
import threading

import pytest

from evefl.webapp import api, server

POLICIES = ["global_binary", "global", "per_client"]


def _run(**overrides):
    arguments = {"link": "0", "alpha": 0.6, "kind": "static", "rounds": 20, "noise": 0.01, "seed": 0, "reps": 60}
    arguments.update(overrides)
    return api.network_run(**arguments)


def test_the_run_has_the_shape_the_page_plays_back():
    result = _run()
    assert result["kind"] == "simulated" and "not accuracy" in result["label"].lower()
    assert result["links"] == ["0", "1", "2"] and len(result["rounds"]) == 20
    assert [p["key"] for p in result["policies"]] == POLICIES and all(p["name"] and p["blurb"] for p in result["policies"])
    first = result["rounds"][0]
    assert first["round"] == 1 and set(first["qber"]) == {"0", "1", "2"}
    for key in POLICIES:
        entry = first["policies"][key]
        assert set(entry["states"]) == {"0", "1", "2"} and isinstance(entry["included"], list) and isinstance(entry["discarded"], bool)
        assert set(result["summary"][key]) >= {"client_rounds_trained_pct", "rounds_discarded_pct", "lockdown_share_pct"}
    json.dumps(result, allow_nan=False)


def test_a_clean_network_trains_every_hospital_in_every_round_under_every_policy():
    result = _run(link="none", alpha=0.0)
    for entry in result["rounds"]:
        for key in POLICIES:
            assert sorted(entry["policies"][key]["included"]) == ["0", "1", "2"] and not entry["policies"][key]["discarded"]
    for key in POLICIES:
        assert result["summary"][key]["client_rounds_trained_pct"] == pytest.approx(100.0)
    assert result["summary"]["per_client"]["attacked_client_rounds_trained"] is None      # no attacked link: not a number, not NaN


def test_with_eve_on_one_link_the_per_client_policy_keeps_the_clean_hospitals_training():
    result = _run(link="0", alpha=0.6)
    per_client, binary = result["summary"]["per_client"], result["summary"]["global_binary"]
    assert per_client["client_rounds_trained_pct"] > 55 and binary["client_rounds_trained_pct"] < 20
    assert binary["rounds_discarded_pct"] > 80 and per_client["rounds_discarded_pct"] == 0
    for entry in result["rounds"]:
        mine = entry["policies"]["per_client"]
        assert "1" in mine["included"] and "2" in mine["included"] and mine["states"]["1"] == "SECURE"
        if mine["states"]["0"] == "LOCKDOWN":
            assert "0" not in mine["included"]


def test_a_discarded_round_trains_nobody():
    for entry in _run(link="0", alpha=0.8)["rounds"]:
        for key in POLICIES:
            if entry["policies"][key]["discarded"]:
                assert entry["policies"][key]["included"] == []


def test_the_policies_are_compared_on_the_same_channel_readings():
    result = _run(link="1", alpha=0.5)
    assert all(0.0 <= entry["qber"]["1"] <= 1.0 for entry in result["rounds"])
    assert max(entry["qber"]["1"] for entry in result["rounds"]) > max(entry["qber"]["0"] for entry in result["rounds"])


def test_a_window_attack_is_only_active_between_its_rounds():
    result = _run(link="0", alpha=0.9, kind="window", rounds=20, start=8, end=12, noise=0.0)
    quiet = [e["qber"]["0"] for e in result["rounds"] if e["round"] < 8 or e["round"] > 12]
    attacked = [e["qber"]["0"] for e in result["rounds"] if 8 <= e["round"] <= 12]
    assert max(quiet) < 0.05 and min(attacked) > 0.11


def test_each_round_says_whether_eve_was_listening():
    window = _run(link="0", alpha=0.9, kind="window", rounds=20, start=8, end=12, noise=0.0)
    assert [e["round"] for e in window["rounds"] if e["eve_active"]] == [8, 9, 10, 11, 12]
    assert all(e["eve_active"] for e in _run(link="2", alpha=0.5, kind="static")["rounds"])
    assert not any(e["eve_active"] for e in _run(link="none", alpha=0.0)["rounds"])
    assert not any(e["eve_active"] for e in _run(link="1", alpha=0.0)["rounds"])           # an attacker with no intercepts is not listening
    step = _run(link="1", alpha=0.7, kind="step", rounds=12, start=5)
    assert [e["round"] for e in step["rounds"] if e["eve_active"]] == list(range(5, 13))


def test_the_same_inputs_give_the_same_run():
    assert _run(seed=3) == _run(seed=3)


@pytest.mark.parametrize("kwargs", [
    {"alpha": 1.5}, {"alpha": -0.2}, {"rounds": 3}, {"rounds": 500}, {"reps": 5}, {"reps": 5000}, {"noise": 0.3}, {"seed": -1},
    {"kind": "bogus"}, {"link": "7"}, {"kind": "window", "start": 15, "end": 10}, {"kind": "step", "start": 99, "rounds": 20},
    {"kind": "intermittent", "probability": 0.0},
])
def test_bad_input_is_refused_with_a_message(kwargs):
    with pytest.raises(api.InputError) as caught:
        _run(**kwargs)
    assert str(caught.value)


def test_the_data_layer_does_not_import_qiskit():
    code = "import sys; from evefl.webapp import api; api.network_run(rounds=10, reps=20); sys.exit(1 if 'qiskit' in sys.modules else 0)"
    done = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, timeout=180)
    assert done.returncode == 0, done.stderr


# ---- the route ------------------------------------------------------------------------------------------------------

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
    conn = http.client.HTTPConnection(host, port, timeout=120)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        return response.status, response.getheader("Content-Type"), response.read()
    finally:
        conn.close()


def test_the_route_returns_the_same_run_as_the_data_function(running):
    status, content_type, body = _get(running, "/api/network/run?link=2&alpha=0.5&kind=static&rounds=12&reps=40&noise=0.01&seed=1")
    assert status == 200 and content_type.startswith("application/json")
    assert json.loads(body) == json.loads(json.dumps(api.network_run(link="2", alpha=0.5, kind="static", rounds=12, reps=40, noise=0.01, seed=1)))


def test_the_route_accepts_no_attack_and_uses_defaults(running):
    status, _, body = _get(running, "/api/network/run?link=none&rounds=10&reps=30")
    assert status == 200 and json.loads(body)["inputs"]["link"] is None


@pytest.mark.parametrize("query", ["alpha=9", "alpha=abc", "rounds=2.5", "kind=bogus", "link=7", "reps=100000"])
def test_a_bad_query_is_a_400_with_a_message_and_no_stack_trace(running, query):
    status, content_type, body = _get(running, f"/api/network/run?{query}")
    assert status == 400 and content_type.startswith("application/json")
    assert json.loads(body)["error"] and "Traceback" not in body.decode()
