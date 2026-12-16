// Select on shared validation seeds only. The final report must use new seeds.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const [run='run',output='v5.js',summary='results/league-selection.json']=process.argv.slice(2);
const json=file=>JSON.parse(readFileSync(join(run,file),'utf8').replace(/^\uFEFF/,''));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const epochs=readFileSync(join(run,'league/league.jsonl'),'utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
const search=json('search/search.json');
const report={
  score:'win - 0.35 * rank + 0.012 * points',
  searchGames:search.records.reduce((n,r)=>n+r.count*r.results.length,0),
  ppoGames:epochs.reduce((n,r)=>n+r.games,0),
  ppoSteps:epochs.reduce((n,r)=>n+r.steps,0),
  candidates:[]
};
const baseline=hash('candidate.js');
for(const name of ['base','es','ppo4','ppo8','ppo12','ppo16']){
  const file=join(run,name+'-v5.js');
  const result=json(name+'-v5-select.json');
  const {start,count,teams,overall,sha256}=result;
  assert.deepEqual(sha256,[baseline,hash(file)]);
  assert.equal(overall.pairs,count*4);
  assert.equal(overall.candidate.faults,0);
  const validation={start,count,teams,baseline,metrics:overall.baseline};
  report.validation ??= validation;
  assert.deepEqual(validation,report.validation);
  const {win,rank,points}=overall.candidate;
  report.candidates.push({name,sha256:sha256[1],score:win-.35*rank+.012*points,...overall.candidate});
}
report.candidates.sort((a,b)=>b.score-a.score);
const best=report.candidates[0];
report.selected=best.name;
assert(best.score>report.validation.metrics.win-.35*report.validation.metrics.rank+
  .012*report.validation.metrics.points,'No validation improvement over V4');
writeFileSync(output,readFileSync(join(run,best.name+'-v5.js')),{flag:'wx'});
writeFileSync(summary,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.table(report.candidates.map(({name,score,win,rank,points})=>({name,score,win,rank,points})));
console.log('Selected',best.name,'for',output,best.sha256);
