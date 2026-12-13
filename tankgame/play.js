// Generate a portable, offline before/after replay from the submission file.
import fs from 'node:fs';
import vm from 'node:vm';
import {Arena,points,standings} from './engine/arena.js';
import {bot} from './engine/bots.js';

const seed=Number(process.argv[2] || 17);
const path=process.argv[3] || 'replay.html';
const act=vm.runInNewContext(fs.readFileSync('agent.js','utf8')+'\nact',Object.create(null),{timeout:2000});
function simulate(pilot) {
  const a=new Arena(seed),frames=[],maps=[];
  const bots=[pilot,...['v2','controller','ambusher'].map((name,i)=>bot(name,[],seed,i+1))];
  let version=-1;
  function record() {
    if (a.version!==version) { maps.push(a.map.slice()); version=a.version; }
    const tanks=a.tanks.map(t=>[t.x+.5+(t.tx-t.x)*t.progress/t.total,
      t.y+.5+(t.ty-t.y)*t.progress/t.total,t.hull,t.turret,t.hp,t.lives,points(t),t.stars,
      t.kills,t.shieldHp,t.effects.spawn_guard||0,t.ammo,t.skillCd,t.respawn]);
    const shots=a.shells.map(s=>[s.hx/2,s.hy/2,s.owner]);
    const bombs=a.bombs.map(b=>[b.x+.5,b.y+.5,b.fuse]);
    const items=a.items.map(p=>[p.x+.5,p.y+.5,p.kind]);
    frames.push({m:maps.length-1,tanks,shots,bombs,items});
  }
  record();
  while (!a.done) { a.step(bots); record(); }
  return {frames,maps,skill:a.tanks[0].skill,rank:standings(a.tanks).map(r=>r.rank)};
}
const data={seed,games:[simulate(bot('v2',[],seed,0)),simulate(act)]};
const html=fs.readFileSync(new URL('./engine/viewer.html',import.meta.url),'utf8');
fs.writeFileSync(path,html.replace('/*REPLAY_DATA*/',()=>JSON.stringify(data)));
console.log('Seed',seed,'→',path);
for (const [idx,g] of data.games.entries()) {
  console.log(idx ? 'V3' : 'V2',g.skill,'rank',g.rank[0],'score',g.frames.at(-1).tanks[0][6],'ticks',g.frames.length-1);
}
