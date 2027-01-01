import * as THREE from 'three';

/**
 * Reusable beveled & curved procedural geometry builders for high-detail
 * optical see-through cyber-kaiju silhouettes (zero external assets required).
 */

export function createBeveledPlateGeo(
  width: number,
  height: number,
  depth: number,
  bevel: number = 0.005,
  topScale: number = 0.85,
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hh = height * 0.5;
  const tw = hw * topScale;

  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(tw, hh);
  shape.lineTo(-tw, hh);
  shape.closePath();

  const b = Math.min(bevel, Math.min(width, height, depth) * 0.32);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.002, depth - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

export function createHexArmorGeo(
  radius: number,
  depth: number,
  bevel: number = 0.005,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();

  const b = Math.min(bevel, Math.min(radius, depth) * 0.35);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.002, depth - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

export function createCurvedBladeGeo(
  length: number,
  width: number,
  thickness: number,
  curveOffset: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -width * 0.35);
  shape.quadraticCurveTo(length * 0.55, -width * 0.5 + curveOffset * 0.35, length, curveOffset);
  shape.quadraticCurveTo(length * 0.45, width * 0.6 + curveOffset * 0.55, 0, width * 0.45);
  shape.closePath();

  const b = Math.min(thickness * 0.35, 0.003);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, thickness - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 1,
    curveSegments: 8,
  });
  // Align blade so length runs along +Z and thin edge sits on X
  geo.translate(0, 0, -(thickness - b * 2) * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export function createSculptedTorsoGeo(
  botR: number,
  waistR: number,
  chestR: number,
  neckR: number,
  height: number,
  segments: number = 10,
): THREE.BufferGeometry {
  const halfH = height * 0.5;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(Math.max(0.004, botR * 0.65), -halfH),
    new THREE.Vector2(botR, -halfH + height * 0.14),
    new THREE.Vector2(waistR, -halfH + height * 0.36),
    new THREE.Vector2(chestR, -halfH + height * 0.72),
    new THREE.Vector2(chestR * 0.92, halfH - height * 0.1),
    new THREE.Vector2(neckR, halfH),
  ];
  const geo = new THREE.LatheGeometry(profile, segments);
  geo.computeVertexNormals();
  return geo;
}

export function createEnergyConduitGeo(
  points: readonly THREE.Vector3[],
  radius: number = 0.006,
  tubularSegs: number = 12,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => p.clone()));
  const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, 6, false);
  geo.computeVertexNormals();
  return geo;
}

export function createGlowHaloMesh(
  geo: THREE.BufferGeometry,
  colorHex: number,
  opacity: number = 0.24,
  scale: number = 1.14,
): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(scale);
  return { mesh, mat };
}
