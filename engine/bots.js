import fs from 'node:fs';
import {createPilot} from './policy.js';
import {createPlanner,packetFor} from './plan.js';
import {createDeep} from './inference.js';
import {variant} from './league.js';
import {challenger} from './challenger.js';

const baseline=JSON.parse(fs.readFileSync(new URL('v1.json',import.meta.url))).actor;
export function bot(kind,history=[]) {
  if (kind==='v1') return createPilot(baseline);
  if (typeof kind==='number') return createDeep(history[kind],createPlanner(),packetFor);
  if (['boost','shield','repair'].includes(kind)) return challenger(kind);
  return variant(kind);
}

export function encode(p,x,offset=0) {
  if (p.rows.length>5 || p.features.length>6 || p.state.length!==32) throw Error('unexpected plan');
  x.set(p.grid,offset);
  x.set(p.state,offset+392);
  p.rows.forEach((r,i)=>x.set(r,offset+424+i*30));
  p.features.forEach((r,i)=>x.set(r,offset+574+i*22));
  x[offset+706]=p.rows.length; x[offset+707]=p.features.length;
  return x;
}
