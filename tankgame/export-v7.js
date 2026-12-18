import {export7} from './engine/runtime7.js';
import fs from 'node:fs';
const {weights,skill,iteration,version}=JSON.parse(fs.readFileSync(0,'utf8'));
const source=export7(weights,skill,iteration,true,version);
fs.writeFileSync(process.argv[2],source,{flag:'wx'});
