// A deterministic actor can wait indefinitely when a rival is visible.
// Track each seat independently and only reconsider the idle action.
export function createStallBreaker() {
  let cell, since, deaths;
  return function breakStall(o,plan,scores,selected,incoming) {
    const me=o.me, here=me.cell[1]*o.size+me.cell[0];
    const hasStar=plan.state[1]===1;
    if (o.first || me.moving || cell!==here || deaths!==me.deaths || !hasStar) {
      cell=here;
      since=o.tick;
      deaths=me.deaths;
    }
    // state[26] is the score margin over the strongest rival, scaled by 1/20.
    if (!plan.moves[selected].idle || !hasStar || !o.rivals.length ||
        incoming.length || plan.state[26]>0 || o.tick-since<12) return selected;
    let best=selected, value=scores[selected];
    // rows[i][0] is the change in BFS distance to the star. Keep all
    // penalties and respect the planner's terrain and timed bomb filters.
    for (let i=0;i<scores.length;i++) {
      const score=scores[i]+5*plan.rows[i][0];
      if (score>value) { best=i; value=score; }
    }
    return best;
  };
}
