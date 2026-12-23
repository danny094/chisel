// SPDX-License-Identifier: AGPL-3.0-or-later
// One weight per vertex for this loaded sculpt mesh. The display
// references the same index and positions. No duplicate surface or pick target.
import * as THREE from 'three';

export function protection(sm, initial = null, target = false) {
  if (sm.mask) return sm.mask;
  const bits = initial ?? new Uint8Array(sm.count);
  const attr = new THREE.BufferAttribute(bits,1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',sm.mesh.geometry.getAttribute('position'));
  geo.setIndex(sm.mesh.geometry.index);
  geo.setAttribute('protectedPoint',attr);
  const mat = new THREE.ShaderMaterial({
    uniforms:{surfaceOpacity:{value:1}},
    transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2, polygonOffsetUnits:-2,
    vertexShader:`attribute float protectedPoint;
      varying float strength;
      void main(){
        strength = protectedPoint;
        // Use the same projection order as the MatCap and opacity depth pass.
        #include <begin_vertex>
        #include <project_vertex>
      }`,
    fragmentShader:`uniform float surfaceOpacity; varying float strength;
      void main(){
        if (strength<0.01) discard;
        gl_FragColor=vec4(${target?'0.04,0.64,0.56,strength*0.36':'0.43,0.15,0.92,strength*0.68'}*surfaceOpacity);
        #include <colorspace_fragment>
      }`
  });
  const tint=new THREE.Mesh(geo,mat);
  tint.frustumCulled=false;
  tint.renderOrder=4;
  tint.onBeforeRender=()=>{ mat.uniforms.surfaceOpacity.value=sm.mesh.material.opacity; };
  tint.raycast=()=>{};
  sm.mesh.add(tint);
  sm.mask={bits,attr,tint};
  return sm.mask;
}

export function paintProtection(sm, indices, value) {
  if (!indices.length) return;
  const {bits,attr}=protection(sm);
  let lo=bits.length, hi=-1;
  for (const i of indices) if (bits[i]!==value) {
    bits[i]=value;
    lo=Math.min(lo,i); hi=Math.max(hi,i);
  }
  if (hi>=lo) {
    attr.addUpdateRange?.(lo,hi-lo+1);
    attr.needsUpdate=true;
  }
}

export function invertProtection(sm) {
  const {bits,attr}=protection(sm);
  for (let i=0;i<bits.length;i++) bits[i]=1-bits[i];
  attr.clearUpdateRanges?.();
  attr.needsUpdate=true;
}

export function clearProtection(sm) {
  if (sm.mask) {
    const {tint}=sm.mask;
    tint.removeFromParent();
    tint.geometry.deleteAttribute('position');
    tint.geometry.setIndex(null);
    tint.geometry.dispose();
    tint.material.dispose();
    sm.mask=null;
  }
  sm.paintMask=false;
}
