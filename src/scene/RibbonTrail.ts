import * as THREE from 'three';

const SEGMENT_COUNT = 12;

export class RibbonTrail {
  public readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;

  private readonly tipsX = new Float32Array(SEGMENT_COUNT);
  private readonly tipsY = new Float32Array(SEGMENT_COUNT);
  private readonly tipsZ = new Float32Array(SEGMENT_COUNT);

  private readonly basesX = new Float32Array(SEGMENT_COUNT);
  private readonly basesY = new Float32Array(SEGMENT_COUNT);
  private readonly basesZ = new Float32Array(SEGMENT_COUNT);

  private readonly baseColor: THREE.Color;
  private readonly hotColor = new THREE.Color(0xffffff);
  private readonly tmpColor = new THREE.Color();

  private count = 0;
  private fade = 0;

  constructor(colorHex: number, container: THREE.Group) {
    this.baseColor = new THREE.Color(colorHex);

    const vertexCount = SEGMENT_COUNT * 2;
    this.positions = new Float32Array(vertexCount * 3);
    this.colors = new Float32Array(vertexCount * 3);

    const indices: number[] = [];
    for (let i = 0; i < SEGMENT_COUNT - 1; i += 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setIndex(indices);
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    container.add(this.mesh);
  }

  public setColor(colorHex: number): void {
    this.baseColor.setHex(colorHex);
  }

  public clear(): void {
    this.count = 0;
    this.fade = 0;
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
  }

  public pushSegment(tip: THREE.Vector3, base: THREE.Vector3): void {
    // Shift ring buffer toward older tail (zero allocations)
    for (let i = SEGMENT_COUNT - 1; i > 0; i -= 1) {
      this.tipsX[i] = this.tipsX[i - 1];
      this.tipsY[i] = this.tipsY[i - 1];
      this.tipsZ[i] = this.tipsZ[i - 1];
      this.basesX[i] = this.basesX[i - 1];
      this.basesY[i] = this.basesY[i - 1];
      this.basesZ[i] = this.basesZ[i - 1];
    }

    this.tipsX[0] = tip.x;
    this.tipsY[0] = tip.y;
    this.tipsZ[0] = tip.z;
    this.basesX[0] = base.x;
    this.basesY[0] = base.y;
    this.basesZ[0] = base.z;

    if (this.count < SEGMENT_COUNT) {
      this.count += 1;
    }
    this.fade = 1.0;
  }

  public update(dt: number, active: boolean): void {
    if (!active) {
      this.fade = Math.max(0, this.fade - dt * 5.2);
      if (this.fade <= 0.01) {
        this.clear();
        return;
      }
    }

    if (this.count < 2) {
      this.mesh.visible = false;
      this.geometry.setDrawRange(0, 0);
      return;
    }

    this.mesh.visible = true;
    const denom = Math.max(1, this.count - 1);
    for (let i = 0; i < this.count; i += 1) {
      const t = 1 - i / denom; // 1 at leading blade, 0 at trailing tip
      const intensity = t * t * this.fade;
      const vi = i * 6;

      this.positions[vi] = this.tipsX[i];
      this.positions[vi + 1] = this.tipsY[i];
      this.positions[vi + 2] = this.tipsZ[i];

      this.positions[vi + 3] = this.basesX[i];
      this.positions[vi + 4] = this.basesY[i];
      this.positions[vi + 5] = this.basesZ[i];

      this.tmpColor.copy(this.baseColor).lerp(this.hotColor, t * 0.55).multiplyScalar(intensity);
      this.colors[vi] = this.tmpColor.r;
      this.colors[vi + 1] = this.tmpColor.g;
      this.colors[vi + 2] = this.tmpColor.b;

      const innerIntensity = intensity * 0.48;
      this.colors[vi + 3] = this.baseColor.r * innerIntensity;
      this.colors[vi + 4] = this.baseColor.g * innerIntensity;
      this.colors[vi + 5] = this.baseColor.b * innerIntensity;
    }

    const posAttr = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const colAttr = this.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.geometry.setDrawRange(0, (this.count - 1) * 6);
  }

  public dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
