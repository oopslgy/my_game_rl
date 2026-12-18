"""On-policy reinforcement learning with full-action Monte Carlo advantages."""
from __future__ import annotations

import argparse
import json
import struct
import subprocess
import time
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import torch
from model import actors, FEATURES, ACTIONS, ROW_WIDTH

ROOT = Path(__file__).resolve().parent


def gather(workers, model, seed, count, population):
    weights = [m.weights() for m in model]
    for offset, proc in enumerate(workers):
        job = dict(seed=seed + offset, hands=count, model=weights, population=population)
        proc.stdin.write((json.dumps(job, separators=(',', ':')) + '\n').encode())
        proc.stdin.flush()
    chunks = []
    for proc in workers:
        header = proc.stdout.read(4)
        if len(header) != 4:
            raise RuntimeError("rollout process ended before sending results")
        n, = struct.unpack("<I", header)
        buf = proc.stdout.read(n)
        if len(buf) != n:
            raise RuntimeError("truncated rollout")
        chunks.append(np.frombuffer(buf, dtype='<f4').reshape(-1, ROW_WIDTH))
    batch = torch.from_numpy(np.concatenate(chunks))
    if not torch.isfinite(batch).all():
        raise ValueError("invalid observation or return")
    return batch


def update(actor, optimizer, data, kl_weight, epochs=3):
    if len(data) == 0:
        return {}
    pot = data[:, 1]
    x, base, old, q = data[:, 2:].split([FEATURES, ACTIONS, ACTIONS, ACTIONS], dim=1)
    with torch.no_grad():
        delta = (actor(x, base).softmax(-1) - old).abs().max().item()
        if delta > 1e-4:
            raise AssertionError(f"Python vs JS probability mismatch {delta}")
        # q is the realized terminal return in big blinds for each action.
        # A conditional baseline and positive state-dependent scale reduce
        # variance, retaining the order of all payoffs within each state.
        value = (old * q).sum(-1, keepdim=True)
        adv = (q - value) / (pot[:, None] + 6).pow(.72)
        prior_log = base.log_softmax(-1)
    for _ in range(epochs):
        for idx in torch.randperm(len(x)).split(1536):
            z = actor(x[idx], base[idx])
            logp = z.log_softmax(-1)
            p = logp.exp()
            # PPO surrogate summed over every legal branch, weighted by the
            # old policy. Avoid division by tiny probabilities for rare actions.
            bounded = torch.maximum(torch.minimum(p, 1.22 * old[idx]), .78 * old[idx])
            gain = torch.minimum(p * adv[idx], bounded * adv[idx]).sum(-1)
            kl = (p * (logp - prior_log[idx])).sum(-1)
            loss = (kl_weight * kl - gain).mean()
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(actor.parameters(), .6)
            optimizer.step()
    with torch.no_grad():
        logp = actor(x, base).log_softmax(-1)
        p = logp.exp()
        return dict(decisions=len(x), branches=int((base > -100).sum()),
                    drift=delta, kl=float((p * (logp - prior_log)).sum(-1).mean()),
                    mix=[round(v, 5) for v in p.mean(0).tolist()])


def train(a):
    torch.manual_seed(a.seed)
    torch.set_num_threads(1)
    model = actors()
    opts = [torch.optim.Adam(m.parameters(), lr=a.lr) for m in model]
    a.out.mkdir(parents=True, exist_ok=True)
    total = decisions = branches = 0
    start = time.monotonic()
    config = {k: v for k, v in vars(a).items() if k != 'out'}
    with ExitStack() as stack:
        log = stack.enter_context((a.out / 'train.jsonl').open('w'))
        workers = [stack.enter_context(subprocess.Popen(
            ['node', 'rollout.js'], cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE))
            for _ in range(a.workers)]
        for step in range(1, a.steps + 1):
            batch = gather(workers, model, a.seed + (step - 1) * a.workers, a.hands, a.population)
            metrics = []
            for street, (m, opt) in enumerate(zip(model, opts)):
                opt.param_groups[0]['lr'] = a.lr * (1 - .60 * (step-1)/a.steps)
                metrics.append(update(m, opt, batch[batch[:, 0] == street], a.kl))
            total += a.workers * a.hands
            decisions += len(batch)
            branches += sum(m.get('branches', 0) for m in metrics)
            state = dict(step=step, hands=total, decisions=decisions, branches=branches)
            row = dict(**state, pre=metrics[0], post=metrics[1], elapsed=round(time.monotonic()-start, 2))
            print(json.dumps(row), file=log, flush=True)
            if step == 1 or step % a.save_every == 0 or step == a.steps:
                print(json.dumps(row), flush=True)
                torch.save(dict(**state, config=config, model=model.state_dict()),
                           a.out / f"step-{step:04d}.pt")


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=None)
    parser.add_argument('--population', choices=['examples', 'diverse'], default='diverse')
    parser.add_argument('--steps', type=int, default=100)
    parser.add_argument('--hands', type=int, default=2304, help='base hands per worker per update')
    parser.add_argument('--workers', type=int, default=2)
    parser.add_argument('--seed', type=int, default=28177)
    parser.add_argument('--save-every', type=int, default=10)
    parser.add_argument('--lr', type=float, default=.003)
    parser.add_argument('--kl', type=float, default=.037)
    args = parser.parse_args()
    if args.out is None:
        args.out = Path('run') / args.population
    if min(args.steps, args.hands, args.workers, args.save_every) < 1:
        parser.error('steps, hands, workers and save-every must be positive')
    train(args)
