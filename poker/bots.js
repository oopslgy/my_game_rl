'use strict';
const {read,load}=require('./lib');
const api=new Function('PREFLOP',read('cards.js')+'\n'+read('policy.js')+
  '\nreturn {extract,distribution,decide,pick,choices,residual};')(require('./preflop.json'));
const tight=load('baselines/tight.js','act,p4Strength,p4Preflop,p4Mix,p4Call,p4Passive,p4RaiseTo');
const station=load('baselines/station.js','act'), mixed=load('baselines/mixed.js','act');
const {p4Strength,p4Preflop,p4Mix,p4Call,p4Passive,p4RaiseTo}=tight;
// A wider opponent to diversify the examples' opening and c-bet frequencies.
function wide(v) {
  const u=p4Mix(v), paid=v.toCall>0, call=v.toCall;
  const open=v.me.bet+call+Math.floor((v.pot+call)*(0.45+u*.65));
  if(v.street==='preflop') {
    const s=p4Preflop(v);
    if(s>=12 || (s>=6 && call<=200 && u<.7) || (s>=8&&u<.2)) return p4RaiseTo(v,open);
    if((s>=4&&call<=400)||(s>=9&&call<=1200)) return p4Call(v);
  } else {
    const {value,draw}=p4Strength(v);
    if(value>=.75 || (!paid&&(u<.32||value>=.55)) || (paid&&u<.06&&call<1200)) return p4RaiseTo(v,open);
    if(value+draw>.31+call/(v.pot+call)*.6) return p4Call(v);
  }
  return p4Passive(v);
}
const bots={tight:tight.act,station:station.act,mixed:mixed.act,wide,prior:v=>api.decide(v,null,.65)};
function fromFile(file) { return load(file,'act').act; }
module.exports={api,bots,fromFile};

// A stricter control that discounts random-hand equity on facing large bets.
// It shares the observation encoder but has no learned weights.
function selective(v) {
  const {features:f,options:o}=api.extract(v);
  const odds=v.toCall/(v.pot+v.toCall), paid=v.toCall>0;
  const raise=o[3]||o[2]||o[4]||o[1];
  if(v.street==='preflop') {
    const quality=.52*(f[0]/6+.54)+.48*(f[1]/7+.29)+.02*f[2]+.01*f[3];
    if(v.toCall<=100&&quality>(.4+.025*f[20])) return o[2]||raise;
    if(quality>.59&&v.toCall<1200||quality>.71) return raise;
    if(quality>.43+.05*Math.log1p(v.toCall/100)-.02*f[21]) return o[1];
  } else {
    const e=.55*(f[15]/3+.5)+.45*(f[10]/3+.5);
    if(e>.94 || !paid&&e>.69) return raise;
    if(!paid&&e>.52&&f[31]) return o[2]||o[1];
    if(e>odds+.21+Math.min(.19,v.toCall/24000)+.05*f[29]) return o[1];
  }
  return o[0]||o[1];
}
bots.selective=selective;
