'use strict';
// Local six-seat NLHE environment. Deals and RNG stay in this file. A policy
// is called only with a new public observation and its own two hole cards.
const {cards:{cardName,addCard,rankHand,UNIT}}=require('./lib');
const POS=['BTN','SB','BB','UTG','HJ','CO'];
const STREETS=['preflop','flop','turn','river'];
const TYPES=['high_card','pair','two_pair','trips','straight','flush','full_house','quads','straight_flush'];
const SEATS=[0,1,2,3,4,5];
function random(seed) {
  let state=seed|0;
  return function() {
    let n=state=(state+0x6D2B79F5)|0;
    n=Math.imul(n^(n>>>15), n|1);
    n^=n+Math.imul(n^(n>>>7),n|61);
    return ((n^(n>>>14))>>>0)/4294967296;
  };
}
function shuffle(deck,rng) {
  for(let i=deck.length-1;i>0;i--) {
    let j=Math.floor(rng()*(i+1));
    [deck[i],deck[j]]=[deck[j],deck[i]];
  }
  return deck;
}
function deal(rng,button) {
  const d=shuffle(Array.from({length:52},(_,i)=>i),rng);
  const holes=SEATS.map(i=>[d[i],d[i+6]]);
  const community=[d[13],d[14],d[15],d[17],d[19]];
  const mask=[0,0,0,0];
  community.forEach(c=>addCard(mask,c));
  const ranks=holes.map(h=>{
    const s=mask.slice(); addCard(s,h[0]); addCard(s,h[1]); return rankHand(s);
  });
  const names=community.map(cardName);
  return {button,ranks,holes:holes.map(h=>h.map(cardName)),boards:[[],names.slice(0,3),names.slice(0,4),names]};
}
function start(deal,ids=SEATS,rotation=0,rotationHand=1,recent=[]) {
  const button=deal.button, sb=(button+1)%6,bb=(button+2)%6;
  const p=SEATS.map(seat=>{
    const bet=seat===sb?50:seat===bb?100:0;
    return {seat, player:ids[seat], stack:10000-bet, bet, invested:bet, state:'in',position:POS[(seat+6-button)%6]};
  });
  return {deal,p,recent,rotation,rotationHand,actions:[],actor:(button+3)%6,
    round:0,price:100,increment:100,acted:Array(6).fill(-1),pot:150,pending:63,live:6};
}
function fork(g) {
  return {...g,p:g.p.map(p=>({...p})),actions:g.actions.slice(),acted:g.acted.slice()};
}
function observe(g) {
  const seat=g.actor, p=g.p[seat], toCall=Math.min(g.price-p.bet,p.stack);
  const maxRaiseTo=p.bet+p.stack;
  const canRaise=maxRaiseTo>g.price && (g.acted[seat]<0||g.price-g.acted[seat]>=g.increment)
    && g.p.some(q=>q.seat!==seat && q.state==='in');
  const minRaiseTo=Math.min(maxRaiseTo,g.price+g.increment);
  const legal=toCall?['fold','call']:['check'];
  if(canRaise) {
    if(maxRaiseTo>=g.price+g.increment) legal.push(g.price?'raise':'bet');
    legal.push('allin');
  } else if(toCall===p.stack) legal.push('allin');
  return {rules:'local-poker',hand:g.rotation*40+g.rotationHand,rotation:g.rotation,
    rotationHand:g.rotationHand,handsPerRotation:40,seat,player:p.player,
    street:STREETS[g.round],board:g.deal.boards[g.round].slice(),button:g.deal.button,
    pot:g.pot,level:{sb:50,bb:100},me:{seat,player:p.player,cards:g.deal.holes[seat].slice(),
    stack:p.stack,bet:p.bet,invested:p.invested,position:p.position},
    players:g.p.map(q=>({...q})), actions:g.actions.map(a=>({...a})),recent:g.recent,
    startingStack:10000,toCall,minRaiseTo,maxRaiseTo,canRaise,legal};
}
function validate(v,a) {
  if(!a || !v.legal.includes(a.type)) throw Error('illegal '+JSON.stringify([v,a]));
  const raise=a.type==='raise'||a.type==='bet';
  if(raise && (!v.canRaise || !Number.isInteger(a.to) || a.to<v.minRaiseTo || a.to>v.maxRaiseTo))
    throw Error('bad raise '+JSON.stringify([v,a]));
  if(Object.keys(a).some(k=>k!=='type'&&!(k==='to'&&raise))) throw Error('unexpected action field');
}
function step(g,v,a) {
  validate(v,a);
  const seat=g.actor,p=g.p[seat];
  let type=a.type;
  g.pending &= ~(1<<seat);
  if(type==='allin') type=v.maxRaiseTo<=g.price?'call':g.price?'raise':'bet';
  if(type==='fold') {p.state='folded'; g.live--;}
  else {
    const target=a.type==='allin'?v.maxRaiseTo:(a.to??p.bet+v.toCall);
    const cost=target-p.bet;
    p.bet=target; p.stack-=cost; p.invested+=cost; g.pot+=cost;
    if(!p.stack) p.state='allin';
    if(target>g.price) {
      const increment=target-g.price;
      if(increment>=g.increment) g.increment=increment;
      g.price=target;
      for(const q of g.p) if(q.state==='in'&&q.bet<target) g.pending|=1<<q.seat;
    }
  }
  g.actions.push({seat,player:p.player,street:v.street,type,to:p.bet});
  if(g.actions.length>519) throw Error('decision limit');
  g.acted[seat]=p.bet;
  if(g.live===1) { g.actor=-1; return; }
  if(!g.pending) {
    const active=g.p.filter(q=>q.state==='in');
    if(g.round===3||active.length<2) { g.round=3; g.actor=-1; return; }
    g.round++;
    for(const q of g.p) q.bet=0;
    for(const q of active) g.pending |= 1<<q.seat;
    g.price=0; g.increment=100; g.acted.fill(-1); g.actor=g.deal.button;
  }
  do {g.actor=(g.actor+1)%6;} while(!(g.pending&(1<<g.actor)));
}
// Split each contribution layer separately. A single-contributor layer
// returns the uncalled excess. Odd chips go clockwise left of the button.
function payout(players,ranks,button) {
  const awards=Array(6).fill(0);
  let prev=0;
  for(const cap of [...new Set(players.map(p=>p.invested))].sort((a,b)=>a-b)) {
    if(!cap) continue;
    const inPot=players.filter(p=>p.invested>=cap);
    const size=(cap-prev)*inPot.length;
    prev=cap;
    const live=inPot.filter(p=>p.state!=='folded');
    const best=Math.max(...live.map(p=>ranks[p.seat]));
    const winners=live.filter(p=>ranks[p.seat]===best);
    if(!winners.length) throw Error('empty side pot');
    winners.sort((a,b)=>(a.seat+5-button)%6-(b.seat+5-button)%6);
    winners.forEach((p,i)=>awards[p.seat]+=Math.floor(size/winners.length)+(i<size%winners.length?1:0));
  }
  return awards;
}
function finish(g) {
  if(g.actor!==-1) throw Error('betting still open');
  const awards=payout(g.p,g.deal.ranks,g.deal.button);
  const net=g.p.map((p,i)=>awards[i]-p.invested);
  if(net.reduce((a,b)=>a+b,0)!==0 || g.p.some(q=>q.stack<0||q.stack+q.invested!==10000))
    throw Error('chip conservation');
  return net;
}
function summary(g,net) {
  const winners=[], shown=[];
  for(const p of g.p) {
    const {seat,player}=p,amount=net[seat]+p.invested;
    if(amount) winners.push({seat,player,amount});
    if(g.live>1&&p.state!=='folded') shown.push({seat,player,cards:g.deal.holes[seat].slice(),
      rank:TYPES[Math.floor(g.deal.ranks[seat]/UNIT)]});
  }
  return {hand:g.rotation*40+g.rotationHand,board:g.deal.boards[g.round].slice(),winners,shown};
}
module.exports={random,shuffle,deal,start,observe,step,fork,finish,summary,payout,validate,SEATS};
