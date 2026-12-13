"""Read private AGX decision exports locally. Print aggregate and divergence data only."""
import argparse
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent


def read_log(path):
    rows = []
    for number, line in enumerate(Path(path).read_text(encoding="utf-8-sig").splitlines(), 1):
        if not line.strip():
            continue
        item = json.loads(line)
        if not isinstance(item, dict):
            raise ValueError(f"Expected an object at line {number}")
        obs = item.get("observation", item.get("obs", item))
        action = item.get("action", item.get("packet"))
        if isinstance(obs, str):
            obs = json.loads(obs)
        if isinstance(action, str):
            action = json.loads(action)
        if not isinstance(obs, dict) or not {"tick","me","board","rivals","pickups","shells",
                                             "bombs","events","size","first"} <= obs.keys():
            raise ValueError(f"Missing observation fields at line {number}")
        if not rows and (not obs["first"] or "map" not in obs):
            raise ValueError("Each file must start at the first decision with a map")
        if rows and (obs["me"]["seat"]!=rows[0]["obs"]["me"]["seat"] or obs["tick"]<=rows[-1]["obs"]["tick"]):
            raise ValueError("Supply one seat from one game in ascending tick order per file")
        rows.append({"obs":obs, "action":action})
    if not rows:
        raise ValueError("Empty decision log")
    return rows


def audit(paths, agent, seed=None, ticks=1200):
    if len(paths) not in [1,4]:
        raise ValueError("Supply one or four logs")
    logs = [read_log(p) for p in paths]
    if len(paths)==4 and (seed is None or any(r["action"] is None for log in logs for r in log)):
        raise ValueError("Four-seat simulation requires --seed and every recorded action")
    payload = {"logs":logs, "seed":seed, "ticks":ticks}
    cmd = ["node", str(ROOT/"engine/calibrate.js"), str(agent)]
    return json.loads(subprocess.check_output(cmd, input=json.dumps(payload).encode()))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("logs",nargs="+",type=Path)
    p.add_argument("--agent",type=Path,default=ROOT/"agent.js")
    p.add_argument("--seed",type=int)
    p.add_argument("--ticks",type=int,default=1200)
    args = p.parse_args()
    print(json.dumps(audit(args.logs,args.agent,args.seed,args.ticks),indent=2))
