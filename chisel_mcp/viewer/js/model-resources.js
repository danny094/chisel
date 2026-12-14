// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 danny and Chisel contributors

// Capture ownership before shading or any other feature attaches shared viewer resources.
export function ownModelResources(gltf) {
  const resources = new Set();
  const materials = new Set();
  const images = new Set();
  for (const scene of new Set([gltf.scene, ...(gltf.scenes || [])])) {
    scene?.traverse((node) => {
      if (node.geometry) resources.add(node.geometry);
      if (node.skeleton) resources.add(node.skeleton);
      if (node.isInstancedMesh) resources.add(node);
      for (const material of [node.material].flat()) if (material) materials.add(material);
    });
  }
  for (const material of materials) {
    resources.add(material);
    for (const value of Object.values(material)) {
      if (!value?.isTexture) continue;
      resources.add(value);
      const image = value.source?.data;
      if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) images.add(image);
    }
  }
  return () => {
    for (const resource of resources) resource.dispose();
    for (const image of images) image.close();
    resources.clear();
    images.clear();
  };
}
