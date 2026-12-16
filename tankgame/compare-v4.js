// Paired trials of trusted local submissions, one fresh closure per seat.
import {Arena} from './engine/arena.js';
import {bot} from './engine/bots.js';
import {availableParallelism} from 'node:os';
import {Worker, isMainThread, workerData, parentPort} from 'node:worker_threads';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const league = process.argv[5]==='league';
const teams = league ? {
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
const files = [league?'candidate.js':'agent.js',process.argv[2] || 'candidate.js'];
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
  const result = arena.run(players);
  if (result.some(t=>t.faults)) throw Error('Invalid packet at seed '+seed);
  const player = result[seat];
  player.win = player.rank===1 ? 1/result.filter(t=>t.rank===1).length : 0;
  return player;
}

function simulate({first,stride}) {
  const factories = sources.map(source=>new vm.Script(
    '(function(){\n'+source+'\nreturn act;})').runInThisContext());
  const makeV3 = league ? ()=>bot('v3') : factories[0];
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

function summarize(pairs) {
  const n = pairs.length;
  const mean = values=>values.reduce((a,b)=>a+b,0)/n;
  const metrics = [0,1].map(i=>{
    const values = field=>pairs.map(p=>p.results[i][field]);
    const stats = {};
    for (const field of ['win','rank','points','stars','kills','lives','rejected']) {
      stats[field] = mean(values(field));
    }
    for (const field of ['calls','faults']) stats[field] = values(field).reduce((a,b)=>a+b,0);
    return stats;
  });
  const diff = pairs.map(p=>p.results[1].win-p.results[0].win);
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
  console.log(JSON.stringify(report,null,2));
} else {
  parentPort.postMessage(simulate(workerData));
}
