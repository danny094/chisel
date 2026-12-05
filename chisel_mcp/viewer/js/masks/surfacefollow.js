// SPDX-License-Identifier: AGPL-3.0-or-later
import { Triangle, Vector3 } from 'three';

const epsilon = 1e-7; // metres; account for Float32 reference vertices at shared edges
const ambiguous = 'Vorlage hier nicht eindeutig';
const boundary = 'In dieser Zugrichtung endet die Oberfläche';

// Find the local triangle fan at a point. BVH box filtering only locates
// incident faces. Crossing requires one shared, oppositely wound edge in
// the same source mesh (including duplicated GLTF vertices at a normal seam).
function fan(surface, index, point) {
  const {geo, partEnds} = surface;
  const faces = [];
  const scratch = new Vector3();
  geo.boundsTree.shapecast({
    intersectsBounds: box => box.distanceToPoint(point) <= epsilon,
    intersectsTriangle(tri, id) {
      if (tri.closestPointToPoint(point,scratch).distanceToSquared(point) > epsilon**2) return false;
      const corners = [tri.a,tri.b,tri.c];
      const part = partEnds.findIndex(end => geo.index.getX(3*id) < end);
      faces.push({id,part,tri:new Triangle(...corners.map(p => p.clone())),corners:corners.map(p => p.toArray().join(','))});
      return false;
    }
  });
  const seed = faces.find(f => f.id === index);
  if (!seed) return {faces:[]};
  const edgeKey = (part,a,b) => part+'|'+(a<b ? a+'|'+b : b+'|'+a);
  const edges = new Map();
  for (const f of faces) for (let i=0;i<3;i++) {
    const a=f.corners[i], b=f.corners[(i+1)%3];
    const key=edgeKey(f.part,a,b);
    if (!edges.has(key)) edges.set(key,[]);
    edges.get(key).push({face:f,from:a});
  }
  const connected = new Set([seed]);
  for (const f of connected) for (let i=0;i<3;i++) {
    const a=f.corners[i], b=f.corners[(i+1)%3];
    const neighbors=edges.get(edgeKey(f.part,a,b));
    if (neighbors.length!==2 || neighbors[0].from===neighbors[1].from) continue;
    const other=neighbors.find(e => e.face!==f);
    if (other && f.tri.getNormal(new Vector3()).dot(other.face.tri.getNormal(scratch))>0) connected.add(other.face);
  }
  return {faces:[...connected],ambiguous:connected.size!==faces.length};
}

// Descend the distance to the axis candidate on adjacent triangles only.
// A closer disconnected sheet or the reverse side of a fold cannot win.
export function followSurface(surface, start, delta) {
  const tree=surface?.geo.boundsTree;
  const seed=tree?.closestPointToPoint(start,{});
  if (!seed || seed.distance>Math.sqrt(3)*.00005+epsilon) return {error:'Startpunkt liegt außerhalb der Vorlage'};
  if (delta.lengthSq()<1e-20) return {point:start};
  const target=start.clone().add(delta);
  let point=seed.point, index=seed.faceIndex, first=true;
  const visited=new Set();
  while (!visited.has(index) && visited.size<512) {
    const patch=fan(surface,index,point);
    if (!patch.faces.length || (first && patch.ambiguous)) return {error:ambiguous};
    let best=null, distance=Infinity;
    const options=[];
    for (const f of patch.faces) {
      const p=f.tri.closestPointToPoint(target,new Vector3());
      const d=p.distanceTo(target);
      options.push({p,d});
      if (d<distance) { best={p,id:f.id}; distance=d; }
    }
    const step=best.p.clone().sub(point);
    // Opposite, equally near branches at a crease give no unique direction.
    // Neighboring triangles on the same route can agree to floating precision.
    if (options.some(({p,d}) => d-distance<1e-9 &&
        p.clone().sub(point).dot(step)< -(epsilon**2))) return {error:ambiguous};
    if (best.p.distanceTo(point)<=epsilon) {
      if (point.distanceTo(seed.point)<=epsilon) return {error:boundary};
      return {point};
    }
    // The seed face can also take the first step into its own interior.
    if (!first) visited.add(index);
    first=false;
    point=best.p; index=best.id;
  }
  return {error:'Kein eindeutiger zusammenhängender Oberflächenweg'};
}
