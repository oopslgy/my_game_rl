"""Run engine tests, reproduce the export and optionally replay in QuickJS."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time

from export import export

ROOT = Path(__file__).resolve().parent
RESULTS = ROOT / 'results'


def check_runtime(src, trace):
    import quickjs
    ctx, rotation = None, -1
    total = max_step = max_init = 0.
    turns = 0
    for view, expected in trace:
        if view['rotation'] != rotation:
            rotation = view['rotation']
            t = time.process_time()
            ctx = quickjs.Context()
            ctx.set_memory_limit(134217728)
            ctx.set_max_stack_size(1048576)
            ctx.eval(src)
            fn = ctx.eval('s => JSON.stringify(act(JSON.parse(s)))')
            dt = time.process_time() - t
            max_init = max(max_init, dt)
            total += dt
        obs = json.dumps(view, separators=(',', ':'))
        t = time.process_time()
        result = fn(obs)
        dt = time.process_time() - t
        max_step = max(max_step, dt)
        total += dt
        assert json.loads(result) == expected, (result, expected, view)
        turns += 1
    assert rotation == 5 and max_step < .2 and max_init < 2 and total < 20
    return dict(calls=turns, max_init_ms=max_init*1e3, max_action_ms=max_step*1e3, cpu_s=total)


def main(check_js, save):
    src = (ROOT/'agent.js').read_bytes()
    assert len(src) <= 4194304
    subprocess.run(['node', '--check', 'agent.js'], cwd=ROOT, check=True)
    subprocess.run(['node', '--test', 'test.js'], cwd=ROOT, check=True)
    stats = dict(source_bytes=len(src), sha256=hashlib.sha256(src).hexdigest())
    selection = json.loads((RESULTS/'selection.json').read_text())
    if (RESULTS/'evaluation.json').exists():
        assert json.loads((RESULTS/'evaluation.json').read_text())['sha256'] == stats['sha256'], \
            'Evaluation is stale. Run evaluate.py again.'
    with TemporaryDirectory() as tmp:
        path = Path(tmp)
        export(RESULTS/'best.pt', path/'copy.js', selection['temperature'])
        assert (path/'copy.js').read_bytes() == src, 're-export differs'
        if check_js:
            stats['quickjs'] = {}
            for i, group in enumerate(('examples','pressure','careful','unseen')):
                trace = path/f'{group}.json'
                subprocess.run(['node','match.js','agent.js',group,str(790001+i),'1',str(trace)],
                               cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
                stats['quickjs'][group] = check_runtime(src.decode(), json.loads(trace.read_text()))
    print(json.dumps(stats, indent=2))
    if save:
        (RESULTS/'verification.json').write_text(json.dumps(stats, indent=2)+'\n')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--quickjs', action='store_true', help='requires quickjs==1.19.4')
    p.add_argument('--save', action='store_true')
    args = p.parse_args()
    main(args.quickjs, args.save)
