import test from 'node:test';
import assert from 'node:assert/strict';
import {trajectory7,forecast7,EXTRA7} from '../engine/v7.js';
import {shared7} from '../engine/runtime7.js';
import {Arena} from '../engine/arena.js';

const map=Array.from({length:21},(_,i)=>i===0 || i===20?'s'.repeat(21):'s'+'.'.repeat(19)+'s');
const idle={idle:true,dir:4,turn:0};
const east={idle:false,dir:1,turn:0};
function obs(){
  return {me:{x:10.5,y:10.5,cell:[10,10],hull:1,effects:{},moving:false},bombs:[],rivals:[]};
}
test('half-step projection stops at a wall and reflects a diagonal off steel',()=>{
  const wall=map.slice();
  wall[10]=wall[10].slice(0,11)+'s'+wall[10].slice(12);
  assert.deepEqual(trajectory7(wall,[10.5,10.5,2,1]),[[11,10.5]]);
  assert.deepEqual(trajectory7(wall,[10.5,10.5,3,1]).slice(0,2),[[11,11],[11.5,11.5]]);
  wall[11]=wall[11].slice(0,11)+'s'+wall[11].slice(12);
  assert.deepEqual(trajectory7(wall,[10.5,10.5,3,1]).slice(0,2),[[11,11],[10.5,11.5]]);
});
test('forecast distinguishes unfinished movement, boost, guard and timed blast',()=>{
  const o=obs(),path=[trajectory7(map,[11.5,9.5,4,1])];
  assert.equal(forecast7(o,map,east,path).hit,0);
  o.me.effects.boost=5;
  const crossing=[trajectory7(map,[11.5,8.5,4,1])];
  assert.equal(forecast7(o,map,east,crossing).hit,1);
  o.me.effects.spawn_guard=4;
  assert.equal(forecast7(o,map,east,crossing).hit,0);
  o.me.effects={};o.me.moving=true;o.me.x=9.8333;
  assert.equal(forecast7(o,map,east,crossing).hit,0);
  o.bombs=[[9.5,10.5,1,1]];
  assert.equal(forecast7(o,map,idle,[]).blast,1);
  o.bombs[0][2]=7;
  assert.equal(forecast7(o,map,idle,[]).blast,0);
});
test('specialists use their assigned skill, including index zero',()=>{
  const a=new Arena(18),o=a.observe(a.tanks[0]);
  for(const [i,skill] of [[0,'shield'],[1,'boost'],[3,'repair']]){
    const plan=shared7.makePlan7(i)(o);
    assert.equal(plan.extra.length,EXTRA7);
    assert.equal(shared7.send7(plan,0,0).loadout,skill);
  }
});
