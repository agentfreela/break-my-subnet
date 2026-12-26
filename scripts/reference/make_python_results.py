import inspect
import json
import pathlib
import sys
import warnings

import numpy as np

HERE = pathlib.Path(__file__).parent
TARGET = HERE.parents[1] / "test" / "fixtures" / "python-results.json"
sys.path.insert(0, str(HERE))
import snippets

warnings.filterwarnings("ignore")
WHOLE = {"copies", "age", "uids"}


def measurements(seed, miners=9):
    random = np.random.default_rng(seed)
    return {
        "quality": np.round(random.uniform(0.05, 0.98, miners), 4),
        "latency": np.round(random.uniform(0.2, 4.0, miners), 4),
        "volume": np.round(random.uniform(200, 2500, miners), 1),
        "copies": random.integers(1, 4, miners),
        "previous": np.round(random.uniform(0, 1, miners), 4),
    }


def run(function, data):
    names = list(inspect.signature(function).parameters)
    single = any(p.annotation in (float, int) for p in inspect.signature(function).parameters.values())
    try:
        if single:
            result = [function(*(data[name][i].item() for name in names)) for i in range(len(data["quality"]))]
        else:
            result = function(*(data[name].copy() for name in names))
        return {"scores": [float(value) if np.isfinite(value) else str(float(value)) for value in result]}
    except (ZeroDivisionError, ValueError, IndexError) as error:
        return {"error": type(error).__name__}


rows = [measurements(seed) for seed in (1, 2, 3)]
functions = [f for _, f in inspect.getmembers(snippets, inspect.isfunction) if f.__module__ == "snippets"]
functions.sort(key=lambda f: f.__code__.co_firstlineno)
output = {
    "python": sys.version.split()[0],
    "numpy": np.__version__,
    "inputs": [{name: values.tolist() for name, values in row.items()} for row in rows],
    "rules": [
        {"name": f.__name__, "source": inspect.getsource(f), "results": [run(f, row) for row in rows]} for f in functions
    ],
}
TARGET.write_text(json.dumps(output, indent=1) + "\n")
print(len(functions), "rules,", output["python"], output["numpy"])
