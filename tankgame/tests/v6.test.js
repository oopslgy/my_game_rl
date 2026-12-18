import test from 'node:test';
import assert from 'node:assert/strict';
import {createStallBreaker} from '../engine/v6.js';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import vm from 'node:vm';
import {Arena,checkPacket} from '../engine/arena.js';
import {bot} from '../engine/bots.js';

const root=fileURLToPath(new URL('../',import.meta.url));
test('ablation propagates frozen V5 to all four arms and all six groups',()=>{
  const report=JSON.parse(execFileSync(process.execPath,['compare-v4.js','v5.js','2','6399000',
    'ablate','v5.js','v5.js'],{cwd:root}));
  assert.equal(report.overall.pairs,12);
  assert.equal(report.overall.delta,0);
  assert.equal(new Set(report.sha256).size,1);
  for (const set of Object.values(report.ablation)) {
    for (const contrast of Object.values(set)) {
      assert.deepEqual(contrast.baseline,contrast.candidate);
      assert.deepEqual(contrast.ci95,[0,0]);
    }
  }
});

function scenario() {
  const o={first:true,size:21,tick:100,me:{cell:[9,9],moving:false,deaths:0},rivals:[{}]};
  const plan={state:Array(27).fill(0),moves:[{idle:false},{idle:true}],rows:[[1],[0]]};
  plan.state[1]=1;
  const adjust=createStallBreaker();
  const pick=(selected=1,incoming=[],scores=[0,4])=>adjust(o,plan,scores,selected,incoming);
  assert.equal(pick(),1);
  o.first=false;
  return {o,plan,pick};
}
test('stall rule respects the score, incoming shells, planner and time threshold',()=>{
  const {o,plan,pick}=scenario();
  o.tick=111;assert.equal(pick(),1);
  o.tick=112;assert.equal(pick(),0);
  plan.state[26]=.05;assert.equal(pick(),1);
  plan.state[26]=-.05;assert.equal(pick(),0);
  assert.equal(pick(1,[[9.5,8.5,4,3]]),1);
  assert.equal(pick(1,[],[-3,4]),1);
  assert.equal(pick(0,[],[-3,4]),0);
  o.rivals=[];assert.equal(pick(),1);
});
test('movement, respawn, losing the target and a new match reset idle time',()=>{
  for(const key of ['moving','location','death','star','first']){
    const {o,plan,pick}=scenario();
    o.tick=117;
    if(key==='moving')o.me.moving=true;
    if(key==='location')o.me.cell=[9,8];
    if(key==='death')o.me.deaths++;
    if(key==='star')plan.state[1]=0;
    if(key==='first')o.first=true;
    assert.equal(pick(),1);
    o.first=false;plan.state[1]=1;o.me.moving=false;
    o.tick+=2;assert.equal(pick(),1);
    o.tick+=10;assert.equal(pick(),0);
  }
});
test('V6 builder preserves network weights and generates a legal standalone agent',()=>{
  const dir=mkdtempSync(join(tmpdir(),'agx-v6-'));
  try{
    const output=join(dir,'candidate.js');
    execFileSync(process.execPath,['build-v6.js','v5.js',output],{cwd:root});
    const source=readFileSync(output,'utf8');
    const weights=s=>s.split('const pilot = createV4(')[1].split(');')[0];
    assert.equal(weights(source),weights(readFileSync(join(root,'v5.js'),'utf8')));
    const act=vm.runInNewContext(source+'\nact',Object.create(null),{timeout:2000});
    const pilot=o=>{const p=act(o);assert(checkPacket(p,o.first));return p;};
    for(const seed of [6235000,6235001]){
      const arena=new Arena(seed,{ticks:300});
      const result=arena.run([pilot,bot('v5'),bot('v5-shield'),bot('v5-boost')]);
      assert(result.every(p=>!p.faults));
    }
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
