// Paired trials of trusted local submissions, one fresh closure per seat.
import {Arena,points} from './engine/arena.js';
import {bot} from './engine/bots.js';
import {availableParallelism} from 'node:os';
import {Worker, isMainThread, workerData, parentPort} from 'node:worker_threads';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const legacyV5 = process.argv[5]==='legacy-v5';
const legacyV7 = process.argv[5]==='legacy-v7';
const league = process.argv[5]==='league' || legacyV5 || legacyV7;
const ablate = process.argv[5]==='ablate';
const v6 = process.argv[5]==='v6' || ablate;
const v8 = ['v8','legacy-v8'].includes(process.argv[5]);
const v7 = process.argv[5]==='v7' || process.argv[5]==='legacy-v8';
const teams = process.argv[5]==='v8' ? {
  mirror:['v7','v7','v7'],
  history:['v7','v6','v5'],
  skills:['v7-shield','v7-boost','v7-shield'],
  mixed:['v7','shield','boost']
} : v7 ? {
  mirror:['v6','v6','v6'],
  history:['v6','v5','v4'],
  skills:['v6-shield','v6-boost','v6-shield'],
  mixed:['v6','shield','boost']
} : v6 ? {
  mirror: ['v5','v5','v5'],
  history: ['v5','v4','v3'],
  skills: ['v5-shield','v5-boost','v5-shield'],
  mixed: ['v5','shield','boost']
} : league ? {
  current: ['v4','v4','v4'],
  history: ['v4','v3','v2'],
  shieldHeavy: ['v3-shield','v3-boost','v3-shield'],
  varied: ['v3-boost','v4','v3-shield']
} : {
  mirror: ['v3','v3','v3'],
  previous: ['v2','v2','v2'],
  mixed: ['v3','v2','boost'],
  varied: ['v3','v3-boost','v3-shield']
};
const baseline = v8 ? 'v7.js' : v7 || legacyV7 ? 'v6.js' : v6 || legacyV5 ? 'v5.js' : league ? 'candidate.js' : 'agent.js';
const files = [baseline,process.argv[2] || 'candidate.js'];
if (v7 || v8) files.push(...process.argv.slice(6));
if (ablate) {
  if (process.argv.length!==8) throw Error('Usage: node compare-v4.js combined.js count seed ablate training.js rule.js');
  files.push(...process.argv.slice(6));
  // Unseen lineups to check whether the changes transfer beyond V5 mirrors.
  teams.legacySkills=['v3-shield','v3-boost','v3-shield'];
  teams.scripted=['controller','ambusher','boost'];
}
const count = Number(process.argv[3] || 384);
const start = Number(process.argv[4] || 2100000);
if (!Number.isSafeInteger(count) || count<2 || !Number.isSafeInteger(start)) {
  throw Error('Usage: node compare-v4.js candidate.js gamesPerGroup startSeed');
}
const sources = files.map(file=>readFileSync(file,'utf8'));
const names = Object.keys(teams);
const total = names.length*count;

function runMatch(makePlayer, makeV3, team, seat, seed) {
  const arena = new Arena(seed);
  const players = Array(4);
  players[seat] = makePlayer();
  team.forEach((name,index)=>{
    const other = (seat+index+1)%4;
    if (!name.startsWith('v3')) {
      players[other] = bot(name,[],seed,other);
      return;
    }
    const pilot = makeV3();
    const skill = name.split('-')[1];
    players[other] = observation=>{
      const packet = pilot(observation);
      if (observation.first && skill) packet.loadout = skill;
      return packet;
    };
  });
  let led=0;
  if(v8){
    while(!arena.done && arena.tick<900) arena.step(players);
    if(arena.tick===900 && !arena.done){
      const scores=arena.tanks.map(points);
      led=Number(scores[seat]>Math.max(...scores.filter((_,i)=>i!==seat)));
    }
  }
  const result = arena.run(players);
  if (result.some(t=>t.faults)) throw Error('Invalid packet at seed '+seed);
  const player = result[seat];
  player.win = player.rank===1 ? 1/result.filter(t=>t.rank===1).length : 0;
  if(v8)Object.assign(player,{led,converted:led*player.win,eliminated:Number(!player.lives)});
  return player;
}

function simulate({first,stride}) {
  const factories = sources.map(source=>new vm.Script(
    '(function(){\n'+source+'\nreturn act;})').runInThisContext());
  const makeV3 = league || v6 || v7 ? ()=>bot('v3') : factories[0];
  const pairs = [];
  for (let index=first; index<total; index+=stride) {
    const group = names[Math.floor(index/count)];
    const k = index%count;
    const seat = (k+Math.floor(k/4))%4;
    const seed = start+index;
    const results = factories.map(factory=>
      runMatch(factory,makeV3,teams[group],seat,seed));
    pairs.push({group,seed,seat,results});
  }
  return pairs;
}

function summarize(pairs,left=0,right=1) {
  const n = pairs.length;
  const mean = values=>values.reduce((a,b)=>a+b,0)/n;
  const metrics = [left,right].map(i=>{
    const values = field=>pairs.map(p=>p.results[i][field]);
    const stats = {};
    for (const field of ['win','rank','points','stars','kills','lives','rejected']) {
      stats[field] = mean(values(field));
    }
    for (const field of ['calls','faults']) stats[field] = values(field).reduce((a,b)=>a+b,0);
    if(v8){
      stats.eliminated=mean(values('eliminated'));
      stats.ledAt900=values('led').reduce((a,b)=>a+b,0);
      stats.retained=stats.ledAt900 ? values('converted').reduce((a,b)=>a+b,0)/stats.ledAt900 : null;
    }
    return stats;
  });
  const diff = pairs.map(p=>p.results[right].win-p.results[left].win);
  const delta = mean(diff);
  const margin = 1.96*Math.sqrt(mean(diff.map(x=>(x-delta)**2))/(n-1));
  return {pairs:n,baseline:metrics[0],candidate:metrics[1],delta,ci95:[delta-margin,delta+margin]};
}

if (isMainThread) {
  const stride = Math.min(8,availableParallelism(),total);
  const batches = await Promise.all(Array.from({length:stride},(_,first)=>
    new Promise((resolve,reject)=>{
      const worker = new Worker(new URL(import.meta.url),{
        argv:process.argv.slice(2),
        workerData:{first,stride}
      });
      worker.once('message',resolve);
      worker.once('error',reject);
      worker.once('exit',code=>{if(code) reject(Error('Worker exit '+code));});
    })));
  const pairs = batches.flat().sort((a,b)=>a.seed-b.seed);
  if (pairs.length!==total || pairs.some((pair,i)=>pair.seed!==start+i)) {
    throw Error('Incomplete benchmark or unexpected seed range');
  }
  const report = {start,count,teams,sha256:sources.map(s=>createHash('sha256').update(s).digest('hex'))};
  for (const group of names) report[group] = summarize(pairs.filter(p=>p.group===group));
  report.overall = summarize(pairs);
  if ((v7 || v8) && files.length>2) {
    report.files=files;
    report.candidates=files.slice(1).map((file,i)=>({
      file,overall:summarize(pairs,0,i+1),
      groups:Object.fromEntries(names.map(g=>[g,summarize(pairs.filter(p=>p.group===g),0,i+1).candidate.win]))
    }));
  }
  if (ablate) {
    report.order=['v5','combined','training','rule'];
    report.ablation={};
    for (const group of [...names,'overall']) {
      const set=group==='overall' ? pairs : pairs.filter(p=>p.group===group);
      report.ablation[group]={
        trainingVsV5:summarize(set,0,2),ruleVsV5:summarize(set,0,3),
        combinedVsTraining:summarize(set,2,1),combinedVsRule:summarize(set,3,1)
      };
    }
  }
  console.log(JSON.stringify(report,null,2));
} else {
  parentPort.postMessage(simulate(workerData));
}
