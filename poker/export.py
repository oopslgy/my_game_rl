"""Export a portable, dependency-free AGX strategy."""
import argparse
import json
from pathlib import Path

from model import load_checkpoint

ROOT = Path(__file__).resolve().parent


def export(checkpoint, output, temperature=.55):
    if not .05 <= temperature <= 1.5:
        raise ValueError('temperature must be in [0.05, 1.5]')
    policy, saved = load_checkpoint(checkpoint)
    layers = [m.weights() for m in policy]
    header = f"""/* METHOD
Category: Reinforcement learning for six-handed duplicate no-limit hold'em.
Approach: Masked residual policies for preflop and postflop with five action
slots. Public-card equity features and a deterministic mixed policy.
Data & training: {saved['hands']} simulated hands, {saved['step']} Python/PyTorch policy
updates using full-action Monte Carlo returns against the three reference
styles, additional local policies and self-play. No private match data.
Changes: Only own cards and public current-hand information. No persistent
opponent identifiers or cross-rotation state. Targets are street totals.
END */
"""
    weights = json.dumps(layers, separators=(',', ':'), allow_nan=False)
    pre = (ROOT / 'preflop.json').read_text().strip()
    text = (header + (ROOT / 'cards.js').read_text() +
            f'\nconst PREFLOP={pre};\nconst MODELS={weights};\nconst TEMPERATURE={temperature};\n' +
            (ROOT / 'policy.js').read_text())
    if len(text.encode()) > 4194304:
        raise ValueError('source limit exceeded')
    output.write_text(text)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('checkpoint', type=Path, nargs='?', default=ROOT / 'results/best.pt')
    p.add_argument('--out', type=Path, default=ROOT / 'agent.js')
    p.add_argument('--temperature', type=float, default=.55)
    args = p.parse_args()
    export(args.checkpoint, args.out, args.temperature)
