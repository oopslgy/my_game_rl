// Static inputs PREFLOP and MODELS are embedded by export.py.
// The starting-hand table gives heads-up and four-way random-range equity.
function clip(x,l=0,h=1) { return Math.max(l,Math.min(h,x)); }
function hashView(v) {
  let n=2166136261;
  const s=v.me.cards.join('')+v.board.join('')+v.street+v.me.position+'_'+v.pot+'_'+v.me.bet+'_'+v.toCall;
  for(let i=0;i<s.length;i++) n=Math.imul(n^s.charCodeAt(i),16777619);
  n^=n>>>16; n=Math.imul(n,0x7feb352d); n^=n>>>15;
  return (n>>>0)/4294967296;
}
// Conditional strength against random holes, and against a tighter range.
// Use only the observed cards to form a new hypothetical deck. The sample
// stream has no relationship to the simulator's RNG or the match's deals.
function equity(a,b,board) {
  const mask=[0,0,0,0], known=board.map(cardId);
  let seed=29;
  for(const c of known) { addCard(mask,c); seed=Math.imul(seed,59)+c|0; }
  const me=mask.slice();
  addCard(me,a); addCard(me,b);
  seed=(Math.imul(seed,2801)+a*52+b+1)|0;
  const deck=[];
  for(let c=0;c<52;c++) if(!(me[c/13|0]&(1<<(c%13)))) deck.push(c);
  const now=rankHand(me), n=deck.length, left=5-board.length;
  const other=[0,0,0,0], mine=[0,0,0,0];
  let ahead=0,win=0,weighted=0,mass=0,tied=0,improve=0;
  const count=left?112:990;
  let r=0,s=1;
  for(let i=0;i<count;i++) {
    if(left) {
      for(let j=0;j<2+left;j++) {
        seed ^= seed<<13; seed ^= seed>>>17; seed ^= seed<<5;
        const k=j+((seed>>>0)%(n-j)), tmp=deck[j]; deck[j]=deck[k]; deck[k]=tmp;
      }
    }
    const x=deck[left?0:r],y=deck[left?1:s];
    if(!left && ++s===n) { r++; s=r+1; }
    for(let j=0;j<4;j++) other[j]=mask[j];
    addCard(other,x);addCard(other,y);
    let foe=rankHand(other),hero=now;
    const current=hero>foe?1:hero===foe?0.5:0;
    ahead+=current;
    if(left) {
      for(let j=0;j<4;j++) mine[j]=me[j];
      for(let j=2;j<2+left;j++){addCard(mine,deck[j]);addCard(other,deck[j]);}
      hero=rankHand(mine);foe=rankHand(other);
    }
    const value=hero>foe?1:hero===foe?0.5:0;
    const eq=PREFLOP[handKey(x,y)], w=0.12+clip((eq[0]+eq[1]-0.78)*5);
    win+=value; weighted+=value*w; mass+=w;
    if(hero===foe) tied++;
    if(value>current) improve++;
  }
  return [win/count,weighted/mass,ahead/count,improve/count,tied/count,Math.floor(now/UNIT)];
}
function choices(v) {
  const L=v.legal,call=v.toCall, base=v.me.bet+call, hi=v.maxRaiseTo, lo=v.minRaiseTo;
  const kind=L.includes('raise')?'raise':L.includes('bet')?'bet':null;
  const options=[call&&L.includes('fold')?{type:'fold'}:null,
    L.includes('check')?{type:'check'}:L.includes('call')?{type:'call'}:
    (L.includes('allin')&&call===v.me.stack?{type:'allin'}:null),null,null,null];
  if(!v.canRaise||hi<=base) return options;
  if(L.includes('allin')) options[4]={type:'allin'};
  else if(kind&&lo<=hi) options[4]={type:kind,to:hi};
  if(kind&&lo<=hi) {
    const fractions=v.street==='preflop'?[0.62,1.35]:[0.36,0.92];
    let prev=base;
    for(let i=0;i<2;i++) {
      const target=Math.max(lo,base+Math.floor((v.pot+call)*fractions[i]));
      if(target>prev&&target<hi) {options[2+i]={type:kind,to:target};prev=target;}
    }
  }
  return options;
}
function extract(v) {
  const a=cardId(v.me.cards[0]), b=cardId(v.me.cards[1]);
  const hu=PREFLOP[handKey(a,b)][0], mw=PREFLOP[handKey(a,b)][1];
  const pair=a%13===b%13, suited=(a/13|0)===(b/13|0),highRank=Math.max(a%13,b%13);
  const pf=v.street==='preflop',price=v.toCall, pot=v.pot+price, odds=price/pot;
  let alive=0, behind=0, limpers=0, raises=0, preRaises=0, own=0, previous=-1, last=-1, after=0;
  const offset=pf?3:1, order=(v.seat+12-v.button-offset)%6;
  for(const p of v.players) if(p.state!=='folded') {
    alive++;
    if(p.state==='in' && (p.seat+12-v.button-offset)%6>order) behind++;
  }
  for(const action of v.actions) {
    if(action.type==='raise'||action.type==='bet') {
      if(action.street==='preflop') preRaises++;
      if(action.street===v.street) {
        raises++; after=0; last=action.seat;
        if(action.seat===v.seat) own++;
      } else previous=action.seat;
    } else if(action.type==='call') {
      if(action.street==='preflop'&&preRaises===0) limpers++;
      if(action.street===v.street) after++;
    }
  }
  const [eq,strong,current,draw,tie,cat]=pf?[hu,mw,hu,0,0,0]:equity(a,b,v.board);
  const prior=previous===v.seat, ip=behind===0, faced=price>0, pre=hu*.52+mw*.48;
  const multi=Math.pow(eq,1+0.69*(alive-2));
  const logCost=Math.log(1+price/100), spr=(v.me.stack-price)/pot;
  const features=[
    (hu-.54)*6,(mw-.29)*7,+pair,+suited,(highRank-8)*.25,Math.min(a%13,b%13)/6-1,
    Math.abs(a%13-b%13)/8, +(highRank===12), +(pair&&highRank>=9),
    (eq-.5)*3,(strong-.5)*3,(current-.5)*3,draw*4, tie*2,cat/3,(multi-.5)*3,
    +(v.street==='flop'),+(v.street==='turn'),+(v.street==='river'),
    (alive-2)*.4,behind*.4,+ip,order*.4-1,+(v.me.position==='BB'),+(v.me.position==='SB'),
    +(v.me.position==='BTN'),limpers*.5, Math.min(preRaises,4)*.5,Math.min(raises,4)*.5,
    +(raises>=2),+!!own,+prior,+(last!==-1&&last===previous),after*.5,
    +faced,odds*3,logCost*.5,Math.log(1+spr)*.5,Math.log(pot/500)*.5,
    v.me.invested/5000,+(price===v.me.stack),+v.canRaise
  ];
  // A starting distribution for exploration. Each learned residual changes
  // the log odds of a concrete legal action, including folds and shoves.
  let logits;
  if(pf) {
    const score=pre+0.019*pair+0.011*suited;
    if(raises===0) {
      const cutoff=[.451,.44,.415,.39,.414,.457][order];
      const edge=score-cutoff;
      logits=[0,faced?clip(28*edge-1.3+limpers*.35+(order===4?.8:0),-4,1):0,
        clip(40*edge+.15,-5,3),clip(40*edge-.9,-5,2.7),clip(25*(score-.68)-2.5,-6,.3)];
    } else {
      const need=.409+logCost*.058+.022*(raises-1)-.045*ip-.035*(odds<.23);
      const defend=score+.032*(pair&&price<=500)+.016*suited;
      logits=[0,clip(30*(defend-need),-5,3),clip(35*(score-need-.07),-6,3.6),
        clip(35*(score-need-.10),-6,3),clip(31*(score-.643)-.9,-6,2.5)];
    }
  } else {
    const adjusted=multi+.38*(strong-eq);
    const need=odds+.15+.09*(raises>1)+.05*(price>1000);
    const value=adjusted-.64-.12*faced-.06*(raises>1);
    const pressure=(!faced&&alive===2&&prior)?.95:0;
    const call=faced?clip(10*(adjusted-need),-4,3):0;
    const reference=faced?Math.max(0,call):0;
    logits=[0,call,reference+clip(value*7+.25+pressure+draw*2,-3.5,1.1),
      reference+clip(value*10+pressure*.5,-4,2),
      reference+clip(value*13-1.6*Math.log1p(spr),-6,2.5)];
  }
  const options=choices(v);
  for(let j=0;j<5;j++) if(!options[j]) logits[j]=-1000;
  return {features,logits,options,pf};
}
function residual(x,layers) {
  for(let l=0;l<layers.length;l++) {
    const [W,B]=layers[l], y=[];
    for(let i=0;i<B.length;i++) {
      let z=B[i];
      const w=W[i];
      for(let j=0;j<x.length;j++) z+=x[j]*w[j];
      y.push(l===layers.length-1?4*Math.tanh(z/4):Math.tanh(z));
    }
    x=y;
  }
  return x;
}
function distribution(obs,models,temp=1) {
  let z=obs.logits.slice();
  if(models) {
    const d=residual(obs.features,models[obs.pf?0:1]);
    for(let i=0;i<5;i++) z[i]+=d[i];
  }
  const top=Math.max(...z);
  let sum=0;
  for(let i=0;i<5;i++) {z[i]=Math.exp((z[i]-top)/temp);sum+=z[i];}
  return z.map(v=>v/sum);
}
function pick(prob,u) {
  let best=0;
  for(let i=0;i<5;i++) {
    if(prob[i]>prob[best]) best=i;
    u-=prob[i]; if(u<0) return i;
  }
  return best;
}
function decide(v,models,temp) {
  const obs=extract(v);
  const id=pick(distribution(obs,models,temp),hashView(v));
  return obs.options[id] || obs.options.find(Boolean) || {type:v.legal[0]};
}
function act(view) {
  return decide(view,MODELS,TEMPERATURE);
}
