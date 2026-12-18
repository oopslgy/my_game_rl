"""Recurrent actor-critic. The evaluator uses the same weights in plain JavaScript."""
from pathlib import Path
import json
import torch
from torch import nn

ROOT = Path(__file__).resolve().parent
GRID, STATE, HIDDEN = 392, 72, 32
MOVE, GUN, NM, NG = 38, 30, 5, 6
SKILLS = ("shield", "boost", "cloak", "repair", "pierce")
OPENING = 8
BASELINE = ROOT / "baselines/v2/best.pt"
# Layout shared with engine/tactics.js
WIDTH = GRID + STATE + NM * MOVE + NG * GUN + 2
WIDTH7 = WIDTH + NM*3 + NG
BASE = json.loads((ROOT / "engine/v1.json").read_text())["actor"]


def unpack(x):
    grid, state, moves, guns, counts = x[..., :WIDTH].split([GRID, STATE, NM*MOVE, NG*GUN, 2], -1)
    return grid, state, moves.unflatten(-1, (NM, MOVE)), guns.unflatten(-1, (NG, GUN)), counts


class Policy(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(8, 8, 3, stride=2)
        self.conv2 = nn.Conv2d(8, 8, 2)
        self.gru = nn.GRU(32 + STATE, HIDDEN, batch_first=True)
        self.actor = nn.Sequential(nn.Linear(HIDDEN, 48), nn.Tanh(), nn.Linear(48, MOVE + GUN))
        self.loadout = nn.Linear(OPENING, len(SKILLS))
        self.value = nn.Sequential(nn.Linear(HIDDEN, 32), nn.Tanh(), nn.Linear(32, 1))
        with torch.no_grad():
            self.actor[2].bias.zero_()
            self.actor[2].bias[:25].copy_(torch.tensor(BASE[0]))
            self.actor[2].bias[MOVE:MOVE+22].copy_(torch.tensor(BASE[1]))
            nn.init.orthogonal_(self.actor[2].weight, gain=.025)
            self.loadout.weight.zero_()
            self.loadout.bias.zero_()
            self.loadout.bias[0] = .45

    @torch.no_grad()
    def warm_start(self, path=BASELINE):
        """Preserve all V2 coefficients, shifting the gun block past new move rows."""
        old = torch.load(path, map_location="cpu", weights_only=True)["model"]
        for key, dst in self.state_dict().items():
            if key.startswith("loadout."):
                continue
            src = old[key]
            if key == "gru.weight_ih_l0":
                dst.zero_()
                dst[:, :64].copy_(src)
            elif key.startswith("actor.2."):
                dst.zero_()
                dst[:30].copy_(src[:30])
                dst[MOVE:MOVE+22].copy_(src[30:])
            else:
                dst.copy_(src)
        # Give the new non-shield candidates a usable starting probability.
        self.actor[2].bias[MOVE+23:MOVE+27] = torch.tensor([1., .4, 2., .7])

    def skill_logits(self, obs, explore=False):
        context = obs[..., GRID+STATE-OPENING:GRID+STATE]
        scores = self.loadout(context)
        if explore:
            # Uniform floor gives every skill training data even late in a run.
            return (.65*scores.softmax(-1) + .35/len(SKILLS)).log()
        return scores

    def forward(self, obs, h0):
        """obs [batch,time,width], h0 [batch,hidden]. Split sequences at each respawn."""
        grid, state, moves, guns, counts = unpack(obs)
        cnn = torch.relu(self.conv1(grid.reshape(-1, 8, 7, 7)))
        cnn = torch.relu(self.conv2(cnn)).reshape(*obs.shape[:2], 32)
        memory, h = self.gru(torch.cat([cnn, state], -1), h0.unsqueeze(0))
        w = self.actor(memory)
        move = (moves*w[..., None, :MOVE]).sum(-1)
        gun = (guns*w[..., None, MOVE:]).sum(-1)
        move = move.masked_fill(torch.arange(NM, device=obs.device) >= counts[..., :1], -1e9)
        gun = gun.masked_fill(torch.arange(NG, device=obs.device) >= counts[..., 1:], -1e9)
        if obs.shape[-1] == WIDTH7:
            bias, stall, fire, _ = obs[..., WIDTH:].split([NM,NM,NG,NM], -1)
            move = move + bias
            idle = moves[..., 5].gather(-1,move.argmax(-1,keepdim=True)) > .5
            move = move + stall * idle
            gun = gun + fire
        return move, gun, self.value(memory).squeeze(-1), h.squeeze(0)


def conditional_gun(obs, logits, action):
    """Mask a bomb if the selected step leaves no known way out."""
    _, _, moves, guns, _ = unpack(obs)
    trapped = moves[..., 37].gather(-1, action.unsqueeze(-1)) > .5
    logits = logits.masked_fill(trapped & (guns[..., 16] > .5), -1e9)
    if obs.shape[-1] == WIDTH7:
        counter = obs[..., -NM:].gather(-1, action.unsqueeze(-1)) > .5
        # Countering replaces the weapon action. Assign it probability one
        # so PPO cannot receive credit for a command it never executed.
        forced = torch.full_like(logits,-1e9)
        forced[..., 0] = 0
        logits = torch.where(counter,forced,logits)
    return logits


def sample(logits):
    # Gumbel-max sampling. Padding and invalid actions have logit -1e9.
    return (logits - torch.empty_like(logits).exponential_().log()).argmax(-1)


def logprob(logits, indices):
    return logits.log_softmax(-1).gather(-1, indices[..., None]).squeeze(-1)


def export_weights(model):
    return {k: v.detach().flatten().tolist() for k, v in model.state_dict().items()
            if not k.startswith("value.")}


def export_agent(model, path, iteration):
    code = []
    for name in ("tactics", "plan", "inference"):
        text = (ROOT / "engine" / (name+".js")).read_text()
        lines = [line.removeprefix("export ") for line in text.splitlines()
                 if not line.startswith(("import ", "export {"))]
        code.append("\n".join(lines))
    w = json.dumps(export_weights(model), separators=(",", ":"), allow_nan=False)
    src = (f"""/* METHOD
 * 方法类别: CNN + GRU + PPO
 * 核心思路: 首拍选技能，逐席记忆，资源竞争估计，双动作头与路径过滤。
 * 数据与训练: Python / PyTorch，本地自博弈、历史策略与四种参考对手。
 * 本版改动: V3 第 {iteration} 轮，导出纯 ECMAScript 推理及权重。
END */
""" + "\n".join(code) + "\nconst pilot = createDeep(" + w + ");\n"
           "function act(observation) { return pilot(observation); }\n")
    if len(src.encode()) > 4194304:
        raise ValueError("4 MiB source budget exceeded")
    Path(path).write_text(src)
