"""Separate PPO specialists, identical maps and opponent draws for each skill."""
import argparse
import json
from pathlib import Path
import random
import subprocess
import torch
from model import ROOT,Policy,export_weights
from ppo import update
from rollout import collect

SKILLS7 = ("repair","shield","boost")


def games7(first, count):
    teams = [
        [None,None,None,None],
        [None,None,"v5","v6"],
        [None,"v6-shield","v6-boost","v6-shield"],
        [None,"v6","shield","boost"],
        [None,None,"v6","v6"],
        [None,"v6","v5","v4"],
        [None,"v5-shield","v5-boost","v5-shield"],
        [None,None,"v6","v6-boost"]
    ]
    result = []
    for seed in range(first,first+count):
        lineup = teams[seed%len(teams)].copy()
        random.Random(seed+9271).shuffle(lineup)
        result.append(dict(seed=seed,lineup=lineup,size=21))
    return result


def games8(first,count):
    schedules=games7(first,count)
    for game in schedules:
        game["lineup"]=[s.replace("v6","v7") if isinstance(s,str) else s
                        for s in game["lineup"]]
    return schedules


def export(model,skill,iteration,path,version=7):
    data = dict(weights=export_weights(model),skill=skill,iteration=iteration,version=version)
    subprocess.run(["node",str(ROOT/"export-v7.js"),str(path)],check=True,
                   input=json.dumps(data,allow_nan=False,separators=(",",":")).encode())


def train(skill,out,iterations=12,games=16,seed=7100000,lr=.00018,version=7):
    torch.set_num_threads(1)
    torch.manual_seed(seed)
    model = Policy()
    checkpoint="v7-repair.pt" if version!=7 else "v6-epoch-32.pt"
    schedule=games8 if version!=7 else games7
    model.load_state_dict(torch.load(ROOT/"results"/checkpoint,
                          weights_only=True,map_location="cpu")["model"])
    model.loadout.requires_grad_(False)
    opt = torch.optim.Adam(model.parameters(),lr=lr,eps=1e-5)
    out.mkdir(parents=True,exist_ok=False)
    export(model,skill,0,out/"epoch-0.js",version)
    if version!=7:
        torch.save(dict(model=model.state_dict(),skill=skill,iteration=0,version=version),out/"epoch-0.pt")
    for iteration in range(1,iterations+1):
        first = seed+(iteration-1)*games
        data,stats = collect(model,first,games,[],schedule=schedule(first,games),specialist=skill,version=version)
        metrics = update(model,opt,data,epochs=2)
        row = dict(skill=skill,iteration=iteration,first=first,games=games,steps=stats["steps"],
                   slots=stats["slots"],training_win=stats["win"],**metrics)
        if iteration%4==0 or iteration==iterations:
            export(model,skill,iteration,out/f"epoch-{iteration}.js",version)
            torch.save(dict(model=model.state_dict(),skill=skill,iteration=iteration,version=version),
                       out/f"epoch-{iteration}.pt")
        with (out/"train.jsonl").open("a",encoding="utf8") as f:
            f.write(json.dumps(row,allow_nan=False)+"\n")
        print(json.dumps(row),flush=True)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--skill",choices=SKILLS7)
    ap.add_argument("--out",type=Path,required=True)
    ap.add_argument("--iterations",type=int,default=12)
    ap.add_argument("--games",type=int,default=16)
    ap.add_argument("--export-only",type=Path)
    versions=ap.add_mutually_exclusive_group()
    versions.add_argument("--v8",action="store_true",help="Use V8 ricochet and bomb projection")
    versions.add_argument("--defense",action="store_true",help="Reproduce the experimental defensive policy")
    args=ap.parse_args()
    if args.export_only:
        state=torch.load(args.export_only,map_location="cpu",weights_only=True)
        model=Policy()
        model.load_state_dict(state["model"])
        export(model,state["skill"],state["iteration"],args.out,state.get("version",7))
    elif not args.skill or args.games<1 or args.iterations<0 or (not args.iterations and not args.v8):
        ap.error("Provide --skill and positive training counts")
    elif args.v8 or args.defense:
        if args.skill!="repair":
            ap.error("--v8 requires --skill repair")
        train(args.skill,args.out,args.iterations,args.games,seed=8300000,lr=.00012,
              version=8 if args.v8 else "defense")
    else:
        train(args.skill,args.out,args.iterations,args.games)
