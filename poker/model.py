"""Two street-specific policy networks. Layout shared with policy.js."""
from __future__ import annotations

import torch
from torch import nn

FEATURES, ACTIONS = 42, 5
ROW_WIDTH = 2 + FEATURES + 3 * ACTIONS


class Actor(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(FEATURES, 40), nn.Tanh(),
            nn.Linear(40, 24), nn.Tanh(), nn.Linear(24, ACTIONS),
        )
        # Start from the same prior as the untrained control.
        nn.init.zeros_(self.net[-1].weight)
        nn.init.zeros_(self.net[-1].bias)

    def forward(self, x, prior):
        return prior + 4 * torch.tanh(self.net(x) / 4)

    def weights(self):
        return [[m.weight.tolist(), m.bias.tolist()] for m in self.net if isinstance(m, nn.Linear)]


def actors():
    return nn.ModuleList([Actor(), Actor()])


def load_checkpoint(path):
    saved = torch.load(path, map_location="cpu", weights_only=True)
    policy = actors()
    policy.load_state_dict(saved["model"])
    return policy.eval(), saved
