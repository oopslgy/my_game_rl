"""Train, select, checkpoint, and export an AGX policy. Run from any directory."""
import argparse
import json
from pathlib import Path
import time
import torch
from model import Policy, ROOT, export_agent, export_weights
from rollout import collect
from ppo import update
from evaluate import benchmark, summary


def train(args):
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    model = Policy()
    opt = torch.optim.Adam([
        {"params": [v for k,v in model.named_parameters() if not k.startswith("loadout.")]},
        {"params": model.loadout.parameters()}], eps=1e-5)
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    checkpoint = out/"latest.pt"
    log = out/"train.jsonl"
    if args.resume:
        state = torch.load(checkpoint, map_location="cpu", weights_only=True)
        model.load_state_dict(state.pop("model"))
        opt.load_state_dict(state.pop("optim"))
        torch.set_rng_state(state.pop("rng"))
    else:
        if checkpoint.exists():
            raise SystemExit("已有训练记录，请使用 --resume 或更换 --out 目录")
        model.warm_start()
        log.write_text("")
        state = dict(iteration=0, seed=args.seed, games=0, steps=0, history_games=0,
                     pool=[], best_score=-1e9, best_iteration=0)
    for j in range(args.iterations):
        started = time.perf_counter()
        i = state["iteration"] + 1
        data, info = collect(model, state["seed"]+state["games"], args.games, state["pool"])
        for group, rate in zip(opt.param_groups, (.00055, .018)):
            group["lr"] = rate / (1 + i/50)**.5
        metrics = update(model, opt, data, epochs=2)
        metrics.update(skills=info["skills"],references=info["references"])
        state["iteration"] = i
        state["steps"] += info["steps"]
        state["games"] += info["episodes"]
        state["history_games"] += info["history_games"]
        if i%4==0 or i==1:
            state["pool"] = (state["pool"]+[export_weights(model)])[-6:]
        if i==1 or i%4==0 or j==args.iterations-1:
            export_agent(model, out/"current.js", i)
            val = summary(benchmark(out/"current.js", 800000, 40, "val"), "deep")
            metrics["validation"] = val
            score = val["win"]-.35*val["rank"]+.012*val["points"]
            if score > state["best_score"]:
                state["best_score"] = score
                state["best_iteration"] = i
                best = {k: state[k] for k in ("iteration","games","steps","history_games")}
                torch.save(dict(**best, validation=val, model=model.state_dict()), out/"best.pt")
                export_agent(model, out/"agent.js", i)
        record = {k: v for k,v in state.items() if k!="pool"}
        record.update(metrics, seconds=round(time.perf_counter()-started,3))
        torch.save(dict(**state, model=model.state_dict(), optim=opt.state_dict(),
                        rng=torch.get_rng_state()), out/"latest.tmp")
        (out/"latest.tmp").replace(checkpoint)
        with log.open("a") as f:
            f.write(json.dumps(record)+"\n")
        print(json.dumps(record), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--iterations",type=int,default=40)
    p.add_argument("--games",type=int,default=32,help="arenas per iteration")
    p.add_argument("--seed",type=int,default=50000)
    p.add_argument("--out",type=Path,default=ROOT/"run")
    p.add_argument("--resume",action="store_true")
    args = p.parse_args()
    if args.iterations < 1 or args.games < 1:
        p.error("iterations and games must be positive")
    train(args)
