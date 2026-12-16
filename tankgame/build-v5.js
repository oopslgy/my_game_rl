// Keep the archived V3 and V4 submissions byte-for-byte reproducible.
// Apply the new planning rule only to a V4-compatible single-file export.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const [input='candidate.js',output='v5.js'] = process.argv.slice(2);
const source = fs.readFileSync(input,'utf8');
const oldGate = '((!rivals.length && tick-since>=10) || tick-holdSince>=30)';
if (source.split(oldGate).length!==2 || !source.includes('const pilot = createV4(')) {
  throw Error('Expected exactly one V4 progress gate and a V4-compatible model');
}
// A stationary player can be waiting for a safe path. Under contention keep
// all legal candidates available to the actor instead of forcing a step.
const result = source.replace(oldGate,'!rivals.length && tick-since>=8')
  .replace('since, lastPos, holdSince;', 'since;')
  .replaceAll('goal=-1; lastPos=-1;', 'goal=-1;')
  .replace(/^ *if \(pos!==lastPos\).*\r?\n/m,'')
  .replace(/本版改动: ([^\r\n]+)/, (_,text)=>
    '本版改动: '+text.replace(/^V4 /,'V5 继承 V4，')+' 仅在无可见对手时强制脱离停滞。');
if (/\b(lastPos|holdSince)\b/.test(result) || Buffer.byteLength(result)>4194304) {
  throw Error('Unexpected planner format or exceeded 4 MiB');
}
new vm.Script(result);
fs.writeFileSync(output,result,{flag:'wx'});
console.log(path.resolve(output),Buffer.byteLength(result),'bytes');
