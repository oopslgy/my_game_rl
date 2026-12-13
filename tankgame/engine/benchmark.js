// Play actual exported source. This runner expects trusted local submissions only.
import {Arena} from './arena.js';
import {bot} from './bots.js';
import fs from 'node:fs';
import vm from 'node:vm';

const [path,startArg,countArg,mode='test']=process.argv.slice(2);
const src=fs.readFileSync(path,'utf8');
const actor=new vm.Script('(function(){'+src+'\nreturn act;})()').runInThisContext();
const suites={clones:['v1','v1','v1'],mixed:['collector','duelist','cautious'],
  independent:['boost','shield','repair'],league:['v1','collector','duelist']};
let rows=[];
for(const name of mode==='val'?['clones','league']:['clones','mixed','independent']) {
  for(let k=0;k<Number(countArg);k++){
    const seed=Number(startArg)+rows.length, seat=(k+Math.floor(k/4))%4;
    const row={name,seed,seat};
    for (const key of mode==='val'?['deep']:['previous','deep']) {
      const a=new Arena(seed),bots=Array(4);
      bots[seat]=key==='deep'?actor:bot('v1');
      suites[name].forEach((op,i)=>bots[(seat+1+i)%4]=bot(op));
      const result=a.run(bots),r=result[seat];
      if(result.some(t=>t.faults)) throw Error('fault');
      row[key]={...r,ticks:a.tick,win:r.rank===1?1/result.filter(v=>v.rank===1).length:0};
    }
    rows.push(row);
  }
}
console.log(JSON.stringify(rows));
