// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors
// Millimetres in the picker, metres in the mask. Both meshes use the same shank ring.
export const screw = {
  color:'#DBA46C',
  dimensions:[
    ['shaft','Schaft und Öffnung · Ø',8,1,40,.1],
    ['head','Kopf · Ø',14,2,80,.1],
    ['length','Länge ab Kopfunterseite',16,1,200,.5],
  ],
  array:[['count','Anzahl',3,2,16,1],['pitch','Achsabstand',32,1,500,.5]],
};
export const circle=Array.from({length:32},(_,i)=>[Math.cos(i*Math.PI/16),Math.sin(i*Math.PI/16)]);

// A separate closed part with a chamfered head and an actual recessed drive.
export function fastener(at,r,h,l) {
  const v=[], faces=[], groups=[];
  const add=(f,id)=>{faces.push(f);groups.push(id);};
  let last;
  function ring(radius,z,group,slot=false) {
    const row=circle.map(([x,y])=>{
      const d=slot ? radius/Math.max(Math.abs(x),Math.abs(y)/Math.tan(Math.PI/16)) : radius;
      return v.push(at(d*x,d*y,z))-1;
    });
    if (!last) add(row.slice().reverse(),2);
    else row.forEach((b,i)=>{
      const j=(i+1)%row.length;
      add([last[i],last[j],row[j],b],group);
    });
    last=row;
  }
  ring(r,-l);
  ring(r,0,3);
  ring(h,0,4);
  ring(h,h*.38,1);
  ring(h*.90,h*.48,1);
  ring(h*.72,h*.48,1,true);
  ring(h*.72,h*.23,6,true);
  // Avoid a collinear n-gon across the floor of the recess.
  const center=v.push(at(0,0,h*.23))-1;
  last.forEach((a,i)=>add([a,last[(i+1)%last.length],center],6));
  return {v,faces,groups};
}
