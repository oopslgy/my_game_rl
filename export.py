"""Generate the single-file submission from a chosen PyTorch checkpoint."""
import argparse
from pathlib import Path
import torch
from model import Policy, ROOT, export_agent


def load(path):
    checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    model = Policy()
    model.load_state_dict(checkpoint["model"])
    return model.eval(), checkpoint["iteration"]


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("checkpoint", type=Path, nargs="?", default=ROOT/"results/best.pt")
    p.add_argument("--out", type=Path, default=ROOT/"agent.js")
    args = p.parse_args()
    model, iteration = load(args.checkpoint)
    export_agent(model, args.out, iteration)
    print(f"{args.out} ({args.out.stat().st_size} bytes, iteration {iteration})")
