// SPDX-License-Identifier: AGPL-3.0-or-later
// Ruler math in project millimetres and CSS pixels. No scene or DOM state.
export const mmPerUnit={mm:1,cm:10,m:1000};
export const coord=(axis,px)=>(px-axis.zero)/axis.scale;
export const pixel=(axis,mm)=>axis.zero+mm*axis.scale;
export const pointMM=(p,key)=>1000*(key==='x'?p.x:key==='y'?-p.z:p.y);
export function numberText(mm,unit,english=false) {
  const value=Number((mm/mmPerUnit[unit]).toFixed(9));
  const s=String(value).replace('-','−');
  return english?s:s.replace('.',',');
}

// Pick the densest legible 1/2/5 decade. Integer multiples avoid cumulative
// error, including when an axis reverses. Reserve half a label at both ends.
export function graduations(axis,unit,measure,english=false) {
  const {lo,hi}=axis, px=Math.abs(axis.scale);
  if (!(px>0 && Number.isFinite(px)) || hi<=lo) return null;
  const a=coord(axis,lo), b=coord(axis,hi);
  const first=Math.min(a,b), last=Math.max(a,b);
  const format=x=>numberText(x,unit,english);
  for(let power=Math.max(-5,Math.floor(Math.log10(56/px)));power<=15;power++){
    for(const factor of [1,2,5]){
      const step=factor*10**power, spacing=step*px;
      if(spacing<56-1e-7)continue;
      const start=Math.floor(first/step), end=Math.ceil(last/step);
      if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end))continue;
      let widest=0;
      for(let i=start;i<=end;i++)widest=Math.max(widest,measure(format(i*step)));
      const minimum=Math.max(56,Math.ceil(widest)+18);
      if(spacing<minimum-1e-7)continue;
      const divisions=factor===2?4:5, minor=step/divisions;
      const ticks=[];
      for(let i=Math.ceil(first/minor-1e-8);i<=Math.floor(last/minor+1e-8);i++){
        const value=i*minor, at=pixel(axis,value), major=i%divisions===0;
        const label=major?format(value):'';
        const half=axis.vertical && measure(label)<=31?11:Math.max(12,measure(label)/2+2);
        ticks.push({value,at,major,label:major && at>=lo+half && at<=hi-half ?label:''});
      }
      return {step,spacing,minimum,minor,ticks};
    }
  }
  return null;
}

export function midpoint(points,key){
  let min=Infinity,max=-Infinity;
  for(const p of points){
    const x=pointMM(p,key);
    min=Math.min(min,x);max=Math.max(max,x);
  }
  return (min+max)/2;
}

// A guide wins over a grid and constrains one coordinate. Do not use
// a nearest vertex, the mean, the mouse-down position or a displayed label.
export function draftMove(original,delta,axes,lock,settings) {
  const candidates=[];
  for(const axis of axes){
    const {key,scale,lines}=axis;
    if(lock && key!==lock)continue;
    const start=midpoint(original,key);
    const current=start+pointMM(delta,key);
    if(settings.rulers && settings.guideSnap){
      for(const mm of lines){
        const at=pixel(axis,mm);
        if(at<axis.lo || at>axis.hi)continue;
        const distance=Math.abs((mm-current)*scale);
        if(distance<=9+1e-8)candidates.push({key,mm,distance,start});
      }
    }
  }
  const best=candidates.sort((a,b)=>a.distance-b.distance)[0];
  if(best)return {kind:'guide',values:{[best.key]:(best.mm-best.start)/1000},key:best.key,mm:best.mm};
  if(!settings.gridSnap || !(settings.pitch>0))return null;
  const values={};
  for(const {key} of axes){
    if(lock && key!==lock)continue;
    const start=midpoint(original,key),raw=(start+pointMM(delta,key))/settings.pitch;
    values[key]=(Math.sign(raw)*Math.round(Math.abs(raw))*settings.pitch-start)/1000;
  }
  return Object.keys(values).length?{kind:'grid',values}:null;
}
