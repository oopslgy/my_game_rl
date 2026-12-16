// Keep observations local. Only print counts and the first conflicting field.
import fs from 'node:fs';
import vm from 'node:vm';
import {isDeepStrictEqual} from 'node:util';
import {Arena,checkPacket} from './arena.js';
import {makeMap} from './map.js';

const {logs,seed,ticks,spawns}=JSON.parse(fs.readFileSync(0,'utf8'));
const source=fs.readFileSync(process.argv[2],'utf8');
const report={seats:[],comparison:'observations_only'};
const ordered=[];
for(const rows of logs) {
  const {seat}=rows[0].obs.me;
  if(ordered[seat] || seat<0 || seat>3) throw Error('invalid seat');
  ordered[seat]=rows;
  const act=vm.runInNewContext(source+'\nact',Object.create(null),{timeout:2000});
  const result={seat,decisions:rows.length,invalidPackets:0};
  if(seed!==null) {
    const {map,size}=rows[0].obs;
    result.initialMapMatches=makeMap(seed,size).every((row,i)=>row===map[i]);
  }
  result.recordedActions=0;
  result.sameCommands=0;
  for (const {obs,action} of rows) {
    const packet=act(obs);
    if(!checkPacket(packet,obs.first)) result.invalidPackets++;
    if (action) {
      result.recordedActions++;
      if (isDeepStrictEqual(JSON.parse(JSON.stringify(packet.commands??[])),action.commands??[]) &&
          (!obs.first || packet.loadout===action.loadout)) result.sameCommands++;
    }
  }
  report.seats.push(result);
}
function different(a,b,key) {
  if(a===b || (typeof a==='number' && typeof b==='number' && Math.abs(a-b)<.00011)) return null;
  if(a && b && typeof a==='object' && typeof b==='object') {
    if(Array.isArray(a)!==Array.isArray(b)) return key;
    for(const child of new Set([...Object.keys(a),...Object.keys(b)])) {
      const diff=different(a[child],b[child],key+'.'+child);
      if(diff) return diff;
    }
    return null;
  }
  return key;
}
if(logs.length===4) {
  const o=ordered[0][0].obs;
  const a=new Arena(seed,{size:o.size,lives:o.me.lives,ticks});
  report.pickupSource=spawns?'public_replay':'local_rng';
  if(spawns) {
    // Replay only. Keep natural pickup collection and respawns, replacing
    // newly generated items at the end of the tick with public spawn events.
    const refresh=a.refresh.bind(a);
    a.refresh=()=>{
      const existing=new Set(a.items);
      refresh();
      a.items=a.items.filter(p=>existing.has(p)).concat(spawns[a.tick] || []);
    };
  }
  const index=[0,0,0,0];
  const players=ordered.map((rows,s)=>actual=>{
    const row=rows[index[s]++];
    const field=row?different(actual,row.obs,'obs'):'missing_decision';
    if(field && !report.mismatch) report.mismatch={seat:s,tick:actual.tick,field};
    return row?.action || {};
  });
  while(!a.done && !report.mismatch) a.step(players);
  if(!report.mismatch) for(let s=0;s<4;s++) {
    if(index[s]!==ordered[s].length) {report.mismatch={seat:s,tick:a.tick,field:'unused_rows'};break;}
  }
  report.comparison=report.mismatch?'diverged':'matched';
  report.ticks=a.tick;
}
console.log(JSON.stringify(report));
