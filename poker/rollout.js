'use strict';
// Environment worker only. Model updates, weighting and objective are in train.py.
// Each training hand is independent because stacks reset and the learner
// deliberately ignores recent hands. Full duplicate matches are used for tests.
const G=require('./game'), {api,bots}=require('./bots');
function sample({seed,hands,model,population}) {
  const rng=G.random(seed), pick=arr=>arr[Math.floor(rng()*arr.length)];
  const records=[];
  const current=v=>api.decide(v,model,.8);
  const examples=[
    ['tight','mixed','station','tight','mixed'],
    ['tight','mixed','station','wide','prior'],
    ['mixed','tight','wide','wide','current'],
    ['current','prior','current','tight','mixed'],
    ['current','current','wide','tight','prior'],
    ['tight','tight','mixed','mixed','wide'],
    ['current','tight','station','station','mixed']
  ];
  const diverse=[
    ['tight','mixed','selective','wide','prior'],
    ['tight','tight','mixed','mixed','wide'],
    ['current','current','selective','prior','tight'],
    ['selective','wide','selective','current','mixed'],
    ['current','tight','mixed','wide','prior'],
    ['selective','prior','mixed','selective','tight'],
    ['tight','mixed','wide','current','current'],
    ['tight','mixed','tight','mixed','tight']
  ];
  const pool={...bots,current};
  function heroAct(v) {
    const obs=api.extract(v),probs=api.distribution(obs,model);
    return obs.options[api.pick(probs,rng())];
  }
  for(let i=0;i<hands;i++) {
    const tables=population==='diverse'&&rng()>.045?diverse:examples;
    const players=[heroAct,...G.shuffle(pick(tables).slice(),rng).map(k=>pool[k])];
    const g=G.start(G.deal(rng,Math.floor(rng()*6)));
    // Only terminal net return leaves the environment for a branch.
    function playOut(state) {
      while(state.actor>=0 && state.p[0].state!=='folded') {
        const v=G.observe(state);
        G.step(state,v,players[v.seat](v));
      }
      return state.p[0].state==='folded'?-state.p[0].invested:G.finish(state)[0];
    }
    while(g.actor>=0 && g.p[0].state!=='folded') {
      const v=G.observe(g);
      if(g.actor!==0) { G.step(g,v,players[v.seat](v)); continue; }
      const obs=api.extract(v), probs=api.distribution(obs,model);
      const choice=api.pick(probs,rng());
      // Common deal for every candidate. No action is chosen using these
      // returns. The trajectory itself follows the sampled policy.
      const values=obs.options.map(action=>{
        if(!action) return 0;
        if(action.type==='fold') return -v.me.invested/100;
        const copy=G.fork(g); G.step(copy,v,action);
        return playOut(copy)/100;
      });
      records.push(obs.pf?0:1,(v.pot+v.toCall)/100,...obs.features,...obs.logits,...probs,...values);
      G.step(g,v,obs.options[choice]);
    }
  }
  return Float32Array.from(records);
}
if(require.main===module) {
  const rl=require('node:readline').createInterface({input:process.stdin});
  rl.on('line',line=>{
    const data=sample(JSON.parse(line));
    const head=Buffer.alloc(4);head.writeUInt32LE(data.byteLength);
    process.stdout.write(head);process.stdout.write(Buffer.from(data.buffer));
  });
}
module.exports={sample};
