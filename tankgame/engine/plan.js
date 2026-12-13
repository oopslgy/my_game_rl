import {SKILLS,LAYOUT,directPath,inBlast,escapeTicks,openingFeatures} from './tactics.js';
export {SKILLS,LAYOUT};
// Observations and action candidates shared by the simulator and the submission.
export function createPlanner() {
  const H=[[0,-1],[1,0],[0,1],[-1,0]];
  const D=[[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
  const open=c=>c==='.' || c==='g';
  const abs=Math.abs, min=Math.min, max=Math.max, floor=Math.floor;
  let map,fields,seen,n,previousDeaths,tracks,opening;
  let goal, closest, since, lastPos, holdSince;
  function field(x,y) {
    const key=y*n+x;
    if (fields[key]) return fields[key];
    const f=new Int16Array(n*n), q=new Int16Array(n*n);
    f.fill(999); f[key]=0; q[0]=key;
    let tail=1;
    for (let i=0; i<tail; i++) {
      const at=q[i], row=floor(at/n), col=at%n, cost=f[at]+1;
      for (let k=0;k<4;k++) {
        const a=col+H[k][0], b=row+H[k][1], next=b*n+a;
        if (f[next]===999 && open(map[b][a])) {
          f[next]=cost; q[tail++]=next;
        }
      }
    }
    return fields[key]=f;
  }
  // Estimate where a moving rival finishes its current step, then extrapolate
  // up to one more step if clear. Do not consult hidden simulation state.
  function target(r) {
    const h=H[r.hull], speed=r.effects.boost ? 2 : 3;
    const x=r.moving ? Math.round(r.x-.5+.49*h[0]) : floor(r.x);
    const y=r.moving ? Math.round(r.y-.5+.49*h[1]) : floor(r.y);
    const advance=r.moving && open(map[y+h[1]]?.[x+h[0]]);
    return [x,y,advance ? x+h[0] : x,advance ? y+h[1] : y,speed];
  }
  function danger(o,x,y,time) {
    let shot=0,bomb=0;
    for (const s of o.shells) {
      if (s[3]===o.me.seat) continue;
      const vx=D[s[2]][0],vy=D[s[2]][1],dx=x+.5-s[0],dy=y+.5-s[1];
      const dt=max(abs(dx),abs(dy));
      if (dt>=time-1 && dt<=time+2 && abs(dx-vx*dt)<.5 && abs(dy-vy*dt)<.5) shot=1;
    }
    for (const b of o.bombs) {
      const dx=abs(floor(b[0])-x),dy=abs(floor(b[1])-y);
      if (dx*dy===0 && dx+dy<=2 && inBlast(map,floor(b[0]),floor(b[1]),x,y) && b[2]>=time-1 && b[2]<=time+5)
        bomb=max(bomb,b[2]<=time+2 ? 1 : .5);
    }
    return [shot,bomb];
  }
  return function decide(o) {
    const m=o.me, tick=o.tick;
    if (o.first || !seen) {
      n=o.size; map=null; tracks=[]; opening=null; seen=new Int32Array(n*n); seen.fill(-100);
      previousDeaths=m.deaths; goal=-1; lastPos=-1;
    }
    if (m.deaths!==previousDeaths) { tracks=[]; seen.fill(-100); previousDeaths=m.deaths; goal=-1; lastPos=-1; }
    if (o.map) { map=o.map; fields=[]; }
    if (!map) throw Error("first observation requires map");
    const [x,y]=m.cell, pos=y*n+x, c=n>>1;
    seen[pos]=tick;
    let sx=c,sy=c,star=false,heal=null,resupply=null,distRepair=999,distAmmo=999;
    for (const p of o.pickups) {
      if (p[0]==='star') { sx=floor(p[1]); sy=floor(p[2]); star=true; }
      if (p[0]==='repair' && m.hp<3) {
        const f=field(floor(p[1]),floor(p[2]));
        if (f[pos]<distRepair) { distRepair=f[pos]; heal=f; }
      }
      if (p[0]==='ammo' && m.ammo<4) {
        const f=field(floor(p[1]),floor(p[2]));
        if (f[pos]<distAmmo) { distAmmo=f[pos]; resupply=f; }
      }
    }
    const path=field(sx,sy);
    if (!opening) opening=openingFeatures(map,field(c,c)[pos]);
    const rivals=o.rivals, future=rivals.map(target);
    // Only public board and sightings update memory. Never turn an estimated
    // position into an occupied tile, a visible rival or a target candidate.
    const blocked=new Set(), memory=[], context=[];
    for (let i=0;i<rivals.length;i++) {
      const r=rivals[i], [a,b]=future[i];
      blocked.add(r.cell[1]*n+r.cell[0]); blocked.add(b*n+a);
      tracks[r.seat]={a,b,tick,h:r.hull,hp:r.hp,moving:r.moving,boost:r.effects.boost||0,
        lives:o.board.find(row=>row[0]===r.seat)?.[2]};
    }
    for (let seat=0;seat<4;seat++) {
      if (seat===m.seat) continue;
      const row=o.board.find(r=>r[0]===seat);
      let t=tracks[seat];
      if (t && (!row?.[3] || row[2]!==t.lives || tick-t.tick>=30)) t=tracks[seat]=null;
      if (!t) { context.push(0,0,0,0,0,0); continue; }
      const age=tick-t.tick, conf=1-age/30;
      const [dx,dy]=H[t.h];
      let a=t.a,b=t.b;
      const steps=t.moving ? min(2,floor(age/(t.boost ? 2 : 3))) : 0;
      for (let j=0;j<steps && open(map[b+dy]?.[a+dx]);j++) { a+=dx; b+=dy; }
      memory.push({a,b,conf,age,boost:max(0,t.boost-age)});
      context.push((t.a-x)/n,(t.b-y)/n,conf,t.hp/3,t.moving?dx:0,t.moving?dy:0);
    }
    const eta=(d,boost)=>3*d-min(d,floor(boost/2));
    const boost=m.effects.boost||0, myTime=eta(path[pos],boost);
    let margin=1, pressure=0;
    for (const r of memory) {
      const d=path[r.b*n+r.a];
      margin=min(margin,1-r.conf+r.conf*max(-1,min(1,(eta(d,r.boost)-myTime)/12)));
      if (d<=4) pressure+=r.conf;
    }
    const untilStar=star?0:50-((tick-1)%50)-1;
    const [shot,bomb]=danger(o,x,y,1);
    const guard=m.effects.spawn_guard || 0, protectedNow=guard>2 || m.shieldHp>0;
    let near=10;
    for (const r of rivals) near=min(near,max(abs(r.x-m.x),abs(r.y-m.y)));
    const state=[1,star?1:0,min(1,path[pos]/12),rivals.length/3,near/10,
      m.hp/3,m.ammo/4,Number(protectedNow),shot,bomb,m.lives/3,min(1,m.skillCd/120),
      m.fireCd/5,tick/1200,(tick%50)/50,Number(map[y][x]==='g'),
      (sx-x)/n,(sy-y)/n,H[m.hull][0],H[m.hull][1],D[m.turret][0],D[m.turret][1],
      Number(m.moving),m.reload/12,m.shieldHp/2,guard/20,
      (m.score-max(...o.board.filter(r=>r[0]!==m.seat).map(r=>r[1])))/20,
      o.board.reduce((s,r)=>s+r[3],0)/4,Number(m.bombActive),m.bombCd/40,
      Number(distRepair<=6),Number(o.events.length>0 && o.events[o.events.length-1][0]==='rejected'),
      ...context,...SKILLS.map(k=>Number(m.skill===k)),boost/40,(m.effects.cloak||0)/40,
      Number(!!m.pierce),untilStar/50,margin,pressure/3,min(1,distRepair/12),min(1,distAmmo/12),
      min(1,myTime/50),...opening];

    // Break deadlocks caused by taking argmax instead of sampling at deployment.
    // In a quiet area, after a stall, allow only shortest-path steps to a visible star.
    const key=star ? sy*n+sx : -1;
    if (key!==goal || path[pos]<closest) { goal=key; closest=path[pos]; since=tick; }
    if (pos!==lastPos) { lastPos=pos; holdSince=tick; }
    const escape=star && path[pos]>0 && path[pos]<999 && !shot && !bomb &&
      ((!rivals.length && tick-since>=10) || tick-holdSince>=30);
    const moves=[],rows=[];
    // The game places a bomb at the origin of the current step, not me.cell.
    const bx=x-(m.moving?H[m.hull][0]:0),by=y-(m.moving?H[m.hull][1]:0);
    const canBomb=near<=3 && !m.bombActive && !m.bombCd;
    const urgent=o.bombs.filter(b=>b[2]<=10);
    const timedDanger=[];
    for (let dir=0;dir<=4;dir++) {
      const idle=dir===4, a=idle ? x : x+H[dir][0], b=idle ? y : y+H[dir][1];
      if (!idle && (!open(map[b]?.[a]) || blocked.has(b*n+a))) continue;
      const turn=idle ? 0 : (dir-m.hull+4)%4;
      const turns=turn===3 ? 1 : turn;
      const idx=b*n+a, grass=map[b][a]==='g', center=abs(a-c)+abs(b-c);
      const arrival=idle ? 1 : (m.moving ? 1 : 0)+max(0,turns-Number(boost>0))+(boost>turns ? 2 : 3);
      const trapped=idle || (canBomb && escapeTicks(map,bx,by,a,b,dir,blocked,20-arrival)>20-arrival);
      let unsafe=false;
      for (const [px,py,fuse] of urgent) {
        const u=floor(px),v=floor(py);
        if (inBlast(map,u,v,x,y) && fuse<(idle ? 2 : arrival)) unsafe=true;
        if (inBlast(map,u,v,a,b) && fuse>=(idle ? 1 : arrival-2) &&
            escapeTicks(map,u,v,a,b,idle?m.hull:dir,blocked,fuse-arrival)>fuse-arrival) unsafe=true;
      }
      timedDanger.push(unsafe);
      const [s,z]=idle ? [shot,bomb] : danger(o,a,b,arrival);
      const risk=s || ((idle || turns || m.moving) ? shot : 0);
      let exposed=0, close=0, lined=0, exits=0, ammo=0, supply=0;
      for (const [dx,dy] of H) if (open(map[b+dy][a+dx])) exits++;
      for (const r of future) {
        const u=abs(a-r[0]),v=abs(b-r[1]),d=max(u,v);
        if (d<=1) close++;
        if ((u===v || u*v===0) && directPath(map,a,b,r[0],r[1])) {
          lined++;
          exposed+=(grass && d>1 ? .2 : 1)/(1+.2*d);
        }
      }
      for (const p of o.pickups) if (floor(p[1])===a && floor(p[2])===b) {
        if (p[0]==='ammo') ammo=(4-m.ammo)/4;
        else if (p[0]==='repair') supply=(3-m.hp)/2;
      }
      const advance=path[pos]-path[idx], vulnerable=Number(!protectedNow);
      let hiddenRisk=0,control=0;
      for (const r of memory) if (r.age) {
        const d=max(abs(r.a-a),abs(r.b-b));
        hiddenRisk+=r.conf*(1/(1+d)+Number(d<=5 && directPath(map,a,b,r.a,r.b))*.5);
      }
      for (const [dx,dy] of H) {
        const u=c+dx*3,v=c+dy*3;
        if (abs(u-a)+abs(v-b)<=3 && (directPath(map,a,b,u,v) || (a===u && b===v))) control++;
      }
      const ammoStep=resupply?(resupply[pos]-resupply[idx])*(4-m.ammo)/4:0;
      const healStep=heal?(heal[pos]-heal[idx])*(3-m.hp)/2:0;
      moves.push({dir,turn,idle});
      rows.push([star ? advance : 0,star ? 0 : advance,abs(x-c)+abs(y-c)-center,
        Number(center<=1),Number(star && path[idx]===0)+supply,Number(idle),turns,
        idle ? 0 : max(0,1-(tick-seen[idx])/18),Number(grass),exposed,risk,
        risk*vulnerable,z,close,lined,vulnerable*lined,distRepair<=6 ? healStep : 0,
        ammo,m.ammo && m.fireCd<=2 ? lined : 0,Number(turns===2),Number(idle && near<=3),
        star && near<=3 ? advance : 0,Number(m.hp===1)*exposed,tick<50 ? advance : 0,exits/4,
        Number(dir===0),Number(dir===1),Number(dir===2),Number(dir===3),Number(dir===4),
        advance*margin,advance*Number(!star && myTime>=untilStar-6),control/4,
        ammoStep/(1+distAmmo/6),healStep/(1+distRepair/6),hiddenRisk,Number(unsafe),Number(trapped)]);
    }
    // Never discard every move. When all routes are risky keep the risk feature.
    if (timedDanger.includes(false)) {
      for (let i=rows.length-1;i>=0;i--) if (timedDanger[i]) {
        rows.splice(i,1); moves.splice(i,1);
      }
    }
    if (escape && rows.some(f=>f[0]>0 && !f[12])) {
      for (let i=rows.length-1;i>=0;i--) if (rows[i][0]<=0 || rows[i][12]) {
        rows.splice(i,1); moves.splice(i,1);
      }
    }
    // Second head competes over feasible aim / fire / skill / bomb / no-op choices.
    const options=[[]], features=[Array(LAYOUT.gun).fill(0)];
    function add(commands,offset,values,extra=[]) {
      const f=Array(LAYOUT.gun).fill(0);
      for (let i=0;i<values.length;i++) f[i+offset]=values[i];
      for (let i=0;i<extra.length;i++) f[i+22]=extra[i];
      features.push(f); options.push(commands);
    }
    for (let i=0;i<rivals.length;i++) {
      const r=rivals[i], dest=future[i];
      const dx=dest[0]-x,dy=dest[1]-y,dist=max(abs(dx),abs(dy));
      // Prefer a reachable interception cell, falling back to the current
      // destination. If neither is aligned, allow aim but do not spend ammo.
      const lead=dist>=dest[4] && r.moving && directPath(map,x,y,dest[2],dest[3],m.pierce);
      const u=lead ? dest[2]-x : dx, v=lead ? dest[3]-y : dy;
      const dir=Math.round(Math.atan2(u,-v)*4/Math.PI+8)%8;
      const delay=Number(dir!==m.turret), aim={type:'aim',dir};
      const lined=lead || directPath(map,x,y,dest[0],dest[1],m.pierce);
      const guarded=(r.effects.spawn_guard||0)>max(abs(u),abs(v))+delay;
      if (lined && !guarded && m.ammo>0 && m.fireCd<=delay) {
        add(delay ? [aim,{type:'fire'}] : [{type:'fire'}],0,
          [1,1,1/(dist||1),Number(r.hp===1),Number(!!r.effects.shield),
           Number(m.ammo===1),Number(lead),0,delay,Number(dist<=1)],
          [0,0,0,0,0,Number(!!m.pierce),Number(!!m.effects.cloak),Number(!r.moving)]);
      } else if (delay) add([aim],20,[1,Number(lined)]);
    }
    const threatened=near<=6 || shot || bomb;
    const useful={
      shield:threatened && !m.shieldHp,
      boost:!boost && (path[pos]>=2 || threatened),
      repair:m.hp<3,
      cloak:!m.effects.cloak && (threatened || (star && path[pos]<6)),
      pierce:!m.pierce && m.ammo && (threatened || path[pos]<=4)
    };
    if (!o.first && !m.skillCd && useful[m.skill]) {
      add([{type:'skill'}],10,[1,Number(shot || bomb),Number(near<10),Number(near<=2),
        Number(m.hp===1),Number(guard>2)], SKILLS.map(k=>Number(m.skill===k)));
    }
    if (canBomb && rows.some(f=>!f[37]))
      add([{type:'bomb'}],16,[1,Number(near<=1),1,Number(rivals.some(r=>!r.moving))]);
    const grid=new Float32Array(8*49);
    function put(ch,a,b,v) {
      a+=3-x; b+=3-y;
      if (a>=0 && a<7 && b>=0 && b<7) grid[49*ch+b*7+a]=v;
    }
    // Eight egocentric planes, fixed north-up orientation.
    for (let b=y-3;b<=y+3;b++) for (let a=x-3;a<=x+3;a++) {
      const c=map[b]?.[a];
      if (!open(c)) put(0,a,b,c==='w' ? .5 : 1);
      if (c==='g') put(1,a,b,1);
    }
    for (const r of rivals) {
      put(2,r.cell[0],r.cell[1],r.hp/3);
      const v=D[r.turret];
      for(let k=1;k<=3;k++) put(3,r.cell[0]+v[0]*k,r.cell[1]+v[1]*k,1/k);
    }
    for (const [a,b,d,owner] of o.shells) if (owner!==m.seat)
      for (let k=0;k<3;k++) put(4,floor(a)+D[d][0]*k,floor(b)+D[d][1]*k,1/(k+1));
    for (const [a,b,fuse] of o.bombs) put(5,floor(a),floor(b),1-fuse/22);
    for (const [kind,a,b] of o.pickups)
      put(kind==='star'?6:7,floor(a),floor(b),kind==='ammo'?.5:1);
    return {grid,state,rows,moves,features,options,first:o.first};
  };
}

// Convert selected candidates into the official, ordered command queue.
export function packetFor(plan,mi,gi,si=0) {
  const move=plan.moves[mi], gun=plan.options[gi];
  if (!move || !gun || (plan.rows[mi][37] && gun[0]?.type==='bomb')) throw Error('masked action');
  const drive=[],commands=[];
  if (!move.idle) {
    if (move.turn) drive.push({type:'turn',side:move.turn===3 ? 'left' : 'right'});
    if (move.turn===2) drive.push({type:'turn',side:'right'});
    drive.push({type:'go'});
  }
  if (gun.length) commands.push(gun[0]);
  if (drive.length) commands.push(drive[0]);
  if (gun.length>1) commands.push(gun[1]);
  for (let k=1;k<drive.length;k++) commands.push(drive[k]);
  if (plan.first && !SKILLS[si]) throw Error('invalid skill');
  return plan.first ? {commands,loadout:SKILLS[si]} : {commands};
}
