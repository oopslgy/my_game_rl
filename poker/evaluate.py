"""Duplicate-match validation, export and paired tests on disjoint seeds."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import shutil
from statistics import mean, stdev
import subprocess

from export import export
from model import load_checkpoint

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / 'results'
GROUPS = ('examples', 'pressure', 'careful', 'unseen')
VALID = ('examples', 'pressure', 'careful')


def simulate(hero, group, seed, count):
    raw = subprocess.check_output(['node', 'match.js', hero, group, str(seed), str(count)], cwd=ROOT)
    rows = json.loads(raw)
    assert len(rows) == count and all(sum(row['scores']) == 0 for row in rows)
    assert [r['seed'] for r in rows] == list(range(seed, seed + count))
    return rows


def interval(values):
    # Unit of sampling is a whole 240-hand match (one duplicate set).
    mu = mean(values)
    half = 1.96 * stdev(values) / len(values)**.5
    return [mu - half, mu + half]


def metrics(rows):
    result = {k: mean(r[k] for r in rows) for k in ('first', 'rank', 'mbb')}
    result['mbb_ci95'] = interval([r['mbb'] for r in rows])
    result['decisions'] = sum(r['calls'] for r in rows)
    result.update({k: mean(r[k] / 240 for r in rows) for k in ('vpip', 'pfr', 'shoves')})
    return result


def dump(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')


def select(args, pool):
    from tempfile import TemporaryDirectory
    candidates = {}
    for path in args.checkpoints:
        if not path.is_file():
            raise FileNotFoundError(path)
    for path in args.checkpoints:
        _, saved = load_checkpoint(path)
        name = f"{saved['config'].get('population', 'examples')}-{saved['step']}"
        if name in candidates:
            raise ValueError(f'duplicate candidate {name}')
        with TemporaryDirectory(dir=ROOT) as tmp:
            entry = Path(tmp) / 'candidate.js'
            export(path, entry, args.temperature)
            jobs = {g: pool.submit(simulate, entry.relative_to(ROOT), g, 410000+i*10000, args.valid_n)
                    for i, g in enumerate(VALID)}
            scores = {g: metrics(job.result()) for g, job in jobs.items()}
        # Equal table weights. Give both a first-place finish and relative
        # finish vs each opponent a vote. Raw BB versus stations can dominate.
        score = mean(.5 * s['first'] + .5 * (6-s['rank'])/5 for s in scores.values())
        candidates[name] = dict(score=score, tables=scores)
        print(name, round(score, 4), ', '.join(
            f"{g} {s['first']:.1%} {s['mbb']:+.0f}" for g, s in scores.items()), flush=True)
    winner = max(candidates, key=lambda n: candidates[n]['score'])
    source = args.checkpoints[list(candidates).index(winner)]
    print('selected', winner)
    shutil.copyfile(source, RESULTS/'best.pt')
    export(source, ROOT/'agent.js', args.temperature)
    dump(RESULTS / 'selection.json', dict(winner=winner, temperature=args.temperature,
         matches_per_table=args.valid_n, seeds=[410000,420000,430000], candidates=candidates))


def test(args, pool):
    heroes = {'agent': 'agent.js', 'prior': 'prior', 'tight': 'tight'}
    out = {'matches_per_group': args.test_n,
           'sha256': hashlib.sha256((ROOT/'agent.js').read_bytes()).hexdigest(), 'groups': {}}
    for i, group in enumerate(GROUPS):
        seed = 970000 + i*10000
        jobs = {h: pool.submit(simulate, file, group, seed, args.test_n) for h, file in heroes.items()}
        rows = {h: job.result() for h, job in jobs.items()}
        table = {h: metrics(r) for h, r in rows.items()}
        table['seed_start'] = seed
        for baseline in ('prior', 'tight'):
            delta = [a['mbb'] - b['mbb'] for a, b in zip(rows['agent'], rows[baseline])]
            table['vs_'+baseline] = dict(mbb=mean(delta), ci95=interval(delta))
        print(group, ', '.join(f"{k} {table[k]['first']:.1%} {table[k]['mbb']:+.0f}"
                               for k in heroes), flush=True)
        out['groups'][group] = table
    dump(RESULTS/'evaluation.json', out)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--checkpoints', nargs='+', type=Path, help='select and replace results/best.pt and agent.js')
    p.add_argument('--temperature', type=float, default=.55)
    p.add_argument('--valid-n', type=int, default=64)
    p.add_argument('--test-n', type=int, default=160)
    p.add_argument('--jobs', type=int, default=2)
    p.add_argument('--selection-only', action='store_true')
    args = p.parse_args()
    if min(args.valid_n, args.test_n) < 2 or max(args.valid_n, args.test_n) > 10000:
        p.error('use 2 to 10000 independent matches per group')
    if args.selection_only and not args.checkpoints:
        p.error('--selection-only needs --checkpoints')
    RESULTS.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        if args.checkpoints:
            select(args, pool)
        if not args.selection_only:
            test(args, pool)
