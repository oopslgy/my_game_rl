import json
from pathlib import Path
import subprocess
import tempfile
import unittest

import numpy as np
import torch

from model import ROOT, Policy, HIDDEN, WIDTH, GRID, STATE, MOVE, GUN, NM, SKILLS, conditional_gun, export_agent, export_weights
from rollout import REFERENCES, collect, make_games, returns
from ppo import update
from calibrate import audit


class DeepTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.set_num_threads(1)

    def setUp(self):
        torch.manual_seed(321)

    def test_warm_start_and_skill_exploration(self):
        model=Policy()
        model.warm_start()
        old=torch.load(ROOT/"baselines/v2/best.pt", map_location="cpu",weights_only=True)
        self.assertEqual(old["iteration"],60)
        torch.testing.assert_close(model.gru.weight_ih_l0[:,:64],old["model"]["gru.weight_ih_l0"])
        self.assertEqual(model.gru.weight_ih_l0[:,64:].count_nonzero(),0)
        torch.testing.assert_close(model.actor[2].weight[MOVE:MOVE+22],old["model"]["actor.2.weight"][30:])
        with torch.no_grad():
            model.loadout.bias[0]=1000
        probs=model.skill_logits(torch.zeros(1,WIDTH),explore=True).exp()
        torch.testing.assert_close(probs,torch.tensor([[.72,.07,.07,.07,.07]]))

    def test_reference_rotation_and_shared_layout(self):
        games=make_games(50000,32,2)
        self.assertEqual(games,make_games(50000,32,2))
        self.assertEqual([sum(k in g["lineup"] for g in games) for k in REFERENCES],[2]*4)
        self.assertFalse(any(k in g["lineup"] for g in games for k in ("boost","shield","repair")))
        code="""import {LAYOUT,SKILLS} from './engine/tactics.js';
        import {WIDTH,REFERENCES} from './engine/bots.js';
        console.log(JSON.stringify([LAYOUT,SKILLS,WIDTH,REFERENCES]));"""
        layout,skills,width,refs=json.loads(subprocess.check_output(
            ["node","--input-type=module","-e",code],cwd=ROOT))
        self.assertEqual(layout,dict(grid=GRID,state=STATE,move=MOVE,gun=GUN,opening=8))
        self.assertEqual((skills,width,refs),(list(SKILLS),WIDTH,list(REFERENCES)))

    def test_gru_sequence_equals_stepwise(self):
        model = Policy()
        x = torch.rand(2,11,WIDTH)
        x[:,:,-2:] = torch.tensor([5,6])
        h = torch.zeros(2,HIDDEN)
        expected = model(x,h)
        out=[]
        for i in range(x.shape[1]):
            a,b,c,h = model(x[:,i:i+1],h)
            out.append(a)
        torch.testing.assert_close(torch.cat(out,1),expected[0])
        torch.testing.assert_close(h,expected[3])
        self.assertTrue(torch.any(model(x[:, :1],h)[0]!=expected[0][:,:1]))

    def test_masks(self):
        x=torch.zeros(1,WIDTH)
        x[0,GRID+STATE+37]=1
        x[0,GRID+STATE+NM*MOVE+GUN+16]=1
        x[0,-2:]=torch.tensor([2,2])
        move,gun,_,_=Policy()(x[:,None],torch.zeros(1,HIDDEN))
        self.assertLess(move[0,0,2].item(),-100)
        self.assertLess(conditional_gun(x,gun[:,0],torch.tensor([0]))[0,1].item(),-100)
        self.assertGreater(conditional_gun(x,gun[:,0],torch.tensor([1]))[0,1].item(),-100)

    def test_rollout_and_gradient(self):
        model=Policy()
        self.assertIn(0,make_games(3,1,1)[0]["lineup"])
        data,stats=collect(model,60000,4,[export_weights(model)])
        self.assertEqual(stats["history_games"],1)
        self.assertEqual(stats["slots"],10)
        self.assertGreater(stats["steps"],50)
        openings,seq=data[-2:]
        self.assertEqual(sum(stats["skills"].values()),stats["slots"])
        self.assertEqual(sorted(openings[:,0].int().tolist()),list(range(stats["slots"])))
        logits=model.skill_logits(data[0][openings[:,0].long()],explore=True)
        torch.testing.assert_close(logits.gather(1,openings[:,1:2].long())[:,0],openings[:,2])
        self.assertEqual(torch.sort(seq[seq>=0]).values.tolist(),list(range(stats["steps"])))
        before={k:v.clone() for k,v in model.named_parameters()}
        update(model,torch.optim.Adam(model.parameters(),lr=.001),data,epochs=1)
        for name,p in model.named_parameters():
            self.assertTrue(torch.isfinite(p).all())
            self.assertFalse(torch.equal(before[name],p),name)

    def test_padding_never_crosses_respawn(self):
        meta=np.zeros((20,10))
        meta[:,1]=np.arange(20)*2+1
        meta[4:,2]=1
        end=meta[-1].copy()
        end[8]=1
        adv,seq=returns(meta,np.zeros(20),[list(range(20))],{0:end})
        self.assertEqual((seq>=0).sum(1).tolist(),[4,16])
        self.assertAlmostEqual(adv[-1],3.375)

    def test_replay_calibration(self):
        code="""import {Arena} from './engine/arena.js';
        const a=new Arena(17,{ticks:300}),logs=[[],[],[],[]];
        a.run(logs.map(l=>obs=>{l.push({obs,action:{}});return {}}));
        console.log(JSON.stringify(logs));"""
        logs=json.loads(subprocess.check_output(["node","--input-type=module","-e",code],cwd=ROOT))
        with tempfile.TemporaryDirectory() as d:
            paths=[]
            file=Path(d)/"agent.js"
            export_agent(Policy(),file,0)
            for i,log in enumerate(logs):
                p=Path(d)/f"{i}.jsonl"
                p.write_text("".join(json.dumps(row)+"\n" for row in log))
                paths.append(p)
            self.assertEqual(audit(paths,file,17,300)["comparison"],"matched")
            self.assertEqual(audit(paths[:1],file,17)["seats"][0]["invalidPackets"],0)
            logs[2][7]["obs"]["me"]["hp"]=1
            paths[2].write_text("".join(json.dumps(row)+"\n" for row in logs[2]))
            self.assertEqual(audit(paths,file,17,300)["mismatch"],{"seat":2,"tick":15,"field":"obs.me.hp"})
