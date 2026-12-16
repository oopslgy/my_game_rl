// Run with Node 20+ from the tankgame folder. No Python model conversion needed.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const root = path.dirname(fileURLToPath(import.meta.url));
const baseline = fs.readFileSync(path.join(root,'agent.js'),'utf8');
const marker = 'const pilot = createDeep(';
const offset = baseline.lastIndexOf(marker);
const end = baseline.indexOf(');',offset);
if (offset<0 || end<0) throw Error('Expected a V3 export in agent.js');
const weights = baseline.slice(offset+marker.length,end);
const model = JSON.parse(weights);
if (model['actor.2.bias']?.length!==68) throw Error('Expected V3 action dimensions');
const extension = fs.readFileSync(path.join(root,'engine/v4.js'),'utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'').trim();
const source = baseline.slice(0,offset)
  .replace(/本版改动:[^\r\n]*/, '本版改动: V4 在 V3 第 40 轮权重上增加逐拍避险、碰撞抵消和候选动作重评分。')
  + extension + '\nconst pilot = createV4(' + weights + ');\n'
  + 'function act(observation) { return pilot(observation); }\n';
if (Buffer.byteLength(source)>4194304) throw Error('4 MiB source budget exceeded');
new vm.Script(source);
const out = path.resolve(process.argv[2] || path.join(root,'candidate.js'));
if (out===path.join(root,'agent.js')) throw Error('Keep agent.js as the baseline');
fs.writeFileSync(out,source,{flag:'wx'});
console.log(out, Buffer.byteLength(source),'bytes');
