'use strict';
const G=require('./game');
const {bots,api,fromFile}=require('./bots');

// Held out from rollouts: different opening ranges, bet sizes and bluff rates.
function outsider(v) {
  const ranks=v.me.cards.map(c=>'23456789TJQKA'.indexOf(c[0])+2);
  const hi=Math.max(...ranks), lo=Math.min(...ranks);
  const hash=v.me.cards.concat(v.board).join('').split('').reduce(
    (a,c)=>Math.imul(a^c.charCodeAt(0),16777619)>>>0,2166136261);
  const u=(hash%997)/997;
  const price=v.toCall, odds=price/(v.pot+price);
  const L=v.legal;
  const giveup={type:price?'fold':'check'}, next={type:price?'call':'check'};
  const attack=size=>{
    const k=L.includes('raise')?'raise':'bet';
    if(!v.canRaise||!L.includes(k)) return next;
    return {type:k,to:Math.max(v.minRaiseTo,Math.min(v.maxRaiseTo,
      v.me.bet+price+Math.floor((v.pot+price)*size)))};
  };
  if(!v.board.length) {
    const score=hi+lo*.75+2*(v.me.cards[0][1]===v.me.cards[1][1])+6*(hi===lo)+
      2*(v.me.position==='BTN'||v.me.position==='CO');
    if(score>26||(score>=19&&price<=150)||(score>=21&&price<800&&u<.33)) return attack(.87);
    if((score>=15&&price<=300)||(score>=19&&price<=800)||(score>=23&&odds<.42)) return next;
    return giveup;
  }
  const {cards:{addCard,rankHand,cardId,UNIT}}=require('./lib');
  const m=[0,0,0,0];
  for(const c of v.board.concat(v.me.cards)) addCard(m,cardId(c));
  const cat=Math.floor(rankHand(m)/UNIT);
  const top=Math.max(...v.board.map(c=>'23456789TJQKA'.indexOf(c[0])+2));
  const good=cat>=2||ranks.includes(top)||(hi===lo&&hi>top);
  if(cat>=3||(good && (!price||u<.32))||(!price&&u<.22)) return attack(u<.55?.6:1.15);
  if(good||cat===1&&odds<.33||odds<.15||hi===14&&u<.12) return next;
  return giveup;
}
const pool={...bots,outsider,prior:v=>api.decide(v,null,.55)};
const groups={
  examples:['tight','mixed','station','tight','mixed'],
  pressure:['tight','mixed','tight','wide','wide'],
  careful:['selective','selective','selective','tight','mixed'],
  unseen:['outsider','outsider','outsider','outsider','outsider']
};
function match(seed,foes,hero,onAction=null) {
  // Independent anonymous assignment, cyclic Latin square for paired tests.
  const rng=G.random(seed), offset=Math.floor(rng()*6);
  const deals=Array.from({length:40},(_,i)=>G.deal(rng,(i+offset)%6));
  const ids=G.shuffle(G.SEATS.slice(),rng), scores=G.SEATS.map(()=>0);
  const policies=[hero,...foes.map(name=>pool[name])];
  let calls=0, vpip=0, pfr=0, shoves=0;
  for(let rot=0;rot<6;rot++) {
    const seating=G.SEATS.map(i=>ids[(i+rot)%6]);
    const recent=[];
    for(let h=0;h<40;h++) {
      const g=G.start(deals[h],seating,rot,h+1,recent.slice());
      let entered=false, raised=false;
      while(g.actor>=0) {
        const v=G.observe(g);
        const action=policies[v.player](v);
        if(!v.player) {
          calls++;
          if(onAction) onAction(v,action);
          if(action.type==='allin') shoves++;
          if(v.street==='preflop') {
            if(!['check','fold'].includes(action.type)) entered=true;
            if(action.type==='raise'||action.type==='allin'&&v.canRaise) raised=true;
          }
        }
        G.step(g,v,action);
      }
      const net=G.finish(g);
      for(const p of g.p) scores[p.player]+=net[p.seat];
      recent.push(G.summary(g,net));
      if(recent.length>3) recent.shift();
      if(entered) vpip++;
      if(raised) pfr++;
    }
  }
  const better=scores.filter(x=>x>scores[0]).length;
  const tied=scores.filter(x=>x===scores[0]).length;
  return {seed,scores,first:better?0:1/tied,rank:1+better+(tied-1)/2,
    mbb:scores[0]/24,calls,vpip,pfr,shoves};
}
if(require.main===module) {
  const [file,group,start,n,trace]=process.argv.slice(2);
  const hero=pool[file] || fromFile(file);
  const data=[];
  const rows=Array.from({length:+n},(_,i)=>match(+start+i,groups[group],hero,
    trace?(v,a)=>data.push([v,a]):null));
  if(trace) require('node:fs').writeFileSync(trace,JSON.stringify(data));
  console.log(JSON.stringify(rows));
}
module.exports={match,groups};
