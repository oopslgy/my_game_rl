"""Recurrent PPO with truncated BPTT over complete contiguous sequences."""
import torch
from model import conditional_gun, logprob


def entropy(logits):
    logp = logits.log_softmax(-1)
    return -(logp.exp()*logp).sum(-1)


def update(model, opt, data, epochs=3, sequences_per_batch=64):
    obs, h, actions, old, value, adv, opening, seq = data
    target = value + adv
    adv = (adv-adv.mean()) / (adv.std()+1e-8)
    log = []
    for _ in range(epochs):
        for block in torch.randperm(len(seq)).split(sequences_per_batch):
            indices = seq[block]
            valid = indices >= 0
            flat = indices[valid]
            # Padded steps at the end do not affect valid GRU outputs or loss.
            move, gun, pred, _ = model(obs[indices.clamp_min(0)], h[indices[:, 0]])
            mi, gi = actions[flat].unbind(1)
            move = move[valid]
            gun = conditional_gun(obs[flat], gun[valid], mi)
            lp = logprob(move, mi) + logprob(gun, gi)
            d = lp-old[flat]
            ratio = d.exp()
            a = adv[flat]
            policy = -torch.minimum(ratio*a, ratio.clamp(.8, 1.2)*a).mean()
            critic = (pred[valid]-target[flat]).square().mean()
            ent = (entropy(move)+entropy(gun)).mean()
            loss = policy + .25*critic - .004*ent
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), .7, error_if_nonfinite=True)
            opt.step()
            log.append([policy.item(), critic.item(), ent.item(), (ratio-1-d).mean().item()])
    # The loadout head is independent of the GRU. Each arena contributes one
    # sample per learning seat, regardless of how long that seat survived.
    result = dict(zip(["policy", "value_loss", "entropy", "kl"], torch.tensor(log).mean(0).tolist()))
    if opening is None:
        return result
    idx, skill, previous, reward = opening.unbind(1)
    score = (reward-reward.mean()) / reward.std(unbiased=False).clamp_min(1e-6)
    for _ in range(epochs):
        logits = model.skill_logits(obs[idx.long()], explore=True)
        ratio = (logprob(logits, skill.long())-previous).exp()
        skill_loss = -torch.minimum(ratio*score, ratio.clamp(.8,1.2)*score).mean()
        opt.zero_grad(set_to_none=True)
        (skill_loss-.01*entropy(logits).mean()).backward()
        torch.nn.utils.clip_grad_norm_(model.loadout.parameters(), .7, error_if_nonfinite=True)
        opt.step()
    return dict(**result, loadout_loss=skill_loss.item())
