"""Fine-tune V3 against archived and live policies on the AGX competition map."""
import argparse
from collections import Counter
import json
from pathlib import Path
import random

import torch
from model import ROOT, Policy, export_weights
from ppo import update
from rollout import collect


def league_games(first, count, history):
    games = []
    for seed in range(first, first + count):
        rng = random.Random(seed + 9271)
        past = rng.randrange(history)
        lineup = [
            [None, None, None, None],
            [None, None, "v4", "v3"],
            [None, "v4", "v3-shield", past],
            [None, None, "v4", past],
            [None, "v3", "v4", past],
            [None, None, "v3-boost", past],
            [None, "v3-shield", "v3-boost", "v3-shield"],
            [None, None, "v4", "v3-shield"],
        ][seed % 8]
        rng.shuffle(lineup)
        games.append(dict(seed=seed, lineup=lineup, size=21))
    return games


def export_league(model, iteration, path):
    # Embed weights in the same V4 runtime used by the frozen competition bot.
    source = (ROOT/"candidate.js").read_text(encoding="utf-8")
    prefix, marker, tail = source.partition("const pilot = createV4(")
    _, end, suffix = tail.partition(");")
    if not marker or not end:
        raise ValueError("Build the frozen V4 first with node build-v4.js")
    prefix = prefix.replace("V4 在 V3 第 40 轮权重上", f"V5 强对手自博弈第 {iteration} 轮，")
    weights = json.dumps(export_weights(model), separators=(",", ":"), allow_nan=False)
    output = (prefix + marker + weights + end + suffix).encode("utf-8")
    if len(output) > 4194304:
        raise ValueError("Source exceeds competition budget")
    path.write_bytes(output)


def train(args):
    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    model = Policy()
    opt = torch.optim.Adam(model.parameters(), lr=args.lr, eps=1e-5)
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    checkpoint = out/"league.pt"
    if args.resume:
        state = torch.load(checkpoint, map_location="cpu", weights_only=True)
        model.load_state_dict(state["model"])
        opt.load_state_dict(state["optim"])
        torch.set_rng_state(state["rng"])
        pool = state["pool"]
        first = state["next_seed"]
        start = state["iteration"]
    else:
        if checkpoint.exists() or (out/"league.jsonl").exists():
            raise ValueError("Choose an empty run directory or use --resume")
        model.load_state_dict(torch.load(ROOT/"results/best.pt", map_location="cpu",
                                         weights_only=True)["model"])
        pool = torch.load(ROOT/"results/latest.pt", map_location="cpu", weights_only=True)["pool"]
        first, start = args.seed, 0
    for iteration in range(start+1, start+args.iterations+1):
        schedule = league_games(first,args.games,len(pool))
        data, stats = collect(model,first,args.games,pool,schedule=schedule)
        metrics = update(model,opt,data,epochs=2)
        seats = Counter("learner" if s is None else "history" if isinstance(s,int) else s
                        for game in schedule for s in game["lineup"])
        record = dict(iteration=iteration,first=first,games=args.games,steps=stats["steps"],
                      seats=seats,**metrics)
        first += args.games
        if iteration % 2 == 0:
            pool = (pool+[export_weights(model)])[-8:]
        if iteration % 4 == 0 or iteration==start+args.iterations:
            export_league(model,iteration,out/f"epoch-{iteration}.js")
            torch.save(dict(iteration=iteration,model=model.state_dict()),out/f"epoch-{iteration}.pt")
        torch.save(dict(iteration=iteration,model=model.state_dict(),optim=opt.state_dict(),
                        rng=torch.get_rng_state(),pool=pool,next_seed=first),out/"league.tmp")
        (out/"league.tmp").replace(checkpoint)
        with (out/"league.jsonl").open("a", encoding="utf-8") as log:
            log.write(json.dumps(record)+"\n")
        print(json.dumps(record), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--seed",type=int,default=3400000)
    p.add_argument("--games",type=int,default=24)
    p.add_argument("--iterations",type=int,default=24)
    p.add_argument("--lr",type=float,default=.00025)
    p.add_argument("--out",type=Path,default=ROOT/"run"/"league")
    p.add_argument("--resume",action="store_true")
    p.add_argument("--export-only",type=Path,metavar="CHECKPOINT",
                   help="Export saved weights to --out/epoch-N.js without training")
    args = p.parse_args()
    if args.games<1 or args.iterations<1 or args.lr<=0:
        p.error("games, iterations and lr must be positive")
    if args.export_only:
        if args.resume:
            p.error("Cannot resume and export at the same time")
        state = torch.load(args.export_only, map_location="cpu", weights_only=True)
        model = Policy()
        model.load_state_dict(state["model"])
        iteration = int(state["iteration"])
        args.out.mkdir(parents=True, exist_ok=True)
        target = args.out/f"epoch-{iteration}.js"
        if target.exists():
            p.error(f"{target} already exists, choose a fresh --out")
        export_league(model, iteration, target)
    else:
        train(args)
