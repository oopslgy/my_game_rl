import {directPath,inBlast} from './tactics.js';

// Append corrections to the learner's observation, outside the CNN/GRU input.
// Five move offsets, five optional stall offsets, six gun offsets, five counters.
export const EXTRA7=21;
const delta7=[[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
const solid7=c=>c==='b'||c==='m'||c==='s';

// Predict two half-steps per tick. A visible projectile does not disclose
// prior bounces or penetration. Assume a standard round and static terrain.
export function trajectory7(map,shell){
  let [x,y,dir]=shell;
  let [dx,dy]=delta7[dir],bounces=0;
  const path=[];
  for(let step=1;step<=12;step++){
    x+=dx*.5; y+=dy*.5;
    path.push([x,y]);
    const a=Math.floor(x+dx*.25), b=Math.floor(y+dy*.25);
    const u=Math.floor(x-dx*.25), v=Math.floor(y-dy*.25);
    const front=map[b]?.[a], sideX=map[v]?.[a], sideY=map[b]?.[u];
    const bx=solid7(sideX),by=solid7(sideY);
    const corner=dx && dy && !solid7(front) && bx && by;
    if(!front) break;
    if(!solid7(front) && !corner) continue;
    const steel=corner ? sideX==='s'||sideY==='s' : front==='s';
    if(!steel || !dx || !dy || ++bounces>2) break;
    if(bx || !by) dx=-dx;
    if(by || !bx) dy=-dy;
  }
  return path;
}

// Simulate the rest of the ongoing step, turns, boost expiry, then a new
// step. Beyond the next decision, discount speculative hits while waiting.
export function forecast7(o,map,move,paths) {
  const m=o.me,[a,b]=m.cell, x=a+.5,y=b+.5;
  const [dx,dy]=move.idle?[0,0]:delta7[2*move.dir];
  const distance=Math.max(Math.abs(x-m.x),Math.abs(y-m.y));
  const left=m.moving ? (distance>.6?2:1) : 0;
  const boost=m.effects.boost||0, guard=m.effects.spawn_guard||0;
  const turns=move.idle?0:Math.min(move.turn,4-move.turn);
  const wait=left+Math.max(0,turns-Number(boost>left));
  const duration=boost>wait?2:3;
  let hit=0, blast=0, exposed=0;
  for(let t=1;t<=6;t++){
    if(t<=guard)continue;
    const k=Math.max(0,Math.min(1,(t-wait)/duration));
    const px=t<left?m.x+(x-m.x)*t/left:x+dx*k;
    const py=t<left?m.y+(y-m.y)*t/left:y+dy*k;
    const weight=move.idle && t>2 ? .45 : t>wait+duration+1 ? .55 : 1;
    for(const path of paths) for(let j=2*t-2;j<2*t && j<path.length;j++){
      if(Math.abs(path[j][0]-px)<.45 && Math.abs(path[j][1]-py)<.45)hit=Math.max(hit,weight);
    }
    for(const [sx,sy,fuse] of o.bombs) if(fuse===t){
      const danger=(u,v)=>inBlast(map,Math.floor(sx),Math.floor(sy),u,v);
      if((k<1 && danger(a,b)) || (k>0 && danger(a+dx,b+dy)) ||
         (t<left && danger(a-delta7[2*m.hull][0],b-delta7[2*m.hull][1]))) blast=weight;
    }
    // A rival may not have ammo or be ready. Its projected shot is a soft
    // cost only. Never fabricate an action or a rival from hidden information.
    for(const r of o.rivals){
      if(r.moving || r.effects.spawn_guard>t+3)continue;
      const [vx,vy]=delta7[r.turret];
      if(Math.abs(r.x+vx*t-px)<.45 && Math.abs(r.y+vy*t-py)<.45 &&
         directPath(map,r.cell[0],r.cell[1],r.cell[0]+vx*t,r.cell[1]+vy*t))
        exposed=Math.max(exposed,weight/(1+.2*t));
    }
  }
  return {hit,blast,exposed};
}

export function planner7(makePlan,cancel,skill,lookahead=true){
  const base=makePlan();
  let map,cell,deaths,since;
  return o=>{
    if(o.map)map=o.map;
    const p=base(o), m=o.me, here=m.cell[1]*o.size+m.cell[0];
    if(o.first || m.moving || here!==cell || deaths!==m.deaths || !p.state[1]){
      cell=here; deaths=m.deaths; since=o.tick;
    }
    const shots=o.shells.filter(s=>s[3]!==m.seat);
    const stall=p.state[1] && o.rivals.length && !shots.length && p.state[26]<=0 && o.tick-since>=12;
    const paths=shots.map(s=>trajectory7(map,s));
    const counter=shots.length?cancel(m,shots):null;
    const extra=p.extra=new Float32Array(EXTRA7);
    p.counter=counter;
    p.skillIndex=skill;
    let threat=0;
    for(let i=0;i<p.moves.length;i++){
      const row=p.rows[i];
      const risk=forecast7(o,map,p.moves[i],paths);
      if(shots.length)extra[i]=5.2*(row[10]+row[11])-22*risk.hit;
      if(lookahead)extra[i]-=9*risk.blast+(m.shieldHp?0:1.7)*risk.exposed;
      if(stall)extra[5+i]=5*row[0];
      if(counter && risk.hit)extra[16+i]=1;
      if(p.moves[i].idle)threat=Math.max(risk.hit,risk.blast,risk.exposed);
    }
    for(let j=0;j<p.features.length;j++){
      const f=p.features[j];
      if(f[0])extra[10+j]=5*(f[3]+f[2]);
      if(!f[10])continue;
      if(m.skill==='repair')extra[10+j]=2;
      if(m.skill==='shield')extra[10+j]=(m.effects.spawn_guard>2?-12:threat?6:0);
      if(m.skill==='boost')extra[10+j]=p.state[1] && p.state[2]>.16?3:0;
    }
    return p;
  };
}

export function adjust7(p,move,gun){
  const extra=p.extra;
  for(let i=0;i<move.length;i++)move[i]+=extra[i];
  if(p.moves[move.indexOf(Math.max(...move))].idle)
    for(let i=0;i<move.length;i++)move[i]+=extra[5+i];
  const mi=move.indexOf(Math.max(...move));
  for(let j=0;j<gun.length;j++){
    gun[j]+=extra[10+j];
    if(p.rows[mi][37] && p.features[j][16])gun[j]=-1e9;
    if(extra[16+mi])gun[j]=j?-1e9:0;
  }
  return mi;
}
export function packet7(pack,p,mi,gi){
  if(p.extra[16+mi]){
    if(gi!==0 || !p.counter)throw Error('Invalid counter selection');
    p.options[0]=p.counter;
  }
  return pack(p,mi,gi,p.skillIndex);
}
