// Local training model of the documented AGX tank rules. Bots are trusted local functions.
import {makeMap, orbit, passable, solid, hull, turret, starCells, pythonRandom} from './map.js';

const skills = {shield:[120,30], boost:[100,40], cloak:[140,40], repair:[150,0], pierce:[110,60]};
const body = new Set(['turn','go','wait']);
const plain = new Set(['fire','go','wait','bomb','skill']);
const round = v => Math.round(v*10000)/10000;
const at = (obj,x,y) => obj.x===x && obj.y===y;
const occupy = (t,x,y) => t.hp>0 && (at(t,x,y) || (t.tx===x && t.ty===y));
const nx = t => 2*t.progress>=t.total ? t.tx : t.x;
const ny = t => 2*t.progress>=t.total ? t.ty : t.y;
const wx = t => t.x+.5+(t.tx-t.x)*t.progress/t.total;
const wy = t => t.y+.5+(t.ty-t.y)*t.progress/t.total;
function notify(t,...e) {
  t.events.push(e);
  if (t.events.length>12) t.events.shift();
  if (e[0]==='rejected') t.rejected++;
}

export function checkPacket(packet,first) {
  if (!packet || typeof packet!=='object' || Array.isArray(packet)) return false;
  for (const key of Object.keys(packet)) {
    if (key==='loadout' && first && (packet[key]===null || typeof packet[key]==='string')) continue;
    if (key!=='commands' && key!=='speech') return false;
  }
  const {commands=[],speech=[]}=packet;
  if (!Array.isArray(commands) || commands.length>16 || !Array.isArray(speech) ||
      speech.length>1 || (speech.length && typeof speech[0]!=='string')) return false;
  for (const c of commands) {
    if (!c || typeof c!=='object' || Array.isArray(c)) return false;
    const n=Object.keys(c).length;
    if (c.type==='aim') {
      if (n!==2 || !Number.isInteger(c.dir) || c.dir<0 || c.dir>7) return false;
    } else if (c.type==='turn') {
      if (n!==2 || (c.side!=='left' && c.side!=='right')) return false;
    } else if (n!==1 || !plain.has(c.type)) return false;
  }
  return true;
}

// Conservative grid traversal. At a vertex either side cell can block sight.
export function sees(g,x,y,a,b) {
  const u=Math.abs(a-x), v=Math.abs(b-y);
  if (u*u+v*v>64) return false;
  const dx=Math.sign(a-x), dy=Math.sign(b-y);
  let i=0,j=0;
  while (i<u || j<v) {
    const d=(2*i+1)*v-(2*j+1)*u;
    if (d===0 && (solid(g[y][x+dx]) || solid(g[y+dy][x]))) return false;
    if (d<=0) { x+=dx; i++; }
    if (d>=0) { y+=dy; j++; }
    if (solid(g[y][x])) return false;
  }
  return true;
}

function spawn(t,x,y,initial) {
  Object.assign(t,{x,y,tx:x,ty:y,progress:0,total:3,hp:3,ammo:4,fireCd:0,reload:0,
    hull:(1+t.index)%4,turret:(3+2*t.index)%8,shieldHp:0,reveal:0,
    effects:initial ? {} : {spawn_guard:20}});
  if (!initial) notify(t,'respawn',x,y);
}
function tank(seat,seed,n,lives) {
  const index=((seat+seed)%4+4)%4;
  const t={seat,index,lives,kills:0,stars:0,deaths:0,damage:0,eliminated:Infinity,
    home:orbit(n,2,2)[index],skill:null,skillCd:0,bombCd:0,bombActive:false,
    last:-10,version:-1,events:[],queue:[],respawn:0,calls:0,faults:0,rejected:0};
  spawn(t,...t.home,true);
  return t;
}
export const points = t => 3*t.kills+2*t.stars+2*t.lives;
function compare(a,b) {
  return points(b)-points(a) || b.lives-a.lives || b.hp-a.hp ||
    b.damage-a.damage || (a.eliminated===b.eliminated ? 0 : b.eliminated-a.eliminated);
}
export function standings(tanks) {
  return tanks.map(t=>({seat:t.seat,rank:1+tanks.filter(u=>compare(u,t)<0).length,
    points:points(t),lives:t.lives,hp:t.hp,stars:t.stars,kills:t.kills,damage:t.damage,
    calls:t.calls,faults:t.faults,rejected:t.rejected}));
}

function scan(t) {
  let used=false,free=!!t.effects.boost,gun=null,turn=0,go=false;
  while (t.queue.length) {
    const c=t.queue[0];
    if (body.has(c.type)) {
      if (used || t.progress) break;
      if (free && c.type==='turn') free=false;
      else used=true;
      if (c.type==='turn') turn+=c.side==='left' ? -1 : 1;
      if (c.type==='go') go=true;
    } else {
      if (gun) break;
      gun=c;
    }
    t.queue.shift();
  }
  return {gun,turn,go};
}

export class Arena {
  constructor(seed,{size=21,lives=3,ticks=1200}={}) {
    if (![seed,size,lives,ticks].every(Number.isSafeInteger) || size%2!==1 || size<17 || size>25 ||
        lives<1 || lives>5 || ticks<300 || ticks>1200) throw Error('bad configuration');
    this.seed=seed; this.n=size; this.tick=0; this.limit=ticks;
    this.initial=makeMap(seed,size); this.map=this.initial.slice(); this.version=0;
    this.rng=pythonRandom('tank-v3:'+seed);
    this.tanks=[0,1,2,3].map(s=>tank(s,seed,size,lives));
    this.walls=new Uint8Array(size*size);
    this.shells=[]; this.bombs=[]; this.items=[]; this.done=null;
    this.hits=new Uint8Array(16);
  }

  observe(t) {
    const x=nx(t),y=ny(t),board=[],rivals=[],shells=[],bombs=[];
    for (const u of this.tanks) {
      board.push([u.seat,points(u),u.lives,Number(u.hp>0)]);
      if (u===t || !u.hp) continue;
      const a=nx(u), b=ny(u);
      if (Math.max(Math.abs(x-a),Math.abs(y-b))>1 &&
          (u.effects.cloak || (this.map[b][a]==='g' && !u.reveal))) continue;
      if (!sees(this.map,x,y,a,b)) continue;
      const effects={};
      for (const key of ['boost','shield','spawn_guard']) if (u.effects[key]) effects[key]=u.effects[key];
      rivals.push({seat:u.seat,x:round(wx(u)),y:round(wy(u)),cell:[a,b],moving:!!u.progress,
        hull:u.hull,turret:u.turret,hp:u.hp,effects});
    }
    for (const s of this.shells) {
      if (s.owner===t.seat || sees(this.map,x,y,s.hx>>1,s.hy>>1)) shells.push([s.hx/2,s.hy/2,s.dir,s.owner]);
    }
    const d2=q=>(q[0]-wx(t))**2+(q[1]-wy(t))**2;
    shells.sort((a,b)=>d2(a)-d2(b));
    for (const b of this.bombs) {
      if (b.owner===t.seat || (this.map[b.y][b.x]!=='g' && sees(this.map,x,y,b.x,b.y)))
        bombs.push([b.x+.5,b.y+.5,b.fuse,b.owner]);
    }
    const me={seat:t.seat,x:round(wx(t)),y:round(wy(t)),cell:[t.tx,t.ty],moving:!!t.progress,
      hull:t.hull,turret:t.turret,hp:t.hp,ammo:t.ammo,reload:t.reload,fireCd:t.fireCd,
      skillCd:t.skillCd,bombCd:t.bombCd,skill:t.skill,effects:{...t.effects},shieldHp:t.shieldHp,
      pierce:!!t.effects.pierce,bombActive:t.bombActive,lives:t.lives,score:points(t),kills:t.kills,
      deaths:t.deaths,stars:t.stars};
    const obs={tick:this.tick,first:!t.calls,size:this.n,center:[this.n/2,this.n/2],me,rivals,
      board,shells:shells.slice(0,12),bombs,pickups:this.items.map(p=>[p.kind,p.x+.5,p.y+.5]),
      events:t.events.map(e=>e.slice())};
    if (t.version!==this.version) obs.map=this.map.slice();
    return obs;
  }

  decide(bots) {
    const frozen=this.tanks.map(t=>t.hp && !t.queue.length && this.tick-t.last>=2 ? this.observe(t) : null);
    for (const t of this.tanks) {
      const o=frozen[t.seat];
      if (!o) continue;
      const first=!t.calls;
      // AGX sends events once, on the next callback. A preview via observe()
      // must not consume them before the training worker commits the step.
      t.events.length=0;
      const p=bots[t.seat](o);
      t.last=this.tick; t.calls++; t.version=this.version;
      const valid=checkPacket(p,first);
      if (first) t.skill=valid && Object.hasOwn(skills,p.loadout) ? p.loadout : 'shield';
      if (!valid) { t.faults++; continue; }
      t.queue=(p.commands || []).slice();
    }
  }

  gun(t,c) {
    if (!c) return;
    const reject=why=>notify(t,'rejected',c.type,why);
    switch (c.type) {
      case 'skill': {
        if (t.skillCd) return reject('skill_cooldown');
        const [cd,duration]=skills[t.skill];
        t.skillCd=cd;
        if (duration) t.effects[t.skill]=duration;
        if (t.skill==='shield') t.shieldHp=2;
        if (t.skill==='repair') t.hp=Math.min(3,t.hp+1);
        break;
      }
      case 'bomb':
        if (t.bombActive) return reject('bomb_active');
        if (t.bombCd) return reject('bomb_cooldown');
        t.bombActive=true;
        this.bombs.push({x:t.x,y:t.y,fuse:20,owner:t.seat});
        break;
      case 'aim': t.turret=c.dir; break;
      case 'fire':
        if (!t.ammo) return reject('no_ammo');
        if (t.fireCd) return reject('fire_cooldown');
        // The public frame remains visible through tick fired+5, inclusive.
        // The current tick's timers run before the next observation.
        t.ammo--; t.fireCd=5; t.reload ||= 12; t.reveal=7;
        this.shells.push({hx:2*nx(t)+1,hy:2*ny(t)+1,owner:t.seat,dir:t.turret,
          bounces:0,pierce:!!t.effects.pierce,damage:t.effects.pierce ? 2 : 1});
        delete t.effects.pierce; delete t.effects.cloak;
    }
  }

  drive(t) {
    const [dx,dy]=hull[t.hull], x=t.x+dx,y=t.y+dy;
    if (!this.map[y]?.[x]) return notify(t,'rejected','go','out_of_bounds');
    if (!passable(this.map[y][x])) return notify(t,'rejected','go','blocked_terrain');
    if (this.tanks.some(u=>u!==t && occupy(u,x,y))) return notify(t,'rejected','go','blocked_tank');
    t.tx=x; t.ty=y; t.total=t.effects.boost ? 2 : 3;
  }
  move() {
    for (const t of this.tanks) {
      if ((t.tx!==t.x || t.ty!==t.y) && ++t.progress===t.total) {
        t.x=t.tx; t.y=t.ty; t.progress=0;
      }
    }
  }

  erode(changes) {
    for (let i=0; i<changes.length; i+=3) {
      const x=changes[i],y=changes[i+1],idx=y*this.n+x,c=this.map[y][x];
      if (c!=='m' && c!=='b') continue;
      this.walls[idx]+=changes[i+2];
      // AGX republishes the map even when the first hit only changes brick HP.
      this.version++;
      if (c==='m' || this.walls[idx]>=2) {
        const row=this.map[y];
        this.map[y]=row.slice(0,x)+'.'+row.slice(x+1);
      }
    }
  }

  terrain(s,changes) {
    const [dx,dy]=turret[s.dir],g=this.map;
    const x=(2*s.hx+dx)>>2,y=(2*s.hy+dy)>>2;
    const x0=(2*s.hx-dx)>>2,y0=(2*s.hy-dy)>>2;
    if (!g[y]?.[x]) return false;
    const front=g[y][x],sideX=g[y0]?.[x],sideY=g[y]?.[x0];
    const corner=!solid(front) && dx && dy && solid(sideX) && solid(sideY);
    if (!solid(front) && !corner) return true;
    const steel=corner ? sideX==='s' || sideY==='s' : front==='s';
    const damage=s.pierce ? 2 : 1;
    if (corner && !steel) changes.push(x,y0,damage,x0,y,damage);
    else if (!steel) changes.push(x,y,damage);
    if (!steel && s.pierce) { s.pierce=false; return true; }
    if (!steel || !dx || !dy || s.bounces>=2) return false;
    const bx=solid(sideX),by=solid(sideY);
    const u=bx || !by ? -dx : dx, v=by || !bx ? -dy : dy;
    s.dir=turret.findIndex(d=>d[0]===u && d[1]===v);
    s.bounces++;
    return true;
  }

  halfStep() {
    if (!this.shells.length) return;
    const changes=[],active=[];
    for (const s of this.shells) {
      s.px=s.hx; s.py=s.hy;
      const [dx,dy]=turret[s.dir];
      s.hx+=dx; s.hy+=dy;
      let hit=false;
      for (const t of this.tanks) {
        if (!t.hp || (s.owner===t.seat && !s.bounces)) continue;
        if (Math.abs(s.hx/2-wx(t))<.45 && Math.abs(s.hy/2-wy(t))<.45) {
          this.hits[t.seat*4+s.owner]+=s.damage; hit=true; break;
        }
      }
      if (!hit) active.push(s);
    }
    for (let i=0; i<active.length; i++) for (let j=0; j<i; j++) {
      const a=active[i],b=active[j];
      if (a.owner===b.owner) continue;
      if ((a.hx===b.hx && a.hy===b.hy) ||
          (a.px===b.hx && a.py===b.hy && b.px===a.hx && b.py===a.hy)) a.gone=b.gone=true;
    }
    this.shells=active.filter(s=>!s.gone && this.terrain(s,changes));
    this.erode(changes);
  }

  explosions() {
    if (!this.bombs.length) return;
    const changes=[];
    this.bombs=this.bombs.filter(b=>{
      if (--b.fuse>0) return true;
      const t=this.tanks[b.owner]; t.bombActive=false; t.bombCd=40;
      const area=[b.y*this.n+b.x];
      for (const [dx,dy] of hull) for (let k=1;k<=2;k++) {
        const x=b.x+dx*k,y=b.y+dy*k,c=this.map[y][x];
        if (c==='s') break;
        if (solid(c)) { changes.push(x,y,1); break; }
        area.push(y*this.n+x);
      }
      for (const u of this.tanks) if (u.hp && (area.includes(u.y*this.n+u.x) || area.includes(u.ty*this.n+u.tx)))
        this.hits[4*u.seat+b.owner]+=2;
      return false;
    });
    this.erode(changes);
  }

  damage() {
    for (const t of this.tanks) {
      if (!t.hp) continue;
      let sum=0, max=0, killer=-1;
      for (const u of this.tanks) {
        const n=this.hits[t.seat*4+u.seat];
        if (!n) continue;
        sum+=n;
        if (u!==t) {
          u.damage+=n; notify(u,'hit_dealt',t.seat,n);
          if (n>max) { max=n; killer=u.seat; }
        }
        notify(t,'hit_taken',u.seat,n);
      }
      if (!sum || t.effects.spawn_guard) continue;
      const absorb=Math.min(t.shieldHp,sum);
      t.shieldHp-=absorb;
      if (!t.shieldHp) delete t.effects.shield;
      t.hp=Math.max(0,t.hp-sum+absorb);
      if (t.hp) continue;
      for (const u of this.tanks) if (u!==t && this.hits[t.seat*4+u.seat]) {
        u.kills++; notify(u,'kill',t.seat);
      }
      t.deaths++; t.lives--; t.queue=[]; t.effects={}; t.shieldHp=t.reveal=0;
      t.progress=0; t.tx=t.x; t.ty=t.y;
      if (t.lives) t.respawn=this.tick+30;
      else t.eliminated=this.tick;
      notify(t,'died',killer);
    }
    this.hits.fill(0);
  }

  revive(t) {
    let layer=[t.home];
    const seen=new Set([t.home[1]*this.n+t.home[0]]);
    while (layer.length) {
      const next=[];
      layer.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
      for (const [x,y] of layer) {
        if (passable(this.map[y][x]) && !this.tanks.some(u=>occupy(u,x,y))) {
          spawn(t,x,y,false); return;
        }
        for (const [dx,dy] of hull) {
          const a=x+dx,b=y+dy,key=b*this.n+a;
          if (this.map[b][a]!=='s' && !seen.has(key)) { seen.add(key); next.push([a,b]); }
        }
      }
      layer=next;
    }
  }

  refresh() {
    if (this.items.length) this.items=this.items.filter(p=>{
      const t=this.tanks.find(u=>u.hp && !u.progress && at(u,p.x,p.y));
      if (!t) return true;
      if (p.kind==='repair') t.hp=Math.min(3,t.hp+1);
      if (p.kind==='ammo') { t.ammo=4; t.reload=0; }
      if (p.kind==='star') t.stars++;
      notify(t,'pickup',p.kind);
      return false;
    });
    for (const t of this.tanks) if (t.lives && !t.hp && this.tick>=t.respawn) this.revive(t);
    if (this.tick%25) return;
    const open=([x,y])=>passable(this.map[y][x]) && !this.tanks.some(u=>occupy(u,x,y)) &&
      !this.bombs.some(b=>at(b,x,y)) && !this.items.some(p=>at(p,x,y));
    if (this.tick%50===0 && !this.items.some(p=>p.kind==='star')) {
      const choices=starCells(this.n).filter(open);
      if (choices.length) {
        const [x,y]=choices[this.rng.index(choices.length)];
        this.items.push({kind:'star',x,y});
      }
    }
    if (this.tick%150!==75 || this.items.filter(p=>p.kind!=='star').length>4) return;
    const kind=Math.floor(this.tick/150)%2 ? 'repair' : 'ammo';
    const choices=[];
    for (let y=1;y<this.n-1;y++) for (let x=1;x<this.n-1;x++) {
      const cells=orbit(this.n,x,y);
      if (cells.some(([a,b])=>a<x || (a===x && b<y)) || (x===y && x===(this.n>>1))) continue;
      if (cells.every(([a,b])=>this.map[b][a]==='.' && open([a,b]) && !this.tanks.some(t=>t.home[0]===a && t.home[1]===b))) choices.push(cells);
    }
    if (choices.length) for (const [x,y] of choices[this.rng.index(choices.length)]) this.items.push({kind,x,y});
  }

  timers() {
    for (const t of this.tanks) {
      if (t.skillCd) t.skillCd--;
      if (t.fireCd) t.fireCd--;
      if (t.bombCd) t.bombCd--;
      if (t.reveal) t.reveal--;
      for (const k in t.effects) if (--t.effects[k]<=0) {
        delete t.effects[k]; if (k==='shield') t.shieldHp=0;
      }
      if (t.reload && --t.reload===0 && ++t.ammo<4) t.reload=12;
    }
  }

  step(bots) {
    if (this.done) throw Error('game finished');
    this.tick++;
    this.decide(bots);
    const actions=this.tanks.map(scan);
    for (const t of this.tanks) {
      const c=actions[t.seat].gun;
      if (c?.type==='skill') this.gun(t,c);
    }
    for (const t of this.tanks) {
      const c=actions[t.seat].gun;
      if (c && c.type!=='skill') this.gun(t,c);
    }
    for (const t of this.tanks) t.hull=(t.hull+actions[t.seat].turn+4)%4;
    for (let i=0;i<4;i++) {
      const s=(this.tick+i)%4;
      if (actions[s].go) this.drive(this.tanks[s]);
    }
    this.move(); this.halfStep(); this.halfStep(); this.explosions();
    this.damage(); this.refresh(); this.timers();
    if (this.tanks.filter(t=>t.lives).length<=1) this.done='last_standing';
    else if (this.tick>=this.limit) this.done='time_limit';
  }

  run(bots) {
    while (!this.done) this.step(bots);
    return standings(this.tanks);
  }
}
