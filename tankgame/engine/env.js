// Batched, synchronous environment. Python selects actions, controls the
// opponent schedule and computes returns. This worker never updates weights.
import fs from 'node:fs';
import {Arena,standings,points} from './arena.js';
import {createPlanner,packetFor} from './plan.js';
import {bot,encode,WIDTH} from './bots.js';

function receive(n) {
  const b=Buffer.allocUnsafe(n);
  let p=0;
  while (p<n) {
    const got=fs.readSync(0,b,p,n-p);
    if (!got) throw Error('Python pipe closed');
    p+=got;
  }
  return b;
}
function write(b) {
  let p=0;
  while(p<b.length) p+=fs.writeSync(1,b,p,b.length-p);
}
const {games,history,specialist,version}=JSON.parse(receive(receive(4).readUInt32LE()).toString());
const v7=specialist!=null;
const shared=v7?(await import('./runtime7.js')).sharedRuntime(version):null;
const META=v7?12:10;
const stride=META+WIDTH+(v7?21:0);
const worlds=games.map(({seed,lineup,size},i)=>{
  const a=new Arena(seed,{size});
  const seats=lineup.map((name,s)=>name===null ? {idx:4*i+s,plan:v7?shared.makePlan7(specialist):createPlanner()} : null);
  const actors=lineup.map((name,s)=>name===null ? ()=>seats[s].action : bot(name,history,seed,s));
  return {a,seats,actors};
});
const buffer=new Float32Array(1+worlds.length*4*stride);
const bytes=Buffer.from(buffer.buffer);
let active=worlds;
while(active.length) {
  const requests=[];
  let count=0;
  buffer.fill(0);
  function info(idx,t,tick,rank,arena,win=0) {
    const pos=1+count++*stride;
    buffer.set([idx,tick,t.deaths,points(t),t.damage,t.hp,t.rejected,t.stars,rank,t.faults],pos);
    if(v7)buffer.set([points(t)-Math.max(...arena.tanks.filter(u=>u!==t).map(points)),win],pos+10);
    return pos+META;
  }
  for(const {a,seats,actors} of active) {
    while(!a.done) {
      const prev=requests.length;
      // Stop immediately before a tick on which one or more learners must act.
      // No world state changes between these observations and Arena.decide().
      for(const t of a.tanks) {
        const slot=seats[t.seat];
        if(!slot || !t.hp || t.queue.length || a.tick+1-t.last<2) continue;
        const obs=a.observe(t);
        obs.tick=a.tick+1;
        slot.current=slot.plan(obs);
        const offset=info(slot.idx,t,obs.tick,0,a);
        encode(slot.current,buffer,offset);
        if(v7)buffer.set(slot.current.extra,offset+WIDTH);
        requests.push(slot);
      }
      if(requests.length>prev) break;
      a.step(actors);
    }
    if(a.done) {
      const result=standings(a.tanks);
      if (result.some(t=>t.faults)) throw Error('invalid action, seed '+a.seed);
      for(const t of a.tanks) if(seats[t.seat])
        info(seats[t.seat].idx,t,a.tick,result[t.seat].rank,a,
          result[t.seat].rank===1 ? 1/result.filter(u=>u.rank===1).length : 0);
    }
  }
  buffer[0]=count;
  write(bytes.subarray(0,4*(1+count*stride)));
  if(!requests.length) break;
  const actions=receive(3*requests.length);
  requests.forEach((slot,j)=>{
    slot.action=v7 ? shared.send7(slot.current,actions[3*j],actions[3*j+1]) :
      packetFor(slot.current,actions[3*j],actions[3*j+1],actions[3*j+2]);
  });
  active=active.filter(w=>!w.a.done);
  for(const w of active) w.a.step(w.actors);
}
