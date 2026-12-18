// Use the exact frozen V6 planner and network for both Node workers and the
// standalone export. The submission itself has no filesystem or vm dependency.
import fs from 'node:fs';
import vm from 'node:vm';
const read=path=>fs.readFileSync(new URL(path,import.meta.url),'utf8').replaceAll('\r\n','\n');
const base=read('../v6.js');
const split=base.indexOf('function createStallBreaker()');
const marker='    const move=score(p.rows,weights,0), mi=top(move);';
const end='    const gi=top(gun);';
const a=base.indexOf(marker), b=base.indexOf(end,a);
if(a<0 || b<a || split<b || !base.includes('tick-since>=8'))throw Error('Expected the frozen V6 runtime');
const rules=read('v7.js').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const runtime=base.slice(0,a)+`    const move=score(p.rows,weights,0);
    const gun=score(p.features,weights,LAYOUT.move);
    const mi=adjust7(p,move,gun);
`+base.slice(b,split)+rules+`
function makePlan7(skill,lookahead=true){
  return planner7(createPlanner,cancelIncoming,skill,lookahead);
}
function send7(p,mi,gi){return packet7(packetFor,p,mi,gi);}
function createV7(w,skill,trace,lookahead=true){
  return createDeep(w,makePlan7(skill,lookahead),send7,trace);
}
`;
function runtimeFor(version){
  if(version===7)return runtime;
  if(version===8){
    const policy=read('safety8.js').replace(/^import .*$/gm,'').replace(/^export /gm,'');
    const hook='  return planner7(createPlanner,cancelIncoming,skill,lookahead);';
    if(!runtime.includes(hook))throw Error('Missing shared plan hook');
    return runtime.replace(hook,
      '  const base=planner7(createPlanner,cancelIncoming,skill,lookahead);\n  let map;\n  return o=>{ if(o.map)map=o.map; return safety8(o,base(o),map); };')+policy+'\n';
  }
  if(version!=='defense')throw Error('Unknown policy version');
  const policy=read('v8.js').replace(/^export /gm,'');
  if(!runtime.includes('  return planner7(createPlanner,cancelIncoming,skill,lookahead);'))
    throw Error('Missing shared plan hook');
  return runtime.replace('  return planner7(createPlanner,cancelIncoming,skill,lookahead);',
    '  const base=planner7(createPlanner,cancelIncoming,skill,lookahead);\n  return o=>adjust8(o,base(o));')+policy+'\n';
}
export function sharedRuntime(version=7){
  return new vm.Script('(function(){'+runtimeFor(version)+'\nreturn {makePlan7,send7,createV7};})()').runInThisContext();
}
export const shared7=sharedRuntime();
export function export7(weights,skill,iteration,lookahead=true,version=7){
  if(version!==7 && skill!=='repair')throw Error('V8 requires repair');
  const index=['shield','boost','cloak','repair','pierce'].indexOf(skill);
  if(![0,1,3].includes(index) || !Number.isInteger(iteration))throw Error('Invalid V7 model');
  const header=version===8 ? '本版改动: V8 使用 V7 维修权重，预测自身反弹弹道并提前规避爆炸，追加训练 '+iteration+' 轮。' :
    version==='defense' ? '本版改动: V8 维修专项第 '+iteration+' 轮，按血量、冷却和局势调整行动。' :
    '本版改动: V7 '+skill+' 专项第 '+iteration+' 轮，训练和部署共享预测与动作评分，强化第一名奖励。';
  const result=runtimeFor(version).replace(/本版改动:[^\n]*/,header)+
    'const pilot=createV7('+JSON.stringify(weights)+','+index+',undefined,'+lookahead+');\n'+
    'function act(observation){return pilot(observation);}\n';
  if(Buffer.byteLength(result)>4194304)throw Error('Exceeded 4 MiB');
  new vm.Script(result);
  return result;
}
