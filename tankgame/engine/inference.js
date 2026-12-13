import {createPlanner,packetFor} from './plan.js';
import {LAYOUT} from './tactics.js';
// PyTorch Conv2d cross-correlation, channel-major layout and GRU r,z,n gate order.
// No file, network, clock or host-specific APIs.
export function createDeep(w, planner, pack, trace) {
  const plan=planner || createPlanner(), send=pack || packetFor;
  let h=new Float32Array(32), deaths=-1;
  const sigmoid=x=>1/(1+Math.exp(-x));
  function conv(x,n,k,stride,name) {
    const W=w[name+'.weight'], B=w[name+'.bias'], m=((n-k)/stride+1)|0;
    const out=new Float32Array(8*m*m);
    let j=0;
    for(let f=0;f<8;f++) for(let y=0;y<m;y++) for(let a=0;a<m;a++) {
      let t=B[f], p=f*8*k*k;
      for(let c=0;c<8;c++) for(let b=0;b<k;b++){
        let idx=c*n*n+(y*stride+b)*n+a*stride;
        for(let i=0;i<k;i++) t+=x[idx++]*W[p++];
      }
      out[j++]=t>0?t:0;
    }
    return out;
  }
  function dense(x,layer,suffix,tanh) {
    const W=w[layer+'.weight'+suffix], B=w[layer+'.bias'+suffix];
    const out=new Float32Array(B.length);
    let p=0;
    for(let i=0;i<B.length;i++){
      let t=B[i];
      for(let j=0;j<x.length;j++) t+=W[p++]*x[j];
      out[i]=tanh?Math.tanh(t):t;
    }
    return out;
  }
  function score(rows,weights,start) {
    return rows.map(f=>{
      let v=0;
      for(let i=0;i<f.length;i++) v+=weights[start+i]*f[i];
      return v;
    });
  }
  const top=x=>x.indexOf(Math.max(...x));
  return function actDeep(o) {
    if(o.first || deaths!==o.me.deaths) h.fill(0);
    deaths=o.me.deaths;
    const p=plan(o);
    const x=new Float32Array(32+LAYOUT.state);
    x.set(conv(conv(p.grid,7,3,2,'conv1'),3,2,1,'conv2'));
    x.set(p.state,32);
    const a=dense(x,'gru','_ih_l0'), b=dense(h,'gru','_hh_l0');
    for(let i=0;i<32;i++){
      const r=sigmoid(a[i]+b[i]), z=sigmoid(a[i+32]+b[i+32]);
      const n=Math.tanh(a[i+64]+r*b[i+64]);
      h[i]=(1-z)*n+z*h[i];
    }
    const weights=dense(dense(h,'actor.0','',true),'actor.2','');
    const move=score(p.rows,weights,0), mi=top(move);
    const gun=score(p.features,weights,LAYOUT.move);
    if(p.rows[mi][37]) for(let i=0;i<gun.length;i++) if(p.features[i][16]) gun[i]=-1e9;
    const gi=top(gun);
    const loadout=p.first?dense(p.state.slice(-LAYOUT.opening),'loadout',''):null;
    const si=p.first?top(loadout):0;
    if(trace) trace(p,h,move,gun,mi,gi,loadout,si);
    return send(p,mi,gi,si);
  };
}
