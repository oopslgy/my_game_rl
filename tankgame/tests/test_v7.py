import unittest
import numpy as np
import torch
from model import Policy,WIDTH,WIDTH7,HIDDEN,conditional_gun,logprob
from rollout import collect,rewards7
from ppo import update
from train_v7 import games7,games8


class SpecialistTests(unittest.TestCase):
    def test_repair_finetune_uses_shared_corrections(self):
        torch.set_num_threads(1)
        torch.manual_seed(81)
        model=Policy()
        games=games8(8300002,1)
        self.assertEqual(games[0]['lineup'].count('v7-shield'),2)
        data,stats=collect(model,8300002,1,[],schedule=games,specialist='repair',version=8)
        self.assertEqual(stats['skills']['repair'],1)
        obs,h,actions,old,*_=data
        with torch.no_grad():
            move,gun,_,_=model(obs[:,None],h)
            mi,gi=actions.unbind(1)
            lp=logprob(move[:,0],mi)+logprob(conditional_gun(obs,gun[:,0],mi),gi)
            torch.testing.assert_close(lp,old,rtol=1e-5,atol=1e-5)
        with self.assertRaises(ValueError):
            collect(model,8300002,1,[],schedule=games,specialist='shield',version=8)

    def test_masked_counter_is_not_an_exploration_decision(self):
        x=torch.zeros(1,WIDTH7)
        x[0,WIDTH-2:WIDTH]=torch.tensor([2,3])
        x[0,-5]=1
        logits=conditional_gun(x,torch.ones(1,6),torch.tensor([0]))
        self.assertEqual(logprob(logits,torch.tensor([0])).item(),0)
        self.assertLess(logits[0,1].item(),-1e8)
        self.assertEqual(conditional_gun(x,torch.ones(1,6),torch.tensor([1]))[0,1].item(),1)

    def test_terminal_share_and_respawn(self):
        s=np.zeros((2,12))
        s[-1,8]=1
        s[-1,11]=1
        win=rewards7(s)[0]
        s[-1,11]=.5
        self.assertAlmostEqual(win-rewards7(s)[0],4)
        s[-1,2]=1
        s[-1,5]=3
        self.assertAlmostEqual(win-rewards7(s)[0],4)
        s[-1,5]=0
        self.assertAlmostEqual(win-rewards7(s)[0],4)

    def test_ppo_uses_collection_logits_and_freezes_skill_head(self):
        torch.set_num_threads(1)
        torch.manual_seed(12)
        model=Policy()
        data,stats=collect(model,7100002,1,[],schedule=games7(7100002,1),specialist='shield')
        self.assertEqual(stats['skills']['shield'],stats['slots'])
        obs,h,actions,old,*_=data
        self.assertEqual(obs.shape[-1],WIDTH7)
        with torch.no_grad():
            move,gun,_,_=model(obs[:,None],h)
            mi,gi=actions.unbind(1)
            actual=logprob(move[:,0],mi)+logprob(conditional_gun(obs,gun[:,0],mi),gi)
            torch.testing.assert_close(old,actual,rtol=1e-5,atol=1e-5)
        before=model.loadout.weight.clone()
        metrics=update(model,torch.optim.Adam(model.parameters(),lr=.0001),data,epochs=1)
        self.assertTrue(np.isfinite(list(metrics.values())).all())
        self.assertTrue(torch.equal(model.loadout.weight,before))
        self.assertIsNone(model.loadout.weight.grad)
