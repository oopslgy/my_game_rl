import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync,mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Arena,checkPacket} from '../engine/arena.js';
import {bot} from '../engine/bots.js';
import {createV4,pathRisk} from '../engine/v4.js';

test('parallel benchmark honors custom seed, count and submission in each worker',()=>{
  const cwd = fileURLToPath(new URL('../',import.meta.url));
  const out = execFileSync(process.execPath,['compare-v4.js','agent.js','2','3199000'],{cwd});
  const report = JSON.parse(out);
  assert.equal(report.start,3199000);
  assert.equal(report.overall.pairs,8);
  assert.deepEqual(report.overall.baseline,report.overall.candidate);
});

test('a crossing during movement is distinguished from a safe wait and spawn immunity',()=>{
  const me = {cell:[10,10],x:10.5,y:10.5,moving:false,effects:{}};
  const east = {dir:1,turn:0,idle:false};
  const idle = {dir:4,turn:0,idle:true};
  const crossing = [[11.5,8.5,4,2]];
  assert.equal(pathRisk(me,east,crossing),1);
  assert.equal(pathRisk(me,idle,crossing),0);
  assert.equal(pathRisk(me,{...east,turn:2},crossing),0);
  assert.equal(pathRisk(me,idle,[[10.5,7.5,4,2]]),.45);
  me.effects.spawn_guard = 2;
  assert.equal(pathRisk(me,east,crossing),0);
});

test('standalone V4 matches source with fresh and reused seats on different maps',()=>{
  const root = fileURLToPath(new URL('../',import.meta.url));
  const dir = mkdtempSync(join(tmpdir(),'agx-v4-'));
  const output = join(dir,'candidate.js');
  let source;
  try {
    execFileSync(process.execPath,[join(root,'build-v4.js'),output]);
    source = readFileSync(output,'utf8');
  } finally {
    if (source!==undefined) unlinkSync(output);
    rmdirSync(dir);
  }
  const standalone = vm.runInNewContext(source+'\nact',Object.create(null),{timeout:2000});
  const weights = JSON.parse(source.split('const pilot = createV4(')[1].split(');')[0]);
  for (const size of [17,21,25]) {
    const a = new Arena(97+size,{size});
    const moduleAct = createV4(weights);
    const pilot = o=>{
      const packet = standalone(o);
      assert(checkPacket(packet,o.first));
      assert.deepEqual(JSON.parse(JSON.stringify(packet)),moduleAct(o));
      return packet;
    };
    a.run([pilot,bot('v2'),bot('controller'),bot('boost')]);
  }
});
