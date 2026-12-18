// Diagnostic only: four copies of the same submission play each seed.
// Count health lost, excluding spawn protection and shield absorption.
import {Arena} from './engine/arena.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const first=8570000,count=36;
function measure(file){
  const code=readFileSync(file,'utf8');
  const make=new vm.Script('(function(){'+code+'\nreturn act;})').runInThisContext();
  const stats={file,damageBeforeCap:0,selfBeforeCap:0,hpLost:0,ownBombs:0,bombs:0,deaths:0};
  for(let seed=first;seed<first+count;seed++){
    const arena=new Arena(seed);
    const players=arena.tanks.map(()=>make());
    const resolve=arena.damage.bind(arena);
    const explode=arena.explosions.bind(arena);
    let selfShots=[];
    arena.explosions=()=>{
      selfShots=arena.tanks.map(t=>arena.hits[5*t.seat]);
      explode();
    };
    arena.damage=()=>{
      const hp=arena.tanks.map(t=>t.hp);
      for(const t of arena.tanks){
        if(!t.hp || t.effects.spawn_guard)continue;
        for(const u of arena.tanks)stats.damageBeforeCap+=arena.hits[4*t.seat+u.seat];
        const self=arena.hits[5*t.seat];
        stats.selfBeforeCap+=self;
        stats.ownBombs+=self-selfShots[t.seat];
      }
      resolve();
      for(const t of arena.tanks)stats.hpLost+=hp[t.seat]-t.hp;
    };
    const gun=arena.gun.bind(arena);
    arena.gun=(t,c)=>{
      if(c?.type==='bomb' && !t.bombCd && !t.bombActive)stats.bombs++;
      gun(t,c);
    };
    arena.run(players);
    for(const t of arena.tanks)stats.deaths+=t.deaths;
  }
  return stats;
}
console.log(JSON.stringify({first,count,stats:process.argv.slice(2).map(measure)},null,2));
