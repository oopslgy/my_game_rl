import {createDeep} from './inference.js';
import {createPlanner,packetFor} from './plan.js';

const directions = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];

// The V3 deployment chooses repair. Each normal move takes three ticks.
// The game moves the player first and checks two half-steps per tick.
export function pathRisk(me, move, incoming) {
  const [x,y] = me.cell;
  const [dx,dy] = move.idle ? [0,0] : directions[move.dir*2];
  const remaining = me.moving ? Math.round(3*Math.max(Math.abs(x+.5-me.x),Math.abs(y+.5-me.y))) : 0;
  const turns = move.idle ? 0 : Math.min(move.turn, 4-move.turn);
  const wait = remaining + turns;
  const guard = me.effects.spawn_guard || 0;
  let risk = 0;
  for (const [sx,sy,dir] of incoming) {
    const [vx,vy] = directions[dir];
    for (let tick=1; tick<=wait+4; tick++) {
      if (tick<=guard) continue;
      const progress = Math.min(1, Math.max(0, tick-wait)/3);
      const px = x+.5+dx*progress, py = y+.5+dy*progress;
      for (let step=2*tick-1; step<=2*tick; step++) {
        if (Math.abs(sx+vx*step/2-px)<.45 && Math.abs(sy+vy*step/2-py)<.45) {
          // Waiting allows a new decision two ticks later.
          if (!move.idle || tick<=2) return 1;
          risk = .45;
        }
      }
    }
  }
  return risk;
}

// AGX cancels two opposing pieces on contact. Only use a visible piece
// on the current cell's line, with enough time for the queued command.
function cancelIncoming(me, incoming) {
  if (!me.ammo || me.fireCd>1 || me.moving) return null;
  for (const [sx,sy,d] of incoming) {
    const [vx,vy] = directions[d];
    const time = Math.max(Math.abs(sx-me.x),Math.abs(sy-me.y));
    if (time>4 || sx+vx*time!==me.x || sy+vy*time!==me.y) continue;
    const dir = (d+4)%8;
    if (dir===me.turret && !me.fireCd) return [{type:'fire'}];
    if (time>=2 && dir!==me.turret) return [{type:'aim',dir},{type:'fire'}];
  }
  return null;
}

export function createV4(weights) {
  // Consume V3 scores through its existing trace and packet hooks. The
  // original training, recurrent state and model exporter stay compatible.
  let current, scores;
  function capture(plan, hidden, move, gun) {
    scores = {move,gun};
  }
  function select(plan, mi, gi, skill) {
    const {move,gun} = scores;
    const me = current.me;
    const incoming = current.shells.filter(s=>s[3]!==me.seat);
    let danger = 0;
    if (incoming.length) {
      for (let i=0; i<move.length; i++) {
        const row = plan.rows[i];
        const risk = pathRisk(me,plan.moves[i],incoming);
        // Offset the two coarse danger features before applying path risk.
        move[i] += 5.2*(row[10]+row[11])-22*risk;
        if (i===0 || move[i]>move[mi]) {
          mi = i;
          danger = risk;
        }
      }
    }
    for (let i=0; i<gun.length; i++) {
      const f = plan.features[i];
      if (plan.rows[mi][37] && f[16]) gun[i] = -1e9;
      if (f[10] && me.skill==='repair') gun[i] += 2;
      if (f[0]) gun[i] += 5*(f[3]+f[2]);
    }
    gi = gun.indexOf(Math.max(...gun));
    const counter = danger && cancelIncoming(me,incoming);
    if (counter) plan.options[gi] = counter;
    return packetFor(plan,mi,gi,skill);
  }
  const run = createDeep(weights,createPlanner(),select,capture);
  return function actV4(o) {
    current = o;
    return run(o);
  };
}
