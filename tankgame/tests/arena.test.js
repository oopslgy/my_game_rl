import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Arena,checkPacket,sees,standings} from '../engine/arena.js';
import {makeMap,orbit,pythonRandom} from '../engine/map.js';

const idle=()=>({});
const all=Array(4).fill(idle);
function flat(seed=0) {
  const a=new Arena(seed);
  a.map=a.map.map((row,i)=>i && i<20 ? 's'+'.'.repeat(19)+'s' : row);
  return a;
}
function cell(t,x,y) { Object.assign(t,{x,y,tx:x,ty:y,progress:0}); }
function tile(a,x,y,c) { const r=a.map[y]; a.map[y]=r.slice(0,x)+c+r.slice(x+1); }

test('MT19937 string seed matches CPython and documented seed 17 map',()=>{
  const rnd=pythonRandom('tank-v3-map:17:21');
  assert.deepEqual([rnd(),rnd(),rnd()],[.38354047246301115,.7266042119552614,.35831881758134887]);
  const map=JSON.parse(fs.readFileSync(new URL('./seed17.json',import.meta.url)));
  assert.deepEqual(makeMap(17),map);
  const a=new Arena(17);
  let o;
  a.step([obs=>{o=obs;return {};},idle,idle,idle]);
  assert.deepEqual(o,{tick:1,first:true,size:21,center:[10.5,10.5],map,
    me:{seat:0,cell:[18,2],x:18.5,y:2.5,moving:false,hull:2,turret:5,hp:3,
      ammo:4,reload:0,fireCd:0,skillCd:0,bombCd:0,skill:null,effects:{},shieldHp:0,
      pierce:false,bombActive:false,lives:3,score:6,kills:0,deaths:0,stars:0},
    board:[0,1,2,3].map(s=>[s,6,3,1]),rivals:[],shells:[],bombs:[],pickups:[],events:[]});
  assert.equal(a.observe(a.tanks[0]).map,undefined);
});
test('all supported sizes use fourfold symmetry',()=>{
  for (const n of [17,19,21,23,25]) {
    const map=makeMap(241,n);
    for (let y=0;y<n;y++) for (let x=0;x<n;x++)
      for (const [a,b] of orbit(n,x,y)) assert.equal(map[b][a],map[y][x]);
  }
});
test('packet shape and first-only loadout',()=>{
  for (const packet of [{commands:[{type:'aim',dir:8}]},{commands:[{type:'go',side:'left'}]},
    {commands:Array(17).fill({type:'wait'})},{speech:['a','b']},{extra:true},{commands:null},
    {commands:[{type:'turn',side:'up'}]},null,[]]) assert.equal(checkPacket(packet,true),false);
  assert(checkPacket({commands:[{type:'turn',side:'left'},{type:'aim',dir:0}],loadout:'boost'},true));
  assert(!checkPacket({loadout:'shield'},false));
  const a=flat();
  a.step([()=>({commands:[{type:'go'},{type:'aim',dir:8}]}),idle,idle,idle]);
  assert.equal(a.tanks[0].faults,1); assert.equal(a.tanks[0].skill,'shield');
  assert.equal(a.tanks[0].progress,0);
});
test('queued turn, parallel turret, decision gap, continuous move and near cell',()=>{
  const a=flat(),t=a.tanks[0],trace=[];
  const bots=[o=>{
    trace.push(o);
    return o.first ? {commands:[{type:'turn',side:'right'},{type:'aim',dir:2},{type:'go'},{type:'fire'}]} : {};
  },idle,idle,idle];
  a.step(bots);
  assert.equal(t.hull,2); assert.equal(t.turret,2); assert.equal(t.progress,0);
  a.step(bots); assert.equal(t.fireCd,4); assert.equal(t.reload,11); assert.equal(t.ammo,3);
  a.step(bots);
  assert.deepEqual(trace.map(o=>o.tick),[1,3]);
  assert.deepEqual(trace[1].me.cell,[2,3]); assert.equal(trace[1].me.y,2.8333);
  assert.equal(trace[1].me.moving,true); assert.equal(trace[1].shells[0][0],3.5);
  a.step(bots); assert.equal(t.y,3); assert.equal(t.progress,0);
  while (a.tick<13) a.step(bots);
  assert.equal(t.ammo,4);
});
test('boost speeds subsequent turns, start tick counts in duration',()=>{
  const a=flat(),t=a.tanks[0];
  a.step([()=>({loadout:'boost',commands:[{type:'skill'}]}),idle,idle,idle]);
  assert.equal(t.effects.boost,39); assert.equal(t.skillCd,99);
  a.step(all);
  a.step([()=>({commands:[{type:'turn',side:'right'},{type:'go'}]}),idle,idle,idle]);
  assert.equal(t.total,2); assert.equal(t.progress,1);
  a.step(all); assert.equal(t.y,3);
});
test('frozen opponents see identical boards, movement tie uses rotating seat priority',()=>{
  const a=flat(),[t,u]=a.tanks;
  cell(u,4,2); u.hull=3;
  const go=()=>({commands:[{type:'go'}]});
  a.step([go,go,idle,idle]);
  assert.equal(u.tx,3); assert.equal(t.tx,2);
  assert.deepEqual(t.events[0],['rejected','go','blocked_tank']); assert.equal(t.faults,0);
});
test('conservative sight, hiding and grass reveal',()=>{
  const a=flat(),[t,u]=a.tanks;
  cell(u,4,4); tile(a,3,2,'b');
  assert(!sees(a.map,2,2,4,4));
  tile(a,3,2,'w'); tile(a,4,4,'g'); assert(sees(a.map,2,2,4,4));
  assert.equal(a.observe(t).rivals.length,0);
  u.reveal=2; assert.equal(a.observe(t).rivals.length,1);
  u.effects.cloak=12; assert.equal(a.observe(t).rivals.length,0);
  cell(u,3,3); assert.deepEqual(a.observe(t).rivals[0].effects,{});
});
test('projectile cancellation and brick durability, refresh map on each change',()=>{
  const a=flat(),[t,u]=a.tanks;
  cell(u,4,2); t.turret=2; u.turret=6;
  const fire=()=>({commands:[{type:'fire'}]});
  a.step([fire,fire,idle,idle]);
  assert.equal(a.shells.length,0); assert.equal(t.hp,3); assert.equal(u.hp,3);
  tile(a,3,2,'b'); a.erode([3,2,1]);
  assert.equal(a.map[2][3],'b'); assert.equal(a.version,1);
  assert.equal(a.observe(t).map[2][3],'b');
  a.erode([3,2,1]);
  assert.equal(a.observe(t).map[2][3],'.'); assert.equal(a.version,2);
});
test('previews preserve events, only the next decision receives them',()=>{
  const a=flat(),t=a.tanks[0],calls=[];
  const players=[o=>{calls.push(o.events);return {};},idle,idle,idle];
  t.events.push(['pickup','star']);
  assert.equal(a.observe(t).events.length,1);
  for(let i=0;i<3;i++) a.step(players);
  assert.deepEqual(calls,[[['pickup','star']],[]]);
});
test('diagonal reflection and one-time pierce',()=>{
  const a=flat();
  tile(a,3,3,'s'); tile(a,3,2,'s');
  const s={hx:6,hy:6,dir:3,bounces:0};
  assert(a.terrain(s,[])); assert.equal(s.dir,5); assert.equal(s.bounces,1);
  tile(a,3,3,'b'); s.dir=3; s.pierce=true;
  const changes=[]; assert(a.terrain(s,changes)); a.erode(changes);
  assert.equal(s.pierce,false); assert.equal(a.map[3][3],'.');
});
test('moving bomb uses origin, fuse and cooldown, cross stops at destructible tile',()=>{
  const a=flat(),[t,u]=a.tanks;
  a.step([()=>({commands:[{type:'go'}]}),idle,idle,idle]); a.step(all);
  a.step([()=>({commands:[{type:'bomb'}]}),idle,idle,idle]);
  assert.equal(a.bombs[0].x,2); assert.equal(a.bombs[0].fuse,19);
  cell(u,2,4); tile(a,2,3,'m');
  while (a.tick<22) a.step(all);
  assert.equal(t.hp,1); assert.equal(u.hp,3); assert.equal(a.map[3][2],'.');
  assert.equal(t.bombCd,39); assert.equal(t.bombActive,false);
});
test('spawn guard precedes shield, simultaneous hits share credit, respawn timers',()=>{
  const a=flat(),[t,u,v]=a.tanks;
  t.effects={spawn_guard:1,shield:10}; t.shieldHp=2;
  a.hits[1]=2; a.damage(); assert.equal(t.shieldHp,2); assert.equal(u.damage,2);
  a.timers(); a.hits[1]=1; a.damage(); assert.equal(t.shieldHp,1); assert.equal(t.hp,3);
  a.hits[1]=2; a.hits[2]=2; a.damage();
  assert.equal(u.kills,1); assert.equal(v.kills,1); assert.equal(t.lives,2);
  assert.deepEqual(t.events.at(-1),['died',1]);
  for (let i=0;i<30;i++) a.step(all);
  assert.equal(t.effects.spawn_guard,19); assert.equal(t.hp,3);
});
test('star and crate timing, collection and tied ranks',()=>{
  const a=flat();
  while (a.tick<50) a.step(all);
  assert.equal(a.items[0].kind,'star');
  cell(a.tanks[0],a.items[0].x,a.items[0].y); a.step(all);
  assert.equal(a.tanks[0].stars,1); assert.equal(a.items.length,0);
  while (a.tick<75) a.step(all);
  assert.equal(a.items.filter(p=>p.kind==='ammo').length,4);
  const rows=standings(a.tanks);
  assert.deepEqual(rows.map(r=>r.rank),[1,2,2,2]); assert.equal(rows[0].points,8);
});
test('idle arena runs 1200 ticks, earlier elimination ends the match',()=>{
  const a=new Arena(17);
  assert(a.run(all).every(r=>r.calls===600 && r.rank===1 && r.faults===0));
  assert.equal(a.done,'time_limit');
  const b=new Arena(17,{lives:1});
  b.hits[4]=3; b.hits[8]=3; b.hits[12]=3; b.step(all);
  assert.equal(b.done,'last_standing'); assert.equal(b.tick,1);
});
