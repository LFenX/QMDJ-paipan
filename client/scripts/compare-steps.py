"""用固定随机种子抽取 2000 个北京时间，同时核对 200 个自定义规则组合。"""

import datetime as dt
import json
import os
from pathlib import Path
import random
import subprocess
import sys
import tempfile

CLIENT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(CLIENT.parent / "python"))
import qmdj_steps as reference


def variants(rng):
    rules = reference.default_rules()
    changes = {name: rng.sample(rules[name], len(rules[name]))
               for name in ("yiqi", "ring", "stars", "doors", "gods")}
    changes.update(
        lodge=rng.choice(rules["ring"]), ju=rng.randint(1, 9),
        lead_palace=rng.randint(1, 9), target_palace=rng.randint(1, 9),
        zhishi_palace=rng.choice(rules["ring"]), day_change_hour=23,
        dun=rng.choice(("阴遁", "阳遁")),
    )
    return changes


def samples():
    rng = random.Random(20261220)
    start = dt.datetime(1900, 2, 1)
    minutes = (dt.datetime(2101, 1, 1) - start).days * 1440
    for i, offset in enumerate(rng.sample(range(minutes), 2000)):
        t = start + dt.timedelta(minutes=offset)
        values = dict(year=t.year, month=t.month, day=t.day, hour=t.hour, minute=t.minute)
        yield values
        if i % 10 == 0:
            yield dict(values, rules=variants(rng))


def main():
    build = CLIENT / "build"
    build.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=build) as directory:
        path = Path(directory) / "steps.jsonl"
        with path.open("w", encoding="utf-8") as out:
            for values in samples():
                sample = dict(request=dict(type="solar", **values), status=200,
                              body=reference.detail("solar", **values))
                out.write(json.dumps(sample, ensure_ascii=False, separators=(",", ":")) + "\n")
        subprocess.run(
            ["go", "test", "-count=1", "-run", "^TestPythonReference$", "./internal/steps"],
            cwd=CLIENT, check=True, env=dict(os.environ, CGO_ENABLED="0", QMDJ_STEPS_REFERENCE=str(path)),
        )
    print("2000 standard charts and 200 rule overrides matched")


if __name__ == "__main__":
    main()
