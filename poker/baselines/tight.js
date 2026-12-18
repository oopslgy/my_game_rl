/* METHOD
Category: Deterministic public-observation helpers.
Approach: Copy this library before one example's act function. Raise targets
are total chips committed on this street, not additional chips. Always consult
legal and canRaise, including after a short all-in that does not reopen betting.
Data & training: Public cards and betting state only; no training or hidden data.
Changes: Stateless helpers; recent is local to the current seating phase.
END */

function p4Rank(card) {
  return '23456789TJQKA'.indexOf(card[0]) + 2;
}

function p4Preflop(view) {
  const first = p4Rank(view.me.cards[0]);
  const second = p4Rank(view.me.cards[1]);
  const high = Math.max(first, second);
  const low = Math.min(first, second);
  const base = high === 14 ? 10 : high === 13 ? 8 : high === 12 ? 7 : high === 11 ? 6 : high / 2;
  if (first === second) return Math.max(5, base * 2);
  const gap = high - low - 1;
  const penalty = gap <= 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  return base + (view.me.cards[0][1] === view.me.cards[1][1] ? 2 : 0)
    - penalty + (gap <= 1 && high < 12 ? 1 : 0);
}

function p4HasStraight(ranks) {
  const present = new Set(ranks);
  if (present.has(14)) present.add(1);
  let run = 0;
  for (let rank = 1; rank <= 14; rank++) {
    run = present.has(rank) ? run + 1 : 0;
    if (run >= 5) return true;
  }
  return false;
}

function p4Made(view) {
  const cards = view.me.cards.concat(view.board);
  const counts = {};
  const suits = {};
  for (const card of cards) {
    const rank = p4Rank(card);
    counts[rank] = (counts[rank] || 0) + 1;
    if (!suits[card[1]]) suits[card[1]] = [];
    suits[card[1]].push(rank);
  }
  const groups = Object.values(counts).sort((first, second) => second - first);
  const flushRanks = Object.values(suits).find(ranks => ranks.length >= 5);
  const straight = p4HasStraight(Object.keys(counts).map(Number));
  let category = 0;
  if (flushRanks && p4HasStraight(flushRanks)) category = 8;
  else if (groups[0] === 4) category = 7;
  else if (groups[0] === 3 && groups[1] >= 2) category = 6;
  else if (flushRanks) category = 5;
  else if (straight) category = 4;
  else if (groups[0] === 3) category = 3;
  else if (groups[0] === 2 && groups[1] === 2) category = 2;
  else if (groups[0] === 2) category = 1;
  const boardRanks = view.board.map(p4Rank);
  const holeRanks = view.me.cards.map(p4Rank);
  const pocket = holeRanks[0] === holeRanks[1];
  const boardTop = boardRanks.length ? Math.max(...boardRanks) : 0;
  const usesHolePair = pocket || holeRanks.some(rank => boardRanks.includes(rank));
  const topPair = usesHolePair && (holeRanks.includes(boardTop) || (pocket && holeRanks[0] > boardTop));
  const flushDraw = Object.entries(suits).some(([suit, ranks]) => ranks.length === 4
    && view.me.cards.some(card => card[1] === suit));
  const present = new Set(cards.map(p4Rank));
  if (present.has(14)) present.add(1);
  let straightDraw = false;
  for (let start = 1; start <= 10; start++) {
    let hits = 0;
    for (let rank = start; rank < start + 5; rank++) if (present.has(rank)) hits++;
    if (hits === 4) straightDraw = true;
  }
  return {category, usesHolePair, topPair, flushDraw, straightDraw: straightDraw && !straight};
}

function p4Strength(view) {
  const made = p4Made(view);
  // A bounded heuristic, not showdown equity or a probability of winning.
  let value = [0.12, 0.42, 0.66, 0.78, 0.84, 0.88, 0.94, 0.98, 1][made.category];
  if (made.category === 1) value = !made.usesHolePair ? 0.15 : made.topPair ? 0.58 : 0.38;
  if (made.category === 2 && !made.usesHolePair) value = 0.3;
  const draw = view.street === 'river' ? 0 : (made.flushDraw ? 0.16 : 0) + (made.straightDraw ? 0.08 : 0);
  return {value, draw, category: made.category};
}

function p4Active(view) {
  return view.players.filter(player => player.state !== 'folded').length;
}

function p4PotOdds(view) {
  return view.toCall / Math.max(1, view.pot + view.toCall);
}

function p4PhaseStart(view) {
  return view.rotationHand === 1;
}

function p4Recent(view) {
  // The engine clears recent at each seating boundary; never merge old phases.
  return p4PhaseStart(view) ? [] : view.recent.slice(-3);
}

function p4Passive(view) {
  if (view.toCall === 0 && view.legal.includes('check')) return {type: 'check'};
  if (view.legal.includes('fold')) return {type: 'fold'};
  if (view.legal.includes('call')) return {type: 'call'};
  if (view.legal.includes('allin')) return {type: 'allin'};
  throw new Error('No passive legal action in the observation');
}

function p4Call(view) {
  return view.toCall > 0 && view.legal.includes('call') ? {type: 'call'} : p4Passive(view);
}

function p4RaiseTo(view, desired) {
  const kind = view.legal.includes('raise') ? 'raise' : view.legal.includes('bet') ? 'bet' : null;
  if (!view.canRaise || !kind) return p4Call(view);
  const minimum = Math.ceil(view.minRaiseTo);
  const maximum = Math.floor(view.maxRaiseTo);
  if (minimum > maximum || maximum <= view.me.bet + view.toCall) return p4Call(view);
  const target = Number.isFinite(desired) ? Math.floor(desired) : minimum;
  return {type: kind, to: Math.max(minimum, Math.min(maximum, target))};
}

function p4Mix(view) {
  // No seed is exposed. This deterministic hash is not a hidden-deal RNG.
  // Do not key it by identity, global hand, rotation or cross-phase history.
  const text = [view.me.cards.join(','), view.board.join(','), view.me.position,
    view.street, view.pot, view.toCall, view.me.bet, view.me.stack].join('|');
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16777619) >>> 0;
  }
  return hash / 4294967296;
}

/* METHOD
Category: Tight-aggressive deterministic strategy.
Approach: Prepend the shared helper library. Open stronger hands, widen from
CO/BTN, and raise strong made hands. Otherwise check, call at the stated
heuristic thresholds or fold; every raise consults legal and canRaise.
Data & training: Own cards and public betting state; no training or hidden data.
Changes: Stateless decisions, fixed blinds and current-hand participation.
END */

function act(view) {
  if (view.street === 'preflop') {
    const score = p4Preflop(view);
    const late = view.me.position === 'CO' || view.me.position === 'BTN';
    const raised = view.actions.some(action => action.street === 'preflop'
      && (action.type === 'raise' || action.type === 'bet'));
    if (score >= 12) return p4RaiseTo(view, Math.max(3 * view.level.bb,
      3 * (view.me.bet + view.toCall)));
    if (!raised && score >= (late ? 7 : 9)) return p4RaiseTo(view, 3 * view.level.bb);
    if (score >= 8 && view.toCall <= 4 * view.level.bb) return p4Call(view);
    return p4Passive(view);
  }
  const strength = p4Strength(view);
  if (strength.value >= 0.78) return p4RaiseTo(view,
    view.me.bet + view.toCall + Math.max(view.level.bb, Math.floor(view.pot * 0.75)));
  if (view.toCall === 0) {
    if (strength.value >= 0.58 && p4Active(view) <= 3) return p4RaiseTo(view,
      view.me.bet + Math.max(view.level.bb, Math.floor(view.pot * 0.5)));
    return p4Passive(view);
  }
  if (strength.value >= 0.58 || (strength.draw > 0 && p4PotOdds(view) <= strength.draw)) {
    return p4Call(view);
  }
  return p4Passive(view);
}
