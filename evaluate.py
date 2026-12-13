"""Compare the exported policy with v1 using paired seeds and seats."""
import argparse
import json
from pathlib import Path
import subprocess
from statistics import mean

ROOT = Path(__file__).resolve().parent


def benchmark(agent, start, count, mode="test"):
    cmd = ["node", str(ROOT/"engine/benchmark.js"), str(agent), str(start), str(count), mode]
    return json.loads(subprocess.check_output(cmd))


def summary(rows, key):
    s = [r[key] for r in rows]
    out = {k: round(mean(x[k] for x in s), 6) for k in ("win","rank","points","kills","stars","lives")}
    out.update({k: sum(x[k] for x in s) for k in ("calls","faults","rejected")})
    return dict(games=len(rows), **out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--agent", type=Path, default=ROOT/"agent.js")
    parser.add_argument("--start", type=int, default=950000)
    parser.add_argument("--games", type=int, default=256, help="per suite")
    parser.add_argument("--out", type=Path, default=ROOT/"results")
    args = parser.parse_args()
    rows = benchmark(args.agent, args.start, args.games)
    result = {}
    for name in ("clones","mixed","independent","overall"):
        group = [r for r in rows if r["name"]==name or name=="overall"]
        result[name] = {k: summary(group, k) for k in ("previous","deep")}
        print(name, result[name])
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out/"evaluation.json").write_text(json.dumps(result,indent=2)+"\n")
    (args.out/"matches.jsonl").write_text("".join(json.dumps(r)+"\n" for r in rows))
