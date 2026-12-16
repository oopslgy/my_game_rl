// Rank-based evolutionary self-play on the deployed V4 action-head biases.
// All workers use the same game seeds and rotate the same seats for each trial.
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {Arena} from './engine/arena.js';
import {bot} from './engine/bots.js';
import {pythonRandom} from './engine/map.js';
import {createV4} from './engine/v4.js';

const source = readFileSync(process.argv[2] || 'candidate.js','utf8');
const out = process.argv[3] || 'run/search';
const marker = 'const pilot = createV4(';
const begin = source.lastIndexOf(marker)+marker.length;
const end = source.indexOf(');',begin);
if (begin<marker.length || end<0) throw Error('Expected V4-compatible export');
const weights = JSON.parse(source.slice(begin,end));
const bias = 'actor.2.bias';
const original = weights[bias];
const features = [0,1,3,4,5,6,7,8,9,13,14,16,18,20,21,22,30,31,34,35,48,54];
const scales = [.65,.5,.5,.6,.45,.35,.5,.6,.6,.7,.65,1.3,.6,.6,.5,.5,.6,.6,1.3,.55,1,1];
function shifted(delta) {
  const shiftedBias=original.slice();
  features.forEach((column,i)=>{shiftedBias[column]+=delta[i];});
  return {...weights,[bias]:shiftedBias};
}

function play({delta,archive,first,count}) {
  const learner=shifted(delta);
  const past=archive.map(shifted);
  const totals={wins:0,rank:0,points:0,lives:0,stars:0};
  for(let j=0;j<count;j++){
    const seed=first+j;
    const seat=(j+Math.floor(j/4))%4;
    const lineup=[
      ['v4','v3','past'],['v3-shield','v3-boost','v3-shield'],
      ['v4','v4','v4'],['past','v3-boost','v4'],
      ['v3-shield','past','v3-shield'],['v3','v4','v3-boost'],
      ['v3-shield','v3-shield','v3-boost'],['v4','past','past']
    ][j%8];
    const players=Array(4);
    players[seat]=createV4(learner);
    lineup.forEach((name,i)=>{
      const s=(seat+i+1)%4;
      players[s]=name==='past' ? createV4(past[(seed+i)%past.length]) : bot(name,[],seed,s);
    });
    const result=new Arena(seed).run(players);
    if(result.some(t=>t.faults)) throw Error('Invalid packet at '+seed);
    const me=result[seat];
    totals.wins+=me.rank===1 ? 1/result.filter(t=>t.rank===1).length : 0;
    for(const key of ['rank','points','lives','stars'])totals[key]+=me[key];
  }
  const score=(totals.wins-.35*totals.rank+.012*totals.points)/count;
  return {delta,score,...totals};
}

function evaluate(task) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:task,argv:process.argv.slice(2)});
    worker.once('message',resolve);
    worker.once('error',reject);
    worker.once('exit',code=>{if(code) reject(Error('Worker exited '+code));});
  });
}
if(!isMainThread){
  parentPort.postMessage(play(workerData));
} else {
  mkdirSync(out,{recursive:true});
  const uniform=pythonRandom('agx-league-search-5');
  const noise=()=>Math.sqrt(-2*Math.log(1-uniform()))*Math.cos(2*Math.PI*uniform());
  let center=features.map(()=>0);
  const archive=[center];
  const records=[];
  for(let round=0;round<8;round++){
    const first=3800000+round*1000;
    const count=64;
    const population=[center];
    for(let pair=0;pair<4;pair++){
      const change=scales.map(scale=>noise()*scale*(1-.065*round));
      for(const sign of [-1,1])population.push(center.map((x,i)=>x+sign*change[i]));
    }
    const results=await Promise.all(population.map(delta=>evaluate({delta,archive,first,count})));
    results.sort((a,b)=>b.score-a.score);
    const elite=results.slice(0,3);
    center=center.map((old,i)=>.25*old+.75*elite.reduce((s,r)=>s+r.delta[i],0)/elite.length);
    archive.push(center);
    records.push({round,first,count,results,center});
    const prefix=source.slice(0,begin).replace(/本版改动:[^\n]*/, '本版改动: V5 基于 V4，使用历史快照与强对手自博弈搜索动作头偏置，第 '+(round+1)+' 轮。');
    writeFileSync(join(out,'round-'+(round+1)+'.js'),prefix+JSON.stringify(shifted(center))+source.slice(end));
    writeFileSync(join(out,'search.json'),JSON.stringify({features,scales,records}));
    console.log(round+1,elite.map(x=>x.wins),elite.map(x=>x.rank/count));
  }
}
