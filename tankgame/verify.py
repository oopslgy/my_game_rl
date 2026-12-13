"""Cross-runtime numerical checks against the actual standalone submission."""
import argparse
from pathlib import Path
import json
import subprocess
import tempfile
import numpy as np
import torch
from export import load
from model import ROOT, conditional_gun, export_weights, export_agent, HIDDEN, WIDTH


@torch.no_grad()
def verify(checkpoint, agent):
    torch.set_num_threads(1)
    model, i = load(checkpoint)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)/"agent.js"
        export_agent(model, tmp, i)
        assert tmp.read_bytes() == agent.read_bytes(), "stale agent.js, run export.py"
    raw = subprocess.check_output(["node", str(ROOT/"engine/trace.js"), str(agent)],
                                  input=json.dumps(export_weights(model)).encode())
    trace = torch.from_numpy(np.frombuffer(raw, dtype="<f4").reshape(-1, WIDTH+52).copy())
    starts = trace[:, WIDTH+45].nonzero().flatten().tolist()+[len(trace)]
    assert starts[0]==0
    errors = []
    agree = openings = 0
    for start, stop in zip(starts, starts[1:]):
        seq = trace[start:stop]
        obs = seq[:, :WIDTH]
        states = []
        handle = model.gru.register_forward_hook(lambda _, x, y: states.append(y[0][0]))
        move, gun, _, _ = model(obs[None], torch.zeros(1, HIDDEN))
        handle.remove()
        mi = move[0].argmax(-1)
        gun = conditional_gun(obs, gun[0], mi)
        gi = gun.argmax(-1)
        ref = seq[:, WIDTH:]
        agree += ((mi==ref[:,43]) & (gi==ref[:,44])).sum().item()
        first = ref[:,46] >= 0
        if first.any():
            choices = model.skill_logits(obs[first])
            openings += int(first.sum())
            assert torch.equal(choices.argmax(-1), ref[first,46].long())
            errors.append((choices-ref[first,47:52]).abs().max().item())
        for a,b in [(states[0],ref[:,:32]),(move[0],ref[:,32:37]),(gun,ref[:,37:43])]:
            errors.append((a-b)[a>-1e8].abs().max().item())
    result = {"games":15, "identical_loadouts":openings, "decisions":len(trace), "identical_actions":agree,
              "max_abs_error":max(errors), "bytes":agent.stat().st_size,
              "segments":len(starts)-1, "iteration":i}
    print(json.dumps(result))
    assert max(errors)<1e-4 and agree==len(trace) and openings==15, "Python/JS mismatch"
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--checkpoint",type=Path,default=ROOT/"results/best.pt")
    p.add_argument("--agent",type=Path,default=ROOT/"agent.js")
    args = p.parse_args()
    verify(args.checkpoint, args.agent)
