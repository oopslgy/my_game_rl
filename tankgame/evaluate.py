"""Paired, seat-matched benchmarks of the exported JS and the frozen V2 agent."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
from statistics import mean, stdev

ROOT = Path(__file__).resolve().parent


def benchmark(agent, start, count, mode="test"):
    cmd = ["node", str(ROOT/"engine/benchmark.js"), str(agent), str(start), str(count), mode]
    return json.loads(subprocess.check_output(cmd))


def summary(rows, key):
    s = [r[key] for r in rows]
    out = {k: round(mean(x[k] for x in s), 6) for k in ("win","rank","points","kills","stars","lives")}
    out.update({k: sum(x[k] for x in s) for k in ("calls","faults","rejected","rejectedGun","skillUses","fire","bomb")})
    return dict(games=len(rows), **out, skills=dict(Counter(x["skill"] for x in s)))


def compare(rows):
    result = {k: summary(rows, k) for k in ("previous", "deep")}
    delta = [r["deep"]["win"]-r["previous"]["win"] for r in rows]
    result["paired_win_change"] = round(mean(delta), 6)
    if len(rows)>1:
        offset = 1.96*stdev(delta)/len(delta)**.5
        result["approx_ci95"] = [round(mean(delta)+x, 6) for x in (-offset,offset)]
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--agent", type=Path, default=ROOT/"agent.js")
    parser.add_argument("--start", type=int, help="first map seed (default 980000 or 990000 for skills)")
    parser.add_argument("--games", type=int, default=128, help="per suite")
    parser.add_argument("--skills", action="store_true", help="force each skill against 3 frozen V2 opponents")
    parser.add_argument("--out", type=Path, default=ROOT/"results")
    args = parser.parse_args()
    if args.games < 1:
        parser.error("games must be positive")
    if args.start is None:
        args.start = 990000 if args.skills else 980000
    rows = benchmark(args.agent, args.start, args.games, "skills" if args.skills else "test")
    if args.skills:
        from model import SKILLS
        result = {k: summary(rows, k) for k in SKILLS}
        stats, matches = "skills.json", "skill_matches.jsonl"
    else:
        result = {name: compare([r for r in rows if r["name"]==name])
                  for name in dict.fromkeys(r["name"] for r in rows)}
        result["overall"] = compare(rows)
        stats, matches = "evaluation.json", "matches.jsonl"
    for name, group in result.items():
        print(name, group)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out/stats).write_text(json.dumps(result,indent=2)+"\n")
    (args.out/matches).write_text("".join(json.dumps(r)+"\n" for r in rows))
