import json
import pathlib
import sys

import numpy as np

TARGET = pathlib.Path(__file__).parents[2] / "test" / "fixtures" / "patched-results.json"
INPUTS = {
    "quality": [0.05, 0.42, 0.55, 0.61, 0.78, 0.93, 0.97],
    "latency": [0.2, 0.4, 0.9, 1.3, 2.1, 2.8, 3.9],
    "volume": [5200.0, 300.0, 900.0, 1100.0, 1200.0, 1450.0, 2100.0],
    "copies": [16, 1, 1, 2, 2, 1, 3],
}


def run(case):
    scope = {}
    exec(case["source"], scope)
    names = case["params"]
    if case["base"] == "numbers":
        rows = zip(*(INPUTS[name] for name in names))
        result = [scope["score"](*row) for row in rows]
    elif case["base"] == "lists":
        result = scope["score"](*(list(INPUTS[name]) for name in names))
    else:
        result = scope["score"](*(np.array(INPUTS[name]) for name in names))
    return [float(value) for value in result]


cases = json.loads(TARGET.read_text())["cases"]
output = {
    "python": sys.version.split()[0],
    "numpy": np.__version__,
    "inputs": INPUTS,
    "cases": [{**case, "scores": run(case)} for case in cases],
}
TARGET.write_text(json.dumps(output, indent=1) + "\n")
print(len(cases), "patched rules,", output["python"], output["numpy"])
