import test from 'node:test';
import assert from 'node:assert/strict';
import {adjust8} from '../engine/v8.js';
import {safety8} from '../engine/safety8.js';
import {Arena} from '../engine/arena.js';
import {sharedRuntime} from '../engine/runtime7.js';

const ground=Array(21).fill('.'.repeat(21));
function setup(){
  const o={me:{seat:1,cell:[10,10],x:10.5,y:10.5,effects:{}},rivals:[],bombs:[],shells:[]};
  const p={moves:[{idle:true,turn:0},{idle:false,dir:1,turn:0}],extra:new Float32Array(21)};
  return {o,p};
}
test('own returning round is avoided without a counter or repeated enemy penalty',()=>{
  const {o,p}=setup();
  o.shells=[[10.5,8.5,4,0]];
  assert.equal(safety8(o,p,ground).extra[0],0);
  o.shells[0][3]=1;
  safety8(o,p,ground);
  assert.equal(p.extra[0],-22);
  assert.equal(p.extra[1],0);
  assert.equal(p.extra[16],0);
  o.me.effects.spawn_guard=4;
  const fresh=setup().p;
  assert.equal(safety8(o,fresh,ground).extra[0],0);
});
test('own outbound round can reflect back only when terrain permits',()=>{
  const {o,p}=setup();
  o.shells=[[11.5,11.5,3,1]];
  assert.equal(safety8(o,p,ground).extra[0],0);
  const wall=ground.slice();
  wall[12]='.'.repeat(12)+'s'+'.'.repeat(8);
  assert(safety8(o,p,wall).extra[0]<0);
});
test('blast preference respects walls and only affects the 6 to 14 tick window',()=>{
  for(const fuse of [5,6,14,15]){
    const {o,p}=setup();
    o.bombs=[[10.5,8.5,fuse,0]];
    safety8(o,p,ground);
    assert.equal(p.extra[0],fuse>=6 && fuse<=14?-5:0);
    assert.equal(p.extra[1],0);
    const wall=ground.slice();
    wall[9]='.'.repeat(10)+'b'+'.'.repeat(10);
    assert.equal(safety8(o,setup().p,wall).extra[0],0);
  }
});
test('V8 retains the latest map when a subsequent observation omits it',()=>{
  const arena=new Arena(901);
  const obs=arena.observe(arena.tanks[0]);
  const plan=sharedRuntime(8).makePlan7(3);
  plan(obs);
  obs.tick+=2;
  obs.first=false;
  delete obs.map;
  obs.shells=[[obs.me.x,obs.me.y-1,4,0]];
  const p=plan(obs);
  assert.equal(p.extra[p.moves.findIndex(m=>m.idle)],-22);
});

function sample(){
  const m={skill:'repair',seat:0,score:8,effects:{},hp:3,skillCd:60,ammo:3,fireCd:0};
  const o={tick:850,me:m,rivals:[{}],board:[[0,8],[1,8],[2,6],[3,6]]};
  const p={rows:[Array(38).fill(0),Array(38).fill(0)],state:Array(72).fill(0),extra:new Float32Array(21)};
  p.rows[0][14]=1;
  p.rows[1][8]=1;
  return {m,o,p};
}

test('spacing respects protection, cooldown and existing action constraints',()=>{
  const {m,o,p}=sample();
  p.extra[0]=-22;
  p.extra[16]=1;
  m.fireCd=1;
  assert.equal(adjust8(o,p).extra[0],-22);
  m.fireCd=2;
  m.effects.spawn_guard=2;
  assert.equal(adjust8(o,p).extra[0],-22);
  m.effects.spawn_guard=0;
  const {extra}=adjust8(o,p);
  assert(extra[0]<-22 && extra[1]>0);
  assert.equal(extra[16],1);
  assert.equal(p.rows.length,2);
});

test('late defense is restricted to a strict lead over every rival',()=>{
  const {m,o,p}=sample();
  m.score=12;
  o.tick=900;
  assert.equal(adjust8(o,p).extra[0],0);
  m.score=13;
  assert(adjust8(o,p).extra[0]<0);
  p.extra.fill(0);
  o.tick=1100;
  o.board[3][1]=13;
  assert.equal(adjust8(o,p).extra[0],0);
  o.board[3][1]=12;
  assert(adjust8(o,p).extra[0]<0);
});

test('a repair detour requires low HP, enough cooldown and a nearby pickup',()=>{
  const {m,o,p}=sample();
  o.rivals=[];
  p.rows[1][16]=1;
  m.hp=1;
  assert.equal(adjust8(o,p).extra[1],0);
  p.state[30]=1;
  m.skillCd=11;
  assert.equal(adjust8(o,p).extra[1],0);
  m.skillCd=12;
  assert.equal(adjust8(o,p).extra[1],2);
  o.tick=1050;
  p.extra.fill(0);
  assert.equal(adjust8(o,p).extra[1],0);
});

test('shared V8 planner and standalone adjustment agree',()=>{
  const a=new Arena(17);
  const obs=a.observe(a.tanks[0]);
  obs.me.skill='repair';
  obs.me.hp=1;
  obs.me.skillCd=42;
  obs.pickups=[['repair',3.5,2.5]];
  const p=sharedRuntime(7).makePlan7(3)(obs);
  const v8=sharedRuntime('defense').makePlan7(3)(obs);
  assert.deepEqual(v8.extra,adjust8(obs,p).extra);
});
