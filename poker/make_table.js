// Offline simulation of starting hand features. Only cards in the
// starting hand are fixed. This table contains no match deals.
const {addCard, rankHand, handKey} = require('./lib').cards;
let state=381993;
function next(n) {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return Math.floor((state>>>0)*n/4294967296);
}
const result=[];
const trials = Number(process.argv[2]||100000);
for(let i=0;i<169;i++) {
  const a=(i/13)|0, b=i%13+(a<=i%13?13:0);
  if(handKey(a,b)!==i) throw Error('bad index');
  const deck=Array.from({length:52},(_,k)=>k).filter(c=>c!==a && c!==b);
  let hu=0, mw=0;
  const board=[0,0,0,0], s=board.slice();
  for(let t=0;t<trials;t++) {
    for(let j=0;j<11;j++) {
      const k=j+next(50-j), tmp=deck[k]; deck[k]=deck[j]; deck[j]=tmp;
    }
    board.fill(0);
    for(let j=0;j<5;j++) addCard(board,deck[j]);
    s[0]=board[0];s[1]=board[1];s[2]=board[2];s[3]=board[3];
    addCard(s,a); addCard(s,b);
    const hero=rankHand(s);
    let ties=1;
    for(let j=5;j<11;j+=2) {
      s[0]=board[0];s[1]=board[1];s[2]=board[2];s[3]=board[3];
      addCard(s,deck[j]); addCard(s,deck[j+1]);
      const other=rankHand(s);
      if(other>hero){ties=0;break;}
      if(other===hero) ties++;
      if(j===5) hu+=1/ties;
    }
    if(ties) mw+=1/ties;
  }
  result.push([hu,mw].map(v=>Math.round(1e4*v/trials)/1e4));
}
console.log(JSON.stringify(result));
