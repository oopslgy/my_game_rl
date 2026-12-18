'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const G=require('./game'), {api,bots,fromFile}=require('./bots');
const {cards:{rankHand,cardId,cardName,UNIT,addCard,handKey}}=require('./lib');
const {match,groups}=require('./match');
function rank(cards) {
  const m=[0,0,0,0]; cards.forEach(c=>addCard(m,c)); return rankHand(m);
}
function names(s) {return s.split(' ').map(cardId);}

// Independent, straightforward evaluator that considers all C(7,5) subsets.
function reference(cards) {
  let best=0;
  for(let i=0;i<7;i++) for(let j=i+1;j<7;j++) {
    const five=cards.filter((_,k)=>k!==i && k!==j), count=Array(13).fill(0);
    five.forEach(c=>count[c%13]++);
    const sorted=count.map((_,k)=>k).filter(k=>count[k]).sort((a,b)=>count[b]-count[a]||b-a);
    const [h,l]=sorted;
    const flush=five.every(c=>(c/13|0)===(five[0]/13|0));
    const wheel=sorted.join(',')==='12,3,2,1,0';
    const str=sorted.length===5&&(wheel||h-sorted[4]===4);
    let category=0, ranks=sorted;
    if(str&&flush) category=8;
    else if(count[h]===4) category=7;
    else if(count[h]===3&&count[l]===2) category=6;
    else if(flush) category=5;
    else if(str) category=4;
    else if(count[h]===3) category=3;
    else if(count[h]===2) category=count[l]===2?2:1;
    if(str) ranks=[wheel?3:h];
    const value=category===5||category===0?ranks.reduce((t,r)=>t+2**r,0):ranks.reduce((t,r)=>t*16+r,0);
    best=Math.max(best,category*UNIT+value);
  }
  return best;
}
test('all 52 card ids round trip and 169 starting classes are reachable',()=>{
  const keys=new Set();
  for(let i=0;i<52;i++) {
    assert.equal(cardId(cardName(i)),i);
    for(let j=0;j<i;j++) {
      keys.add(handKey(i,j)); assert.equal(handKey(j,i),handKey(i,j));
    }
  }
  assert.equal(keys.size,169);
});
test('fast evaluator equals an independent best-five enumeration',()=>{
  const rng=G.random(4788);
  const examples=['As 2s 3s 4s 5s Kc 9d','Ac Ad As Kh Ks Kc 6s','4h 4d 4c 4s Ac 6s 5c',
    'As Ah Td Tc Kd Kc 7s','Ah 2c 3c 4d 5h 6s 7d','Kc 2c 4c 8c 3c Jc Ac',
    '9h Th Jh Qh Kh Ah 2s','Ts Td 8s 8d Kd Jd Ad'];
  for(const ex of examples) assert.equal(rank(names(ex)),reference(names(ex)),ex);
  const deck=Array.from({length:52},(_,i)=>i);
  for(let t=0;t<12000;t++) {
    const sample=G.shuffle(deck,rng).slice(0,7);
    assert.equal(rank(sample),reference(sample),sample.map(cardName).join(' '));
  }
});
test('side pots, overage, folded contributions and odd chips left of button',()=>{
  const players=(amounts, folded=[])=>amounts.map((invested,seat)=>(
    {seat,invested,state:folded.includes(seat)?'folded':'in'}));
  assert.deepEqual(G.payout(players([100,300,500,100,0,0],[3,4,5]),[8,7,1,9,0,0],4),[400,400,200,0,0,0]);
  assert.deepEqual(G.payout(players([101,101,101,0,0,0],[2,3,4,5]),[7,7,10,0,0,0],0),[151,152,0,0,0,0]);
});
test('turn order, big blind option, checkdown and no private observations',()=>{
  const g=G.start(G.deal(G.random(9),0));
  let n=0;
  while(g.actor>=0) {
    const v=G.observe(g);
    assert.equal(v.seat,(n<6?n+3:n+1)%6);
    assert.equal(v.actions.length,n++);
    assert.ok(!v.players.some(p=>'cards' in p));
    assert.ok(!('deal' in v));
    assert.equal(v.board.length,[0,3,4,5][g.round]);
    if(n===6) assert.ok(v.legal.includes('raise'));
    G.step(g,v,{type:v.toCall?'call':'check'});
  }
  assert.equal(n,24);
  assert.equal(G.finish(g).reduce((a,b)=>a+b),0);
});
test('short all-in cannot reopen a raise until cumulative increment is reached',()=>{
  const g=G.start(G.deal(G.random(1),0));
  G.step(g,G.observe(g),{type:'raise',to:400});
  g.p[4].stack=530;
  G.step(g,G.observe(g),{type:'allin'});
  const reopened=G.fork(g);
  reopened.p[5].stack=700;
  G.step(reopened,G.observe(reopened),{type:'allin'});
  for(const state of [g,reopened]) {
    while(state.actor!==3) G.step(state,G.observe(state),{type:state.actor===2?'call':'fold'});
    const v=G.observe(state);
    assert.equal(v.canRaise,state===reopened);
    if(!v.canRaise) assert.deepEqual(api.choices(v).slice(2),[null,null,null]);
    else assert.equal(v.minRaiseTo,1000);
  }
});
test('all-in showdown, no extra actions, uncalled raise',()=>{
  for(const response of ['fold','call']) {
    const g=G.start(G.deal(G.random(10),0));
    G.step(g,G.observe(g),{type:'allin'});
    while(g.actor>=0) G.step(g,G.observe(g),{type:response});
    assert.equal(g.actions.length,6);
    const net=G.finish(g);
    if(response==='fold') assert.deepEqual(net,[0,-50,-100,150,0,0]);
    else assert.equal(g.round,3);
  }
});
test('all six positions work across rotations, frozen observations, legal ties and history reset',()=>{
  const act=fromFile(process.env.AGENT_FILE||'agent.js');
  function freeze(obj) {
    if(obj&&typeof obj==='object'&&!Object.isFrozen(obj)) {
      Object.freeze(obj);Object.values(obj).forEach(freeze);
    }
    return obj;
  }
  const full=new Set(), positions=new Set(), streets=new Set();
  const check=(v,a)=>{
    freeze(v);
    assert.equal(v.recent.length,Math.min(v.rotationHand-1,3));
    assert.equal(v.hand,v.rotation*40+v.rotationHand);
    full.add(v.hand);positions.add(v.me.position);streets.add(v.street);
    assert.deepEqual(act(v),a);
    G.validate(v,a);
    assert.deepEqual(act({...v,hand:1,rotation:0,rotationHand:1,recent:[]}),a);
  };
  match(530337,groups.examples,act,check);
  assert.equal(full.size,240); assert.equal(positions.size,6); assert.equal(streets.size,4);
});
test('random legal play conserves chips and all raising targets respect total street bet',()=>{
  const rng=G.random(7019);
  for(let n=0;n<3000;n++) {
    const g=G.start(G.deal(rng,n%6));
    while(g.actor>=0) {
      const v=G.observe(g), opts=api.choices(v).filter(Boolean);
      for(const a of opts) G.validate(v,a);
      const a=opts[Math.floor(rng()*opts.length)];
      G.step(g,v,a);
    }
    G.finish(g);
  }
});
test('closed action contract for restricted states',()=>{
  const v=G.observe(G.start(G.deal(G.random(3),2)));
  for(const sub of [
    {canRaise:false,legal:['fold','call']},
    {canRaise:false,legal:['fold','allin'],toCall:v.me.stack},
    {canRaise:true,legal:['fold','call','allin'],minRaiseTo:10000},
    {canRaise:false,legal:['check'],toCall:0},
    {canRaise:true,legal:['check','bet','allin'],toCall:0,minRaiseTo:100},
  ]) {
    const obs={...v,...sub}, a=fromFile(process.env.AGENT_FILE||'agent.js')(obs);
    G.validate(obs,a); assert.equal(JSON.stringify(a).length<65536,true);
  }
});
