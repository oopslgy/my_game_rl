import {initial, createPilot} from './policy.js';

// Fixed opponents differing in objective, risk appetite and ability usage.
export function variant(kind) {
  const [move,gun]=initial.map(w=>w.slice());
  if (kind==='collector') {
    move[0]=4; move[1]=2; move[4]=2; move[21]=1; gun[10]=.5;
  } else if (kind==='duelist') {
    move[13]=.45; move[14]=.45; move[18]=.7; move[5]=-.1;
    gun[0]=1.1; gun[16]=-.3; gun[11]=3;
  } else if (kind==='cautious') {
    move[8]=1.2; move[9]=-1.4; move[12]=-2; move[16]=1.7; gun[10]=1.4; gun[12]=2;
  } else if (kind!=='initial') throw Error('unknown opponent');
  return createPilot([move,gun]);
}
