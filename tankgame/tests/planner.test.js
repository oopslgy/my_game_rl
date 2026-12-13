import test from 'node:test';
import assert from 'node:assert/strict';
import {Arena,checkPacket} from '../engine/arena.js';
import {bot,REFERENCES,encode,WIDTH} from '../engine/bots.js';
import {SKILLS,createPlanner,packetFor} from '../engine/plan.js';
import {directPath,escapeTicks,inBlast} from '../engine/tactics.js';

function fixture() {
  const a=new Arena(17);
  a.map=Array.from({length:21},(_,i)=>i===0||i===20?'s'.repeat(21):'s'+'.'.repeat(19)+'s');
  Object.assign(a.tanks[0],{x:10,y:10,tx:10,ty:10,hull:1,turret:2,skill:'shield'});
  const o=a.observe(a.tanks[0]);
  o.tick=1;
  return o;
}
function rival(x,y,seat=1) {
  return {x:x+.5,y:y+.5,seat,cell:[x,y],moving:false,hp:2,hull:1,turret:6,effects:{}};
}
const has=(p,type)=>p.options.some(commands=>commands.some(c=>c.type===type));
const put=(map,x,y,t)=>map[y]=map[y].slice(0,x)+t+map[y].slice(x+1);

test('reference bots run independently per seat and replay with identical seeds',()=>{
  const run=()=>{
    const a=new Arena(319,{ticks:300});
    const result=a.run(REFERENCES.map((name,i)=>bot(name,[],319,i)));
    assert.deepEqual(a.tanks.map(t=>t.skill),['boost','pierce','shield','cloak']);
    assert(result.every(t=>!t.faults && t.calls));
    return result;
  };
  assert.deepEqual(run(),run());
  const a=new Arena(21),o=a.observe(a.tanks[0]);
  const one=bot('ambusher',[],21,0),two=bot('ambusher',[],21,0);
  const first=one(o); one({...o,first:false,tick:17});
  assert.deepEqual(first,two(o));
});

test('loadout only appears once, and all five skills have conditional candidates',()=>{
  for (const [si,skill] of SKILLS.entries()) {
    const o=fixture(),plan=createPlanner();
    o.me.skill=null;
    const first=plan(o),p=packetFor(first,0,0,si);
    assert.equal(p.loadout,skill);
    assert(checkPacket(p,true));
    assert(!has(first,'skill'));
    o.first=false; o.tick=3; o.me.hp=2; o.me.skill=skill; o.rivals=[rival(12,10)];
    const next=plan(o);
    const gi=next.options.findIndex(cmd=>cmd[0]?.type==='skill');
    assert(gi>0,skill);
    assert.equal(next.features[gi][22+si],1);
    assert.equal(next.state[50+si],1);
    assert(!('loadout' in packetFor(next,0,gi,si)));
    if (skill==='repair') { o.me.hp=3; assert(!has(plan(o),'skill')); }
    if (skill==='pierce') { o.me.pierce=true; assert(!has(plan(o),'skill')); }
    o.me.skillCd=1;
    assert(!has(plan(o),'skill'));
  }
});

test('seat history decays, does not create targets and clears on death or a new game',()=>{
  const o=fixture(),plan=createPlanner();
  o.rivals=[rival(11,10,3),rival(13,10,1)];
  const p=plan(o);
  assert.equal(p.state[32],3/21);
  assert.equal(p.state[44],1/21);
  o.rivals=[]; o.first=false; delete o.map; o.tick=16;
  const stale=plan(o);
  assert.equal(stale.state[34],.5);
  assert(stale.rows.some(row=>row[35]>0));
  assert(!has(stale,'fire'));
  assert(!has(stale,'aim'));
  o.board[3][3]=0;
  assert.equal(plan(o).state[46],0);
  o.tick=31;
  assert.equal(plan(o).state[34],0);
  o.rivals=[rival(11,10)]; o.tick++; plan(o);
  o.me.deaths++; o.rivals=[];
  assert.equal(plan(o).state[34],0);
  o.rivals=[rival(11,10)]; plan(o);
  assert.equal(plan(fixture()).state[34],0);
});

test('resource race, supply paths, center coverage and map update are encoded',()=>{
  const o=fixture(),plan=createPlanner();
  o.me.hp=2; o.me.ammo=1;
  o.pickups=[['star',14.5,10.5],['ammo',10.5,8.5],['repair',10.5,12.5]];
  o.rivals=[rival(15,10)];
  const p=plan(o);
  assert(p.state[59]<0);
  const rows=Object.fromEntries(p.moves.map((m,i)=>[m.dir,p.rows[i]]));
  assert(rows[0][33]>0 && rows[2][34]>0 && rows[1][32]>0);
  assert(rows[1][30]<0);
  assert(encode(p,new Float32Array(WIDTH)).every(Number.isFinite));
  o.first=false; o.tick=3; put(o.map,11,10,'s');
  const next=plan(o);
  assert(!next.moves.some(m=>m.dir===1));
  assert(next.state[2]>p.state[2]);
});

test('interception checks alignment, barriers, diagonal corners, guard and pierce',()=>{
  const o=fixture(),m=o.map;
  assert(!directPath(m,10,10,11,12));
  put(m,11,10,'b');
  assert(!directPath(m,10,10,13,10));
  assert(directPath(m,10,10,13,10,true));
  assert(directPath(m,10,10,12,12));
  put(m,10,11,'s');
  assert(!directPath(m,10,10,12,12,true));
  put(m,12,10,'m');
  assert(!directPath(m,10,10,13,10,true));
  o.rivals=[rival(13,10)];
  assert(!has(createPlanner()(o),'fire'));
  put(m,12,10,'.'); o.me.pierce=true;
  assert(has(createPlanner()(o),'fire'));
  o.rivals[0].effects.spawn_guard=12;
  assert(!has(createPlanner()(o),'fire'));
  const lead=fixture();
  lead.rivals=[{...rival(13,11),hull:0,moving:true,y:11.83}];
  assert(createPlanner()(lead).features.some(f=>f[6]===1));
});

test('bomb masks respect barriers, dead ends and all-moves-dangerous fallback',()=>{
  const o=fixture(),blocked=new Set();
  o.rivals=[rival(12,10)];
  const p=createPlanner()(o),bomb=p.options.findIndex(q=>q[0]?.type==='bomb');
  assert(bomb>=0);
  assert.throws(()=>packetFor(p,p.moves.findIndex(m=>m.idle),bomb),/masked/);
  assert(escapeTicks(o.map,10,10,11,10,1,blocked)<=6);
  put(o.map,11,10,'s');
  assert(!inBlast(o.map,10,10,12,10));
  o.map=o.map.map(()=>'s'.repeat(21));
  put(o.map,10,10,'.'); put(o.map,10,11,'.');
  assert(!has(createPlanner()(o),'bomb'));
  o.bombs=[[10.5,10.5,1,1]];
  assert(createPlanner()(o).rows.length>0);
  const other=fixture();
  other.bombs=[[10.5,10.5,7,1]];
  const safe=createPlanner()(other);
  assert(safe.rows.length && safe.rows.every(f=>f[36]===0));
  assert(!safe.moves.some(m=>m.idle));
});
