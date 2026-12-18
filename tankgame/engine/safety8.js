import {trajectory7,forecast7} from './v7.js';
import {inBlast} from './tactics.js';

// V7 predicts opponents' rounds. A visible friendly round may already have
// bounced or may hit steel on the next half step. Use the same movement clock
// for it, without turning a possible self-hit into a gun counter-command.
export function safety8(o,p,map){
  const m=o.me;
  for(const [x,y,fuse] of o.bombs){
    if(fuse<=5 || fuse>14)continue;
    for(let i=0;i<p.moves.length;i++){
      const move=p.moves[i];
      const dx=move.idle?0:[0,1,0,-1][move.dir];
      const dy=move.idle?0:[-1,0,1,0][move.dir];
      if(inBlast(map,Math.floor(x),Math.floor(y),m.cell[0]+dx,m.cell[1]+dy))
        p.extra[i]-=5;
    }
  }
  const own=o.shells.filter(s=>s[3]===m.seat);
  if(own.length){
    const paths=own.map(s=>trajectory7(map,s));
    for(let i=0;i<p.moves.length;i++){
      const risk=forecast7(o,map,p.moves[i],paths);
      if(risk.hit)p.extra[i]-=22*risk.hit;
    }
  }
  return p;
}
