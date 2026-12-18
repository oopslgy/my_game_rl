import fs from 'node:fs';
import vm from 'node:vm';
import {createPilot} from './policy.js';
import {createPlanner,packetFor,LAYOUT} from './plan.js';
import {createDeep} from './inference.js';
import {variant} from './league.js';
import {challenger} from './challenger.js';
import {pythonRandom} from './map.js';

const baseline=JSON.parse(fs.readFileSync(new URL('v1.json',import.meta.url))).actor;
export const REFERENCES=['rusher','sniper','controller','ambusher'];
// Only the reviewed local files below are executable. This is not a sandbox.
// Cache compiled code, never a seat's mutable variables or random stream.
const factories=new Map();
function fromFile(kind,seed,seat) {
  if (!factories.has(kind)) {
    const frozen = {v2:'../baselines/v2/agent.js',v3:'../agent.js',v4:'../candidate.js',v5:'../v5.js',v6:'../v6.js',v7:'../v7.js'};
    const path=frozen[kind] || 'references/'+kind+'.js';
    const src=fs.readFileSync(new URL(path,import.meta.url),'utf8');
    factories.set(kind,new vm.Script('(function(Math){"use strict";\n'+src+'\nreturn act;})',
      {filename:path}).runInThisContext());
  }
  const math=Object.create(Math);
  math.random=pythonRandom('opponent:'+seed+':'+seat);
  return factories.get(kind)(math);
}

export function bot(kind,history=[],seed=0,seat=0) {
  if (/^v[3567]-(shield|boost)$/.test(kind)) {
    const pilot=fromFile(kind.slice(0,2),seed,seat);
    return obs=>{
      const packet=pilot(obs);
      if (obs.first) packet.loadout=kind.slice(3);
      return packet;
    };
  }
  if (kind==='v1') return createPilot(baseline);
  if (['v2','v3','v4','v5','v6','v7'].includes(kind) || REFERENCES.includes(kind)) return fromFile(kind,seed,seat);
  if (typeof kind==='number') return createDeep(history[kind],createPlanner(),packetFor);
  if (['boost','shield','repair'].includes(kind)) return challenger(kind);
  return variant(kind);
}

const {grid,state,move,gun}=LAYOUT;
export const WIDTH=grid+state+5*move+6*gun+2;
export function encode(p,x,offset=0) {
  if (p.rows.length>5 || p.features.length>6 || p.state.length!==state ||
      p.grid.length!==grid || p.rows[0].length!==move || p.features[0].length!==gun)
    throw Error('unexpected plan');
  x.set(p.grid,offset);
  x.set(p.state,offset+grid);
  const base=offset+grid+state;
  p.rows.forEach((r,i)=>x.set(r,base+i*move));
  p.features.forEach((r,i)=>x.set(r,base+5*move+i*gun));
  x[offset+WIDTH-2]=p.rows.length; x[offset+WIDTH-1]=p.features.length;
  return x;
}
