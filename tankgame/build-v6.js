// Apply the policy change to either the frozen V5 or a continued PPO export.
import fs from 'node:fs';
import vm from 'node:vm';
const [input,output]=process.argv.slice(2);
if (!input || !output) throw Error('Usage: node build-v6.js input-v5.js output.js');
const source=fs.readFileSync(input,'utf8');
const extension=fs.readFileSync(new URL('engine/v6.js',import.meta.url),'utf8')
  .replace(/^export /gm,'').trim();
const factory='function createV4(weights) {';
const beforeGun='    for (let i=0; i<gun.length; i++) {';
if (!source.includes('!rivals.length && tick-since>=8') ||
    source.includes('createStallBreaker') ||
    [factory,beforeGun].some(marker=>source.split(marker).length!==2)) {
  throw Error('Expected a single V5-compatible submission');
}
const result=source.replace(factory,extension+'\n'+factory+'\n  const breakStall=createStallBreaker();')
  .replace(beforeGun,'    mi=breakStall(current,plan,move,mi,incoming);\n'+beforeGun)
  .replace(/本版改动: V5 ([^，\r\n]+)/,'本版改动: V6 $1，按比分与停滞时长调整抢星选择');
if (Buffer.byteLength(result)>4194304) throw Error('Exceeded 4 MiB');
new vm.Script(result);
fs.writeFileSync(output,result,{flag:'wx'});
console.log(output,Buffer.byteLength(result),'bytes');
