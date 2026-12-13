import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';

test('offline replay renders both timelines, seeks, plays and resets without a server',()=>{
  const html=fs.readFileSync(new URL('../replay.html',import.meta.url),'utf8');
  const source=html.split('<script>')[1].split('</script>')[0];
  const elements={},ctx={},callbacks=[];
  let draws=0;
  for (const method of ['setTransform','fillRect','beginPath','arc','stroke','fill','fillText','save','translate','rotate','restore'])
    ctx[method]=()=>{draws++;};
  const document={getElementById:id=>elements[id],addEventListener(){}};
  for (const [,id] of html.matchAll(/ id="(\w+)"/g)) {
    elements[id]={getContext:()=>ctx,classList:{toggle(){}}};
  }
  const scope=vm.createContext({document,performance:{now:()=>0},requestAnimationFrame:fn=>callbacks.push(fn)});
  vm.runInContext(source,scope);
  assert(draws>441);
  const {time,play,reset,before,after,rate,status}=elements;
  const length=time.max;
  for (const button of [before,after]) {
    button.onclick();
    assert(time.max>=1 && time.max<=1200);
    for (let i=0;i<=time.max;i++) {time.value=i;time.oninput();}
    assert(status.textContent.includes('名'));
  }
  assert.equal(length,time.max);
  reset.onclick(); assert.equal(time.value,0);
  rate.value='2'; play.onclick(); callbacks.shift()(500); assert.equal(time.value,10);
  callbacks.shift()(125000); assert.equal(play.textContent,'重播');
});
