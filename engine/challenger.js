// A separately written scripted opponent, excluded from training and validation.
// Route from the tank toward the closest objective with BFS. Drive continuously,
// choose the nearest rival and activate the equipped skill on contact.
import {hull,passable} from './map.js';

export function challenger(skill) {
  let grid,goal,cache;
  return o=>{
    const m=o.me, commands=[],out={commands};
    if (o.first) out.loadout=skill;
    if (o.map) { grid=o.map; cache=null; }
    const n=o.size, p=o.pickups.find(p=>p[0]==='star');
    const to=p ? Math.floor(p[1])+Math.floor(p[2])*n : (n*n-1)/2;
    if (!cache || to!==goal) {
      goal=to; cache=new Int16Array(n*n).fill(2000); cache[to]=0;
      const q=[to];
      for (let h=0;h<q.length;h++) {
        const j=q[h];
        for (const d of [1,-1,n,-n]) {
          const k=j+d;
          if (cache[k]===2000 && passable(grid[Math.floor(k/n)][k%n])) {
            cache[k]=cache[j]+1; q.push(k);
          }
        }
      }
    }
    const [x,y]=m.cell;
    const dist=r=>Math.abs(m.x-r.x)+Math.abs(m.y-r.y);
    const rival=o.rivals.slice().sort((a,b)=>dist(a)-dist(b))[0];
    if (m.skillCd===0 && (skill==='boost' || (skill==='repair' ? m.hp<3 : !!rival))) {
      commands.push({type:'skill'});
    } else if (rival) {
      const dir=Math.round(Math.atan2(rival.x-m.x,m.y-rival.y)*4/Math.PI+8)%8;
      if (m.turret!==dir) commands.push({type:'aim',dir});
      if (m.ammo>0 && m.fireCd===0) commands.push({type:'fire'});
    }
    let best=Infinity, turn=-1;
    for (const rot of [0,1,3,2]) {
      const [dx,dy]=hull[(m.hull+rot)%4],a=x+dx,b=y+dy;
      if (!passable(grid[b][a]) || o.rivals.some(r=>r.cell[0]===a && r.cell[1]===b)) continue;
      const cost=cache[b*n+a]+Number(rot!==0)*.25;
      if (cost<best) { best=cost; turn=rot; }
    }
    if (turn!==-1 && x+y*n!==to) {
      if (turn!==0) commands.push({type:'turn',side:turn===3?'left':'right'});
      if (turn===2) commands.push({type:'turn',side:'right'});
      commands.push({type:'go'});
    }
    return out;
  };
}
