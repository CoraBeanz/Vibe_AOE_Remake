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

  /**
   * Fast path for the most common instance: scaled, turned about the vertical (pass its cosine and sine) and
   * placed. Writes the matrix straight into the buffer; r, g, b are linear and used only by tinted pools.
   */
  addYS(x: number, y: number, z: number, sx: number, sy: number, sz: number, cos: number, sin: number, r: number, g: number, b: number): void {
    if (this.n >= this.cap) this.grow();
    const a = this.mesh.instanceMatrix.array as Float32Array;
    const o = this.n * 16;
    a[o] = cos * sx;
    a[o + 1] = 0;
    a[o + 2] = -sin * sx;
    a[o + 3] = 0;
    a[o + 4] = 0;
    a[o + 5] = sy;
    a[o + 6] = 0;
    a[o + 7] = 0;
    a[o + 8] = sin * sz;
    a[o + 9] = 0;
    a[o + 10] = cos * sz;
    a[o + 11] = 0;
    a[o + 12] = x;
    a[o + 13] = y;
    a[o + 14] = z;
    a[o + 15] = 1;
    if (this.tint) {
      const c = this.mesh.instanceColor!.array as Float32Array;
      c[this.n * 3] = r;
      c[this.n * 3 + 1] = g;
      c[this.n * 3 + 2] = b;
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
