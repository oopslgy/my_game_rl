import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {Arena} from '../engine/arena.js';

test('V5 keeps waiting available under contention but clears a quiet stall',()=>{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const dir=mkdtempSync(join(tmpdir(),'agx-league-'));
  try {
    const frozen=join(dir,'v4.js'), next=join(dir,'v5.js');
    execFileSync(process.execPath,[join(root,'build-v4.js'),frozen]);
    execFileSync(process.execPath,[join(root,'build-v5.js'),frozen,next]);
    const planner=vm.runInNewContext(readFileSync(next,'utf8')+'\ncreatePlanner',{}, {timeout:2000});
    const a=new Arena(0);
    const obs=a.observe(a.tanks[0]);
    obs.map=Array.from({length:21},(_,i)=>i===0 || i===20?'s'.repeat(21):'s'+'.'.repeat(19)+'s');
    obs.pickups=[['star',5.5,2.5]];
    obs.tick=1;
    const plan=planner();
    plan(obs);
    obs.first=false;
    obs.tick=9;
    assert.deepEqual(Array.from(plan(obs).moves,m=>m.dir),[1]);
    obs.rivals=[{seat:1,x:4.5,y:4.5,cell:[4,4],hp:3,hull:1,turret:0,moving:false,effects:{}}];
    obs.tick=35;
    assert(plan(obs).moves.some(m=>m.idle));
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
