// Rerank existing legal moves only. These corrections are also consumed by
// the batched PyTorch learner through the V7 extra feature block.
export function adjust8(o,p){
  const m=o.me;
  if(m.skill!=='repair' || m.effects.spawn_guard>1)return p;
  const fragile=m.hp===1;
  const cooling=m.fireCd>=2 || !m.ammo;
  const margin=m.score-Math.max(...o.board.filter(r=>r[0]!==m.seat).map(r=>r[1]));
  const protect=margin>0 && (o.tick>=1100 || (margin>=5 && o.tick>=900));
  const recover=fragile && m.skillCd>=12 && p.state[30] && (o.tick<1050 || margin>0);
  for(let i=0;i<p.rows.length;i++){
    const r=p.rows[i];
    // Avoid sharing firing lines when unable to respond. Cover and spacing
    // are soft preferences, so an adjacent star can still justify a move.
    if(o.rivals.length && (fragile || cooling || protect)){
      p.extra[i]+=.5*r[8]-1.4*r[14]-1.1*r[13]-.4*r[9];
    }
    // r[16] is step progress to a visible repair within six path cells.
    if(recover)p.extra[i]+=2*r[16];
    if(protect)p.extra[i]+=.8*r[34]-.45*r[35];
  }
  return p;
}
