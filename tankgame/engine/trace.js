// Exercise the untouched submission in an isolated JS context. Compare commands
// with a traced execution and stream its inputs, scores and hidden state to Python.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {Arena,checkPacket} from './arena.js';
import {encode,bot} from './bots.js';
import {createPlanner,packetFor} from './plan.js';
import {createDeep} from './inference.js';

const source=fs.readFileSync(process.argv[2],'utf8');
assert(Buffer.byteLength(source)<=4194304);
const act=vm.runInNewContext(source+'\nact',Object.create(null),{timeout:2000});
const w=JSON.parse(fs.readFileSync(0,'utf8'));
let first=false;
const traced=createDeep(w,createPlanner(),packetFor,(p,h,move,gun,mi,gi)=>{
  const x=encode(p,new Float32Array(754));
  x.set(h,708); x.set(move,740); x.set(gun,745);
  x[751]=mi; x[752]=gi; x[753]=Number(first);
  process.stdout.write(Buffer.from(x.buffer));
});
for (const size of [17,19,21,23,25]) for (const seed of [17,29,43]) {
  const a=new Arena(seed,{size});
  let last=-1;
  const verify=o=>{
    first=o.first || last!==o.me.deaths; last=o.me.deaths;
    const p=act(o);
    assert(checkPacket(p,o.first));
    assert.equal(Object.hasOwn(p,'loadout'),o.first);
    assert.deepEqual(JSON.parse(JSON.stringify(p)),traced(o));
    return p;
  };
  a.run([verify,bot('v1'),bot('duelist'),bot('v1')]);
}
