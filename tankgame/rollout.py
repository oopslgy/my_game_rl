"""Batched experience collection, opponent pool and time-aware GAE."""
import json
import random
import struct
import subprocess
import numpy as np
import torch
from model import ROOT, WIDTH, WIDTH7, HIDDEN, SKILLS, conditional_gun, logprob, sample


REFERENCES = ("rusher", "sniper", "controller", "ambusher")


def make_games(first, games, n_history):
    schedule = []
    for seed in range(first, first + games):
        rng = random.Random(seed + 9271)
        lineup = [None] * 4
        if seed % 4 == 1:
            lineup[2:] = [REFERENCES[(seed//4)%4], "v2"]
        if seed % 4 == 2:
            lineup[2:] = [rng.choice(["collector", "cautious", "duelist", "v1"]), "v2"]
        if seed % 4 == 3:
            lineup[2:] = [rng.randrange(n_history) if n_history else "v2", "v2"]
        rng.shuffle(lineup)
        size = rng.choice([17, 19, 21, 21, 21, 21, 23, 25])
        schedule.append({"seed": seed, "lineup": lineup, "size": size})
    return schedule


def read_exact(pipe, n):
    buf = pipe.read(n)
    if len(buf) != n:
        raise RuntimeError(f"Simulator closed early ({len(buf)}/{n} bytes)")
    return buf


@torch.no_grad()
def collect(model, first, games, history, *, schedule=None, specialist=None, version=7):
    if schedule is None:
        schedule = make_games(first, games, len(history))
    if len(schedule) != games:
        raise ValueError("One lineup is required per game")
    fixed = specialist is not None
    if fixed and specialist not in ("boost","shield","repair"):
        raise ValueError("Invalid specialist")
    skill_id = SKILLS.index(specialist) if fixed else None
    meta, width = (12,WIDTH7) if fixed else (10,WIDTH)
    if version not in (7,8,"defense") or (version!=7 and specialist!="repair"):
        raise ValueError("V8 requires the repair specialist")
    config = json.dumps({"games": schedule, "history": history, "specialist":skill_id, "version":version}, separators=(",", ":")).encode()
    memory = torch.zeros(games*4, HIDDEN)
    deaths = torch.zeros(games*4)
    tracks = [[] for _ in range(games*4)]
    terminal = {}
    chunks = []
    choices = {}
    offset = 0
    with subprocess.Popen(["node", str(ROOT / "engine/env.js")],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as env:
        try:
            env.stdin.write(struct.pack("<I", len(config)) + config)
            env.stdin.flush()
            while True:
                count = int(struct.unpack("<f", read_exact(env.stdout, 4))[0])
                assert 0 < count <= games*4
                raw = read_exact(env.stdout, count*(width+meta)*4)
                data = np.frombuffer(raw, dtype="<f4").reshape(count, width+meta)
                if np.any(data[:, 9]):
                    raise ValueError("Fault in learner action")
                for row in data[data[:, 8] > 0]:
                    terminal[int(row[0])] = row[:meta].copy()
                rows = torch.from_numpy(data[data[:, 8] == 0])
                if not len(rows):
                    break
                ids = rows[:, 0].long()
                reset = deaths[ids] != rows[:, 2]
                deaths[ids] = rows[:, 2]
                h0 = memory[ids]
                h0[reset] = 0
                obs = rows[:, meta:]
                move, gun, value, h = model(obs[:, None, :], h0)
                memory[ids] = h
                move, gun = move[:, 0], gun[:, 0]
                mi = sample(move)
                gun = conditional_gun(obs, gun, mi)
                gi = sample(gun)
                logp = logprob(move, mi) + logprob(gun, gi)
                actions = torch.stack([mi,gi], -1)
                # One contextual choice per *game seat*, never on respawn.
                skills = torch.zeros_like(mi)
                if offset == 0:
                    assert (rows[:, 1] == 1).all()
                    if fixed:
                        skills.fill_(skill_id)
                        old_skill = torch.zeros_like(mi)
                    else:
                        logits = model.skill_logits(obs, explore=True)
                        skills = sample(logits)
                        old_skill = logprob(logits, skills)
                    choices = {slot: (j, skills[j].item(), old_skill[j].item())
                               for j, slot in enumerate(ids.tolist())}
                env.stdin.write(torch.stack([mi, gi, skills], -1).byte().numpy().tobytes())
                env.stdin.flush()
                chunks.append((rows, h0, actions, logp, value[:, 0]))
                for j, slot in enumerate(ids.tolist()):
                    tracks[slot].append(offset+j)
                offset += len(rows)
        except BaseException:
            env.kill()
            raise
    if env.returncode or len(terminal) != sum(bool(t) for t in tracks):
        raise RuntimeError("Incomplete game batch")
    data, h0, actions, old, values = (torch.cat(x) for x in zip(*chunks))
    adv, seq = returns(data[:, :meta].numpy(), values.numpy(), tracks, terminal)
    # Credit the loadout with the terminal outcome instead of the tiny
    # discounted advantage at tick one. The action heads still use time-aware GAE.
    assert choices.keys() == terminal.keys()
    opening = torch.tensor([(*choices[slot], 2.5-final[8]+.04*final[3])
                            for slot, final in terminal.items()], dtype=torch.float32)
    stats = {"skills": {k: int((opening[:, 1]==i).sum()) for i,k in enumerate(SKILLS)},
             "references": {k: sum(k in g["lineup"] for g in schedule) for k in REFERENCES},
             "steps": len(data), "episodes": games, "slots": len(terminal),
             "history_games": sum(any(isinstance(s, int) for s in g["lineup"]) for g in schedule)}
    if fixed:
        stats["win"] = float(np.mean([t[11] for t in terminal.values()]))
    return (data[:, meta:], h0, actions, old, values, torch.from_numpy(adv), None if fixed else opening, seq), stats


def rewards7(s):
    """Columns 10 and 11 are public score margin and terminal share of first."""
    d = np.diff(s,axis=0)
    # Remove HP supplied by a respawn. Eliminated seats finish with zero HP.
    hp = d[:,5] - 3*d[:,2]*(s[1:,5]>0)
    r = .8*d[:,3] + .16*hp - .08*d[:,6] + .15*d[:,7]
    r += .24*np.diff(np.clip(s[:,10],-8,8))
    r[-1] += 8*s[-1,11] + 1.5*(2.5-s[-1,8])
    return r


def returns(meta, values, tracks, terminal, length=16):
    """Carry advantage across deaths but split recurrent backprop at respawn."""
    advantages = np.zeros_like(values)
    sequences = []
    for slot, indices in enumerate(tracks):
        if not indices:
            continue
        end = terminal[slot]
        s = np.concatenate([meta[indices], end[None]])
        delta = np.diff(s, axis=0)
        # Score = 3*kills + 2*stars + 2*lives. Damage counters are pre-absorption.
        reward = delta[:, 3] + .13*delta[:, 4] + .24*(delta[:, 5]-3*delta[:, 2])
        reward += .25*delta[:, 7] - .04*delta[:, 6]
        reward[-1] += (2.5-end[8])*2.25
        if s.shape[1]==12:
            reward = rewards7(s)
        discount = .995**(delta[:, 1]/2)
        v = values[indices]
        residual = reward + discount*np.append(v[1:], 0.) - v
        gae = 0.
        for i in range(len(indices)-1, -1, -1):
            gae = residual[i]+discount[i]*.95*gae
            advantages[indices[i]] = gae
        start = 0
        for i in range(1, len(indices)+1):
            if i == len(indices) or i-start == length or s[i, 2] != s[i-1, 2]:
                sequences.append(torch.tensor(indices[start:i]))
                start = i
    return advantages, torch.nn.utils.rnn.pad_sequence(sequences, batch_first=True, padding_value=-1)
