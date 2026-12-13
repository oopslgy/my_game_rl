"""Recurrent actor-critic. The evaluator uses the same weights in plain JavaScript."""
from pathlib import Path
import json
import torch
from torch import nn

ROOT = Path(__file__).resolve().parent
GRID, STATE, HIDDEN = 392, 32, 32
MOVE, GUN, NM, NG = 30, 22, 5, 6
# Layout shared with engine/env.js
WIDTH = GRID + STATE + NM * MOVE + NG * GUN + 2
BASE = json.loads((ROOT / "engine/v1.json").read_text())["actor"]


def unpack(x):
    grid, state, moves, guns, counts = x.split([GRID, STATE, NM*MOVE, NG*GUN, 2], -1)
    return grid, state, moves.unflatten(-1, (NM, MOVE)), guns.unflatten(-1, (NG, GUN)), counts


class Policy(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(8, 8, 3, stride=2)
        self.conv2 = nn.Conv2d(8, 8, 2)
        self.gru = nn.GRU(32 + STATE, HIDDEN, batch_first=True)
        self.actor = nn.Sequential(nn.Linear(HIDDEN, 48), nn.Tanh(), nn.Linear(48, MOVE + GUN))
        self.value = nn.Sequential(nn.Linear(HIDDEN, 32), nn.Tanh(), nn.Linear(32, 1))
        # Residual policy starts from the trained linear baseline. Both the bias
        # and the state-dependent contribution are optimized by PPO.
        with torch.no_grad():
            self.actor[2].bias.copy_(torch.tensor(BASE[0]+[0.]*5+BASE[1]))
            nn.init.orthogonal_(self.actor[2].weight, gain=.025)

    def forward(self, obs, h0):
        """obs [batch,time,width], h0 [batch,hidden]. Split sequences at each respawn."""
        grid, state, moves, guns, counts = unpack(obs)
        cnn = torch.relu(self.conv1(grid.reshape(-1, 8, 7, 7)))
        cnn = torch.relu(self.conv2(cnn)).reshape(*obs.shape[:2], 32)
        memory, h = self.gru(torch.cat([cnn, state], -1), h0.unsqueeze(0))
        w = self.actor(memory)
        move = (moves*w[..., None, :MOVE]).sum(-1)
        gun = (guns*w[..., None, MOVE:]).sum(-1)
        move = move.masked_fill(torch.arange(NM) >= counts[..., :1], -1e9)
        gun = gun.masked_fill(torch.arange(NG) >= counts[..., 1:], -1e9)
        return move, gun, self.value(memory).squeeze(-1), h.squeeze(0)


def conditional_gun(obs, logits, action):
    """The bomb option only exists if the selected move is not idle."""
    _, _, moves, guns, _ = unpack(obs)
    idle = moves[..., 5].gather(-1, action.unsqueeze(-1)) > .5
    return logits.masked_fill(idle & (guns[..., 16] > .5), -1e9)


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
    for name in ("plan", "inference"):
        text = (ROOT / "engine" / (name+".js")).read_text()
        code.append(text.replace("export function", "function"))
    w = json.dumps(export_weights(model), separators=(",", ":"), allow_nan=False)
    src = (f"""/* METHOD
 * 方法类别: CNN + GRU + PPO
 * 核心思路: 局部空间编码，循环记忆，双动作头与合法候选过滤。
 * 数据与训练: Python / PyTorch，本地四席自博弈和历史策略对局。
 * 本版改动: 第 {iteration} 轮，导出纯 ECMAScript 推理及权重。
END */
""" + "\n".join(code) + "\nconst pilot = createDeep(" + w + ");\n"
           "function act(observation) { return pilot(observation); }\n")
    if len(src.encode()) > 4194304:
        raise ValueError("4 MiB source budget exceeded")
    Path(path).write_text(src)
