// Compare a complete exported policy with the batched learner's path.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {Arena,checkPacket} from './arena.js';
import {bot,encode,WIDTH} from './bots.js';
import {sharedRuntime} from './runtime7.js';
import {EXTRA7} from './v7.js';
const {weights,skill,version}=JSON.parse(fs.readFileSync(0,'utf8'));
const shared7=sharedRuntime(version);
const si=['shield','boost','cloak','repair','pierce'].indexOf(skill);
const source=fs.readFileSync(process.argv[2],'utf8');
const act=vm.runInNewContext(source+'\nact',Object.create(null),{timeout:2000});
const base=WIDTH+EXTRA7;
let reset;
const traced=shared7.createV7(weights,si,(p,h,move,gun,mi,gi)=>{
  const row=encode(p,new Float32Array(base+46));
  row.set(p.extra,WIDTH);
  row.set(h,base);
  row.fill(-1e9,base+32,base+43);
  row.set(move,base+32);
  row.set(gun,base+37);
  row.set([mi,gi,Number(reset)],base+43);
  process.stdout.write(Buffer.from(row.buffer));
});
for(const seed of [7410000,7410001,7410002,7410003]){
  const arena=new Arena(seed);
  let deaths=-1;
  const check=o=>{
    reset=o.first || deaths!==o.me.deaths;
    deaths=o.me.deaths;
    const packet=act(o);
    assert(checkPacket(packet,o.first));
    if(o.first)assert.equal(packet.loadout,skill);
    assert.deepEqual(JSON.parse(JSON.stringify(packet)),traced(o));
    return packet;
  };
  arena.run([check,bot('v6'),bot('v6-shield'),bot('v6-boost')]);
}
