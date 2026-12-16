"""Read private AGX decision exports locally. Print aggregate and divergence data only."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent


def read_export(path):
    lines = [line for line in Path(path).read_bytes().splitlines(keepends=True) if line.strip()]
    if not lines:
        raise ValueError("Empty decision log")
    meta = json.loads(lines[0])
    if not isinstance(meta, dict) or meta.get("type") != "metadata":
        return {}, lines
    if meta.get("game_id") != "tank" or len(lines)<4:
        raise ValueError("Expected a complete AGX tank export")
    outcome, end = map(json.loads, lines[-2:])
    body = b"".join(lines[1:-2])
    if (outcome.get("type")!="outcome" or end.get("type")!="export_complete"
            or not end.get("complete") or end.get("rows")!=len(lines)-3
            or end.get("raw_bytes")!=len(body) or end.get("sha256")!=hashlib.sha256(body).hexdigest()):
        raise ValueError("Incomplete or modified AGX export")
    return meta, lines[1:-2]


def read_log(path):
    return parse_rows(read_export(path)[1])


def parse_rows(lines):
    rows = []
    for number, line in enumerate(lines, 1):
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


def replay_spawns(path, job_id):
    """Recover only public random spawn events for a retrospective replay."""
    data = json.loads(Path(path).read_bytes())
    descriptor = data["descriptor"]
    if (not data["complete"] or not job_id or descriptor["job_id"]!=job_id
            or descriptor["game_id"]!="tank"):
        raise ValueError("Expected the matching complete public tank replay")
    seen, spawns = set(), {}
    for frame in data["streams"]["public_frames"]:
        tick = frame["source_tick"]
        for item in frame["state"]["pickups"]:
            if item["id"] in seen:
                continue
            seen.add(item["id"])
            spawns.setdefault(tick, []).append(dict(kind=item["kind"],x=item["x"]-.5,y=item["y"]-.5))
    return spawns


def audit(paths, agent, seed=None, ticks=1200, replay=None):
    if len(paths) not in [1,4]:
        raise ValueError("Supply one or four logs")
    exports = [read_export(p) for p in paths]
    jobs = {meta["job_id"] for meta,_ in exports if meta.get("job_id")}
    seeds = {meta["seed"] for meta,_ in exports if "seed" in meta}
    if seed is not None:
        seeds.add(seed)
    if len(jobs)>1 or len(seeds)>1:
        raise ValueError("Expected one match with a consistent seed")
    seed = next(iter(seeds),None)
    logs = [parse_rows(lines) for _,lines in exports]
    if len(paths)==4 and (seed is None or any(r["action"] is None for log in logs for r in log)):
        raise ValueError("Four-seat simulation requires --seed and every recorded action")
    payload = {"logs":logs, "seed":seed, "ticks":ticks}
    if replay:
        if len(logs)!=4:
            raise ValueError("Public spawn replay requires four seat exports")
        payload["spawns"] = replay_spawns(replay, next(iter(jobs),None))
    cmd = ["node", str(ROOT/"engine/calibrate.js"), str(agent)]
    return json.loads(subprocess.check_output(cmd, input=json.dumps(payload).encode()))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("logs",nargs="+",type=Path)
    p.add_argument("--agent",type=Path,default=ROOT/"agent.js")
    p.add_argument("--seed",type=int)
    p.add_argument("--ticks",type=int,default=1200)
    p.add_argument("--replay",type=Path,help="Use actual public pickup spawn times and positions")
    args = p.parse_args()
    print(json.dumps(audit(args.logs,args.agent,args.seed,args.ticks,args.replay),indent=2))
