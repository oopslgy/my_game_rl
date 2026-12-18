// A diagnostic distinct from scoring. Count uninterrupted stretches during
// which no tank changes its settled cell or number of lives in mirror games.
import {Arena} from './engine/arena.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(process.argv[2] || 'v5.js','utf8');
const make=new vm.Script('(function(){\n'+source+'\nreturn act;})').runInThisContext();
const start=6200000, peaks=[];
for(let seed=start;seed<start+20;seed++){
  const arena=new Arena(seed),players=arena.tanks.map(()=>make());
  let peak=0,last='',since=0;
  while(!arena.done) {
    arena.step(players);
    const positions=arena.tanks.map(t=>[t.x,t.y,t.lives]).join(',');
    if(last!==positions){since=arena.tick;last=positions;}
    peak=Math.max(peak,arena.tick-since);
  }
  peaks.push(peak);
}
console.log(JSON.stringify({start,peaks,over600:peaks.filter(x=>x>600).length}));
