// A growable InstancedMesh that is refilled from scratch every frame.

import * as THREE from 'three';

const tmpColor = new THREE.Color();

export class Pool {
  mesh: THREE.InstancedMesh;
  private cap: number;
  private n = 0;
  private readonly tint: boolean;
  private readonly parent: THREE.Object3D;

  constructor(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, tint: boolean, shadows = true) {
    this.parent = parent;
    this.cap = cap;
    this.tint = tint;
    this.mesh = this.make(geo, mat, cap, shadows);
  }

  private make(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, shadows: boolean): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(geo, mat, cap);
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = shadows;
    m.receiveShadow = shadows;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (this.tint) {
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.parent.add(m);
    return m;
  }

  begin(): void {
    this.n = 0;
  }

  add(matrix: THREE.Matrix4, color?: number | THREE.Color): void {
    if (this.n >= this.cap) this.grow();
    matrix.toArray(this.mesh.instanceMatrix.array, this.n * 16);
    if (this.tint && color !== undefined) {
      const c = typeof color === 'number' ? tmpColor.setHex(color) : color;
      const arr = this.mesh.instanceColor!.array as Float32Array;
      arr[this.n * 3] = c.r;
      arr[this.n * 3 + 1] = c.g;
      arr[this.n * 3 + 2] = c.b;
    }
    this.n++;
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  private grow(): void {
    const old = this.mesh;
    const cap = this.cap * 2;
    const m = this.make(old.geometry, old.material as THREE.Material, cap, old.castShadow);
    m.renderOrder = old.renderOrder;
    m.count = old.count;
    (m.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
    if (old.instanceColor && m.instanceColor) (m.instanceColor.array as Float32Array).set(old.instanceColor.array as Float32Array);
    this.parent.remove(old);
    old.dispose();
    this.mesh = m;
    this.cap = cap;
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.dispose();
  }
}
