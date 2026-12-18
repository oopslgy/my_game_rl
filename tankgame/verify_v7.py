"""Test skill, packet, action, hidden-state and masked-logit agreement."""
import argparse
import json
from pathlib import Path
import subprocess
import numpy as np
import torch
from model import ROOT,Policy,export_weights,WIDTH7,HIDDEN,conditional_gun


@torch.no_grad()
def verify7(checkpoint,agent):
    torch.set_num_threads(1)
    state=torch.load(checkpoint,weights_only=True,map_location="cpu")
    model=Policy()
    model.load_state_dict(state["model"])
    payload=dict(weights=export_weights(model),skill=state["skill"],version=state.get("version",7))
    raw=subprocess.check_output(["node",str(ROOT/"engine/trace7.js"),str(agent)],
                                input=json.dumps(payload,allow_nan=False).encode())
    rows=torch.from_numpy(np.frombuffer(raw,dtype="<f4").reshape(-1,WIDTH7+46).copy())
    starts=rows[:,WIDTH7+45].nonzero().flatten().tolist()+[len(rows)]
    assert starts[0]==0 and len(starts)>=5
    matches=0
    errors=[]
    for a,b in zip(starts,starts[1:]):
        x,ref=rows[a:b,:WIDTH7],rows[a:b,WIDTH7:]
        states=[]
        hook=model.gru.register_forward_hook(lambda _,args,out:states.append(out[0][0]))
        move,gun,_,_=model(x[None],torch.zeros(1,HIDDEN))
        hook.remove()
        mi=move[0].argmax(-1)
        gun=conditional_gun(x,gun[0],mi)
        matches+=int(((mi==ref[:,43]) & (gun.argmax(-1)==ref[:,44])).sum())
        for logits,expected in [(states[0],ref[:,:32]),(move[0],ref[:,32:37]),(gun,ref[:,37:43])]:
            errors.append(float((logits-expected).abs().max()))
    assert matches==len(rows) and max(errors)<.0001,(matches,len(rows),max(errors))
    return dict(skill=state["skill"],iteration=state["iteration"],games=4,decisions=len(rows),
                identical=matches,max_error=max(errors))


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("checkpoint",type=Path)
    p.add_argument("agent",type=Path)
    args=p.parse_args()
    print(json.dumps(verify7(args.checkpoint,args.agent)))
