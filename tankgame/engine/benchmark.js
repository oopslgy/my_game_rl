// Paired trials of the actual submission and the frozen V2 file. Trusted code only.
import {Arena} from './arena.js';
import {bot,REFERENCES} from './bots.js';
import {SKILLS} from './tactics.js';
import fs from 'node:fs';
import vm from 'node:vm';

const [path,startArg,countArg,mode='test']=process.argv.slice(2);
const src=fs.readFileSync(path,'utf8');
const factory=new vm.Script('(function(){'+src+'\nreturn act;})').runInThisContext();
const suites={
  clones:['v2','v2','v2'],
  mixed:['v2','collector','duelist'],
  independent:['boost','shield','repair'],
  sizes:['v2','v2','v2'],
  references:REFERENCES
};
const rows=[];
const names=mode==='skills'?['clones']:mode==='val'?['clones','mixed']:Object.keys(suites);
const keys=mode==='skills'?SKILLS:mode==='val'?['deep']:['previous','deep'];
for (const name of names) {
  for (let k=0;k<Number(countArg);k++) {
    const seed=Number(startArg)+rows.length, seat=(k+Math.floor(k/4))%4;
    const size=name==='sizes'?[17,19,23,25][k%4]:21;
    const opponents=name==='references'?REFERENCES.filter((_,i)=>i!==k%4):suites[name];
    const row={name,seed,seat,size,opponents};
    for (const key of keys) {
      const a=new Arena(seed,{size}),bots=Array(4);
      const pilot=key==='previous'?bot('v2',[],seed,seat):factory();
      bots[seat]=obs=>{
        const action=pilot(obs);
        if (mode==='skills' && obs.first) action.loadout=key;
        return action;
      };
      // Count executed commands (not queued intentions) and engine rejections.
      const counts={skillUses:0,fire:0,bomb:0,rejectedGun:0};
      const gun=a.gun.bind(a);
      a.gun=(t,cmd)=>{
        const before=t.rejected;
        gun(t,cmd);
        if (t.seat!==seat || !cmd) return;
        if (t.rejected!==before) counts.rejectedGun++;
        else if (cmd.type==='skill') counts.skillUses++;
        else if (cmd.type==='fire' || cmd.type==='bomb') counts[cmd.type]++;
      };
      opponents.forEach((op,i)=>{
        const s=(seat+1+i)%4;
        bots[s]=bot(op,[],seed,s);
      });
      const result=a.run(bots),r=result[seat];
      if(result.some(t=>t.faults)) throw Error('fault at seed '+seed);
      row[key]={...r,...counts,ticks:a.tick,skill:a.tanks[seat].skill,
        win:r.rank===1?1/result.filter(v=>v.rank===1).length:0};
    }
    rows.push(row);
  }
}
console.log(JSON.stringify(rows));
