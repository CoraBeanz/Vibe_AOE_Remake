// Fog-of-war rendering. A small texture (one texel per tile) holds how
// bright each tile should be: 0 = never seen, ~0.45 = seen before,
// 1 = visible now. Every world material samples it by world position, so
// terrain, trees and buildings all darken consistently.

import * as THREE from 'three';
import type { Vision } from '../../sim';

const UNSEEN = 0;
const SEEN = 112;
const VISIBLE = 255;

export class FogOfWar {
  readonly w: number;
  readonly h: number;
  readonly tex: THREE.DataTexture;
  private data: Uint8Array;
  private cur: Float32Array;
  readonly uniforms: { fowTex: { value: THREE.Texture }; fowInv: { value: THREE.Vector2 } };

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h);
    this.cur = new Float32Array(w * h);
    this.tex = new THREE.DataTexture(this.data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
    this.tex.magFilter = THREE.LinearFilter;
    this.tex.minFilter = THREE.LinearFilter;
    this.tex.wrapS = THREE.ClampToEdgeWrapping;
    this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.needsUpdate = true;
    this.uniforms = { fowTex: { value: this.tex }, fowInv: { value: new THREE.Vector2(1 / w, 1 / h) } };
  }

  /** Ease the texture toward the current vision state. k in (0,1]: 1 = snap. */
  update(vision: Vision, k: number): void {
    const { visible, explored } = vision;
    const cur = this.cur;
    const data = this.data;
    const n = cur.length;
    let changed = false;
    for (let i = 0; i < n; i++) {
      const target = visible[i] ? VISIBLE : explored[i] ? SEEN : UNSEEN;
      const c = cur[i];
      if (c === target) continue;
      let v = c + (target - c) * k;
      if (Math.abs(target - v) < 1.5) v = target;
      cur[i] = v;
      data[i] = v;
      changed = true;
    }
    // Only re-upload the texture when something actually moved.
    if (changed) this.tex.needsUpdate = true;
  }

  /** Patch a material so it is darkened by the fog texture. Call once per material. */
  apply<T extends THREE.Material>(mat: T): T {
    const uniforms = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.fowTex = uniforms.fowTex;
      shader.uniforms.fowInv = uniforms.fowInv;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFow;\nuniform vec2 fowInv;')
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 fowP = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            fowP = instanceMatrix * fowP;
          #endif
          fowP = modelMatrix * fowP;
          vFow = fowP.xz * fowInv;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFow;\nuniform sampler2D fowTex;')
        .replace(
          '#include <opaque_fragment>',
          `#include <opaque_fragment>
          float fowV = texture2D( fowTex, vFow ).r;
          float fowG = dot( gl_FragColor.rgb, vec3( 0.3, 0.59, 0.11 ) );
          vec3 fowDim = mix( vec3( fowG ), gl_FragColor.rgb, 0.35 ) * 0.42;
          gl_FragColor.rgb = mix( fowDim, gl_FragColor.rgb, smoothstep( 0.46, 0.95, fowV ) ) * smoothstep( 0.03, 0.4, fowV );`,
        );
    };
    mat.customProgramCacheKey = () => 'fow';
    return mat;
  }
}
