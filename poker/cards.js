// Card id = suit * 13 + rank. Each suit is a 13-bit rank mask.
const RANKS = '23456789TJQKA', SUITS = 'cdhs';
function cardId(c) { return SUITS.indexOf(c[1])*13 + RANKS.indexOf(c[0]); }
function cardName(c) { return RANKS[c%13] + SUITS[(c/13)|0]; }
function addCard(s, c) { s[(c/13)|0] |= 1 << (c%13); }
function high(m) { return 31 - Math.clz32(m); }
function drop(m) { return m ^ (1 << high(m)); }

const straights = new Uint8Array(8192), bestFive = new Uint16Array(8192);
for (let m = 0; m < 8192; m++) {
  let seq = m & (m << 1) & (m << 2) & (m << 3) & (m << 4);
  straights[m] = seq ? high(seq) : (m & 4111) === 4111 ? 3 : 0;
  let b = m;
  while (b && b & (b-1)) {
    const a = b & (b-1), c = a & (a-1), d = c & (c-1), e = d & (d-1);
    if (!e) break;
    if (!(e & (e-1))) { bestFive[m] = b; break; }
    b = a;
  }
}
// Categories occupy distinct intervals. Within a category, integer order
// is exactly lexicographic rank order, including all relevant kickers.
const UNIT = 1 << 20;
function rankHand(s) {
  const a=s[0], b=s[1], c=s[2], d=s[3], ab=a&b, cd=c&d;
  const fl=bestFive[a]||bestFive[b]||bestFive[c]||bestFive[d];
  if (fl) {
    const sf=straights[a]||straights[b]||straights[c]||straights[d];
    return sf ? 8*UNIT+sf : 5*UNIT+fl;
  }
  const m=a|b|c|d, quads=ab&cd;
  if (quads) return 7*UNIT + 16*high(quads) + high(m^quads);
  const triples=(ab&(c|d))|(cd&(a|b)), pairs=ab|cd|((a|b)&(c|d));
  if (triples) {
    const t=high(triples), rem=pairs^(1<<t);
    if (rem) return 6*UNIT+16*t+high(rem);
  }
  if (straights[m]) return 4*UNIT+straights[m];
  if (triples) {
    const k=m^triples;
    return 3*UNIT+256*high(triples)+16*high(k)+high(drop(k));
  }
  if (pairs) {
    const p=high(pairs), rest=drop(pairs), k=m^(1<<p);
    if (rest) return 2*UNIT+256*p+16*high(rest)+high(k^(1<<high(rest)));
    return UNIT+4096*p+256*high(k)+16*high(drop(k))+high(drop(drop(k)));
  }
  return bestFive[m];
}
function handKey(a,b) {
  const h=Math.max(a%13,b%13), l=Math.min(a%13,b%13);
  return (a/13|0)===(b/13|0) ? h*13+l : l*13+h;
}
