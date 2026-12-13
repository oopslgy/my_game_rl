// Fixed order shared by observation rows, checkpoint transfer and export.
export const SKILLS=['shield','boost','cloak','repair','pierce'];
export const LAYOUT={grid:392,state:72,move:38,gun:30,opening:8};
const walls=c=>c==='s'||c==='b'||c==='m';
const walkable=c=>c==='g'||c==='.';

// Test a direct path on the eight game directions. A diagonal needs two
// blocked sides to stop it. A charged shot can cross one destructible tile.
export function directPath(map,x,y,a,b,pierce=false) {
  const dx=a-x, dy=b-y, sx=Math.sign(dx), sy=Math.sign(dy);
  if ((!dx && !dy) || (dx && dy && Math.abs(dx)!==Math.abs(dy))) return false;
  while (x!==a || y!==b) {
    const front=map[y+sy]?.[x+sx], u=map[y][x+sx], v=map[y+sy]?.[x];
    if (!front) return false;
    const corner=sx && sy && walls(u) && walls(v) && !walls(front);
    if (walls(front) || corner) {
      if (!pierce || front==='s' || (corner && (u==='s'||v==='s'))) return false;
      pierce=false;
    }
    x+=sx; y+=sy;
  }
  return true;
}

export function inBlast(map,x,y,a,b) {
  const dx=a-x,dy=b-y;
  if (dx*dy || Math.abs(dx)+Math.abs(dy)>2) return false;
  if (Math.abs(dx)+Math.abs(dy)===2 && walls(map[y+dy/2][x+dx/2])) return false;
  return !walls(map[b]?.[a]);
}

// Bounded search over (cell, heading), accounting for turns and movement.
// It proves a route exists under the current observation, not that it stays open.
export function escapeTicks(map,bx,by,x,y,heading,blocked,limit=20) {
  const dirs=[[0,-1],[1,0],[0,1],[-1,0]], n=map.length;
  const q=[[x,y,heading,0]], best=new Map();
  let answer=limit+1;
  for (let i=0;i<q.length;i++) {
    const [a,b,h,t]=q[i];
    if (!inBlast(map,bx,by,a,b)) { answer=Math.min(answer,t); continue; }
    if (t+3>=answer) continue;
    for (let j=0;j<4;j++) {
      const u=a+dirs[j][0], v=b+dirs[j][1], key=v*n+u;
      if (!walkable(map[v]?.[u]) || blocked.has(key)) continue;
      const time=t+3+Math.min(Math.abs(j-h),4-Math.abs(j-h));
      if (time>=answer || time>=(best.get(4*key+j)??Infinity)) continue;
      best.set(4*key+j,time);
      q.push([u,v,j,time]);
    }
  }
  return answer;
}

export function openingFeatures(map,distance) {
  const n=map.length,c=n>>1,area=(n-2)**2;
  let grass=0,water=0,hard=0,soft=0,cover=0,open=0;
  for (let y=1;y<n-1;y++) for (let x=1;x<n-1;x++) {
    const cell=map[y][x];
    if (cell==='g') grass++;
    if (cell==='w') water++;
    if (cell==='s') hard++;
    if (cell==='b' || cell==='m') soft++;
    if (Math.abs(x-c)<=3 && Math.abs(y-c)<=3) {
      if (cell==='g' || walls(cell)) cover++;
      if (walkable(cell)) open++;
    }
  }
  return [(n-21)/4,Math.min(distance,30)/20,grass*5/area,water*5/area,
    hard*5/area,soft*5/area,cover/20,open/49];
}
