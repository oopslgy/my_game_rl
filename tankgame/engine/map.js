// Reproduce CPython random.Random(str) v2 (UTF-8 + SHA-512, MT19937).
import { createHash } from 'node:crypto';

export function pythonRandom(seed) {
  const bytes = Buffer.from(seed);
  const buf = Buffer.concat([bytes, createHash('sha512').update(bytes).digest()]);
  const key = new Uint32Array(Math.ceil(buf.length / 4));
  for (let p = 0; p < buf.length; p++) key[p >>> 2] |= buf[buf.length-1-p] << (8*(p%4));
  const state = new Uint32Array(624);
  state[0] = 19650218;
  const mix = (v, a) => Math.imul(v ^ (v >>> 30), a);
  for (let i = 1; i < 624; i++) state[i] = mix(state[i-1], 1812433253) + i;
  let i = 1;
  for (let k = 0; k < 624 + 623; k++) {
    const j = k % key.length;
    const first = k < 624;
    state[i] = (state[i] ^ mix(state[i-1], first ? 1664525 : 1566083941)) +
      (first ? key[j]+j : -i);
    if (++i === 624) { state[0] = state[623]; i = 1; }
  }
  state[0] = 0x80000000;
  let pos = 624;
  function draw() {
    if (pos === 624) {
      for (let p = 0; p < 624; p++) {
        const y = (state[p] & 0x80000000) | (state[(p+1)%624] & 0x7fffffff);
        state[p] = state[(p+397)%624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      pos = 0;
    }
    let y = state[pos++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    return (y ^ (y >>> 18)) >>> 0;
  }
  const rand = () => ((draw() >>> 5)*67108864 + (draw() >>> 6)) / 9007199254740992;
  rand.index = n => {
    if (n < 1) throw Error('empty population');
    let v;
    do { v = draw() >>> Math.clz32(n); } while (v >= n);
    return v;
  };
  return rand;
}

export const passable = c => c === '.' || c === 'g';
export const solid = c => c === 's' || c === 'b' || c === 'm';
export const hull = [[0,-1],[1,0],[0,1],[-1,0]];
export const turret = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];
export function orbit(n,x,y) {
  const r = n-1;
  return [[x,y],[r-y,x],[r-x,r-y],[y,r-x]];
}
export function starCells(n) {
  const m = n >> 1;
  return [[m,m], ...orbit(n,m,m-3)];
}

function connected(g, points) {
  const n = g.length, queue = [points[0]], seen = new Uint8Array(n*n);
  seen[points[0][1]*n+points[0][0]] = 1;
  for (let head=0; head<queue.length; head++) {
    const [x,y] = queue[head];
    for (const [dx,dy] of hull) {
      const k = (y+dy)*n+x+dx;
      if (!seen[k] && passable(g[y+dy][x+dx])) {
        queue.push([x+dx,y+dy]);
        seen[k] = 1;
      }
    }
  }
  return points.every(([x,y]) => seen[y*n+x]);
}

export function makeMap(seed, n=21) {
  const rand = pythonRandom('tank-v3-map:'+seed+':'+n);
  const spawns = orbit(n,2,2), stars = starCells(n);
  for (let attempt=0; attempt<64; attempt++) {
    const grid = Array.from({length:n}, () => Array(n).fill('s'));
    // Scan rows but only sample at the lexicographically smallest (x,y) in each orbit.
    for (let y=1; y<n-1; y++) for (let x=1; x<n-1; x++) {
      const cells = orbit(n,x,y);
      if (cells.some(([a,b]) => a < x || (a === x && b < y))) continue;
      const p = rand();
      const tile = p<.06 ? 's' : p<.21 ? 'b' : p<.28 ? 'm' : p<.41 ? 'g' : p<.45 ? 'w' : '.';
      for (const [a,b] of cells) grid[b][a] = tile;
    }
    for (const [x,y] of [...spawns,stars[0]]) {
      for (let j=y-1; j<=y+1; j++) for (let i=x-1; i<=x+1; i++) grid[j][i]='.';
    }
    for (const [x,y] of stars) grid[y][x]='.';
    if (connected(grid,[...spawns,...stars])) return grid.map(row=>row.join(''));
  }
  throw Error('map generation failed');
}
