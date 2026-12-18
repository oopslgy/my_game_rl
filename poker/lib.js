// Load the same standalone JS sources in Node and in the exported script.
const fs=require('node:fs');
function read(file) {return fs.readFileSync(__dirname+'/'+file,'utf8');}
function load(file, names) {return new Function(read(file)+'\nreturn {'+names+'};')();}
const cards=load('cards.js','cardName,cardId,rankHand,addCard,handKey,UNIT');
module.exports={cards,read,load};
