// Fog-of-war rendering, and the other things every world material shares.
//
// A small texture (one texel per tile) holds how bright each tile should be:
// 0 = never seen, ~0.45 = seen before, 1 = visible now. Every world material
// samples it by world position, so terrain, trees and buildings all darken
// consistently.
//
// The same shader patch carries the cheap "living world" effects, each one a
// few instructions with no extra pass and no extra texture beyond one small
// generated noise tile: drifting cloud shadows, wind sway driven by a vertex
// attribute, ground grain, water ripples and shore foam. They are compiled in
// only when the quality profile asks for them (`setFx`).

import * as THREE from 'three';
import type { Vision } from '../../sim';

const UNSEEN = 0;
const SEEN = 112;
const VISIBLE = 255;

/** What a material does on top of the fog of war. */
export interface ShaderOpts {
  /** Sway vertices by the geometry's `wind` attribute (x: slow sway of trees and grass, y: flutter of cloth). */
  wind?: boolean;
  /** Apply the instance colour only where the geometry's `tint` attribute is 1 (team-coloured parts, leaves). */
  tint?: boolean;
  /** Ground: fine grain and soft blotches from the noise tile. */
  grain?: boolean;
  /** Water: moving ripples, and foam where the vertex alpha says the shore is near. */
  water?: boolean;
  /** Light every face as if it lay flat on the ground (thin two-sided ground detail). */
  upNormal?: boolean;
}

const VERT_PARS = /* glsl */ `#include <common>
varying vec2 vFow;
varying vec2 vWxz;
uniform vec2 fowInv;
#ifdef HM_WIND
attribute vec2 wind;
uniform float hmTime;
#endif
#ifdef HM_TINT
attribute float tint;
#endif`;

// The one place this patch depends on the exact text of a three.js shader chunk. If an upgrade of three changes
// the line, say so loudly: without the replacement the team colour would tint whole buildings and units.
const TINT_FROM = 'vColor.rgb *= instanceColor.rgb;';
if (!THREE.ShaderChunk.color_vertex.includes(TINT_FROM)) {
  console.error('Hearthmarch: three.js changed its color_vertex shader chunk; update COLOR_VERTEX in src/client/render/fow.ts.');
}

const COLOR_VERTEX = `#ifdef HM_TINT
${THREE.ShaderChunk.color_vertex.replace(TINT_FROM, 'vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, tint );')}
#else
#include <color_vertex>
#endif`;

const VERT_MAIN = /* glsl */ `#ifdef HM_WIND
  #ifdef USE_INSTANCING
    vec2 hmO = instanceMatrix[ 3 ].xz + transformed.xz;
  #else
    vec2 hmO = transformed.xz;
  #endif
  float hmP = dot( hmO, vec2( 0.31, 0.23 ) );
  transformed.x += wind.x * ( sin( hmTime * 1.3 + hmP ) * 0.65 + sin( hmTime * 2.9 + hmP * 2.3 ) * 0.25 ) * 0.1;
  transformed.z += wind.x * sin( hmTime * 1.1 + hmP * 1.7 ) * 0.05;
  transformed.z += wind.y * sin( hmTime * 6.5 - wind.y * 5.0 + hmP ) * 0.1;
#endif
#include <project_vertex>
vec4 fowP = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  fowP = instanceMatrix * fowP;
#endif
fowP = modelMatrix * fowP;
vWxz = fowP.xz;
vFow = fowP.xz * fowInv;`;

const FRAG_PARS = /* glsl */ `#include <common>
varying vec2 vFow;
varying vec2 vWxz;
uniform sampler2D fowTex;
#ifdef HM_FX
uniform vec2 fowInv;
uniform float hmTime;
#endif
#ifdef HM_GRAIN
uniform sampler2D hmGrain;
#endif`;

const FRAG_COLOR = /* glsl */ `#include <color_fragment>
#ifdef HM_GRAIN
  float hmG1 = texture2D( hmGrain, vWxz * 0.19 ).r;
  float hmG2 = texture2D( hmGrain, vWxz.yx * 0.047 + 0.37 ).g;
  diffuseColor.rgb *= ( 0.83 + hmG1 * 0.34 ) * ( 0.9 + hmG2 * 0.2 );
#endif
#ifdef HM_WATER
  float hmR = sin( vWxz.x * 4.3 + hmTime * 1.3 + sin( vWxz.y * 3.1 + hmTime * 0.5 ) * 1.5 )
    * sin( vWxz.y * 5.2 - hmTime * 1.0 + sin( vWxz.x * 2.7 ) * 1.2 );
  // Glints come and go in drifting patches, as gusts cross the water.
  float hmGu = 0.5 + 0.5 * sin( vWxz.x * 0.33 + hmTime * 0.21 ) * sin( vWxz.y * 0.29 - hmTime * 0.17 );
  diffuseColor.rgb += vec3( 0.04, 0.065, 0.075 ) * smoothstep( 0.5, 1.0, hmR ) * smoothstep( 0.25, 0.8, hmGu );
  diffuseColor.rgb *= 0.95 + 0.07 * sin( vWxz.x * 0.6 + vWxz.y * 0.45 + hmTime * 0.7 );
  // Foam: a soft line just inside the waterline that breathes in and out. The vertex alpha is the depth of the
  // water column, zero at the waterline. The foam must be gone by then: the water mesh carries on a little way up
  // the beach and ends on tile edges, which would show as a hard pale outline.
  float hmB = smoothstep( 0.0, 0.1, vColor.a ) * ( 1.0 - smoothstep( 0.1, 0.5, vColor.a ) );
  float hmF = hmB * ( 0.55 + 0.45 * sin( vColor.a * 14.0 + hmTime * 1.1 + vWxz.x * 0.9 + vWxz.y * 0.7 ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.9, 0.96, 1.0 ), hmF * 0.5 );
  diffuseColor.a = clamp( diffuseColor.a + hmF * 0.3, 0.0, 1.0 );
#endif`;

const FRAG_NORMAL = /* glsl */ `#include <normal_fragment_maps>
#ifdef HM_UPNORMAL
  normal = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
#endif`;

const FRAG_FOW = /* glsl */ `#include <opaque_fragment>
#ifdef HM_FX
  // Four taps half a tile apart round off the tile-shaped steps of the fog edge.
  vec2 fowO = fowInv * 0.55;
  float fowV = 0.25 * ( texture2D( fowTex, vFow + fowO ).r + texture2D( fowTex, vFow - fowO ).r
    + texture2D( fowTex, vFow + vec2( fowO.x, - fowO.y ) ).r + texture2D( fowTex, vFow + vec2( - fowO.x, fowO.y ) ).r );
  // Cloud shadows drifting slowly over the land.
  vec2 hmC = vWxz * 0.05 + hmTime * vec2( 0.021, 0.013 );
  float hmCl = sin( hmC.x * 2.3 + sin( hmC.y * 1.7 ) * 1.3 ) * sin( hmC.y * 2.1 + sin( hmC.x * 1.3 + 2.0 ) * 1.1 );
  gl_FragColor.rgb *= 1.0 - 0.14 * smoothstep( 0.1, 0.7, hmCl );
#else
  float fowV = texture2D( fowTex, vFow ).r;
#endif
float fowG = dot( gl_FragColor.rgb, vec3( 0.3, 0.59, 0.11 ) );
vec3 fowDim = mix( vec3( fowG ), gl_FragColor.rgb, 0.35 ) * vec3( 0.37, 0.42, 0.49 );
gl_FragColor.rgb = mix( fowDim, gl_FragColor.rgb, smoothstep( 0.46, 0.95, fowV ) ) * smoothstep( 0.03, 0.4, fowV );`;

// Distance haze (the scene's linear fog), faded out where the land has never been seen so the unknown stays dark.
const FRAG_HAZE = /* glsl */ `#ifdef USE_FOG
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, smoothstep( fogNear, fogFar, vFogDepth ) * smoothstep( 0.03, 0.4, fowV ) );
#endif`;

/** A small tiling noise tile: fine grain in red, soft blotches in green. */
function grainTexture(): THREE.DataTexture {
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const lattice = (cells: number, seed: number): Float32Array => {
    const g = new Float32Array(cells * cells);
    let s = seed;
    for (let i = 0; i < g.length; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      g[i] = ((s >>> 8) & 0xffff) / 65535;
    }
    return g;
  };
  const sample = (g: Float32Array, cells: number, u: number, v: number): number => {
    const x = u * cells;
    const y = v * cells;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const xa = x0 % cells;
    const xb = (x0 + 1) % cells;
    const ya = (y0 % cells) * cells;
    const yb = ((y0 + 1) % cells) * cells;
    return (g[ya + xa] * (1 - sx) + g[ya + xb] * sx) * (1 - sy) + (g[yb + xa] * (1 - sx) + g[yb + xb] * sx) * sy;
  };
  const l4 = lattice(4, 77);
  const l8 = lattice(8, 11);
  const l16 = lattice(16, 23);
  const l32 = lattice(32, 37);
  const l64 = lattice(64, 51);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N;
      const v = y / N;
      const fine = sample(l64, 64, u, v) * 0.4 + sample(l32, 32, u, v) * 0.35 + sample(l16, 16, u, v) * 0.25;
      const blot = sample(l4, 4, u, v) * 0.6 + sample(l8, 8, u, v) * 0.4;
      const i = (y * N + x) * 4;
      data[i] = Math.round(fine * 255);
      data[i + 1] = Math.round(blot * 255);
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export class FogOfWar {
  readonly w: number;
  readonly h: number;
  readonly tex: THREE.DataTexture;
  private data: Uint8Array;
  private cur: Float32Array;
  private grain: THREE.DataTexture;
  private mats: { mat: THREE.Material; opts: ShaderOpts }[] = [];
  private fx = 0;
  readonly uniforms: {
    fowTex: { value: THREE.Texture };
    fowInv: { value: THREE.Vector2 };
    hmTime: { value: number };
    hmGrain: { value: THREE.Texture };
  };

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
    this.grain = grainTexture();
    this.uniforms = {
      fowTex: { value: this.tex },
      fowInv: { value: new THREE.Vector2(1 / w, 1 / h) },
      hmTime: { value: 0 },
      hmGrain: { value: this.grain },
    };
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

  /** Seconds on the clock that drives everything that moves in the shaders. */
  setTime(t: number): void {
    this.uniforms.hmTime.value = t;
  }

  /** Effects level from the quality profile: 0 compiles every moving effect out, anything higher compiles them in. */
  setFx(level: number): void {
    this.fx = level;
    for (const m of this.mats) this.define(m.mat, m.opts);
  }

  /** Rebuild the shaders of every patched material (shadow support is compiled in). */
  refresh(): void {
    for (const m of this.mats) m.mat.needsUpdate = true;
  }

  private define(mat: THREE.Material, opts: ShaderOpts): void {
    const d: Record<string, number> = {};
    if (opts.tint) d.HM_TINT = 1;
    if (opts.upNormal) d.HM_UPNORMAL = 1;
    if (this.fx > 0) {
      d.HM_FX = 1;
      if (opts.wind) d.HM_WIND = 1;
      if (opts.grain) d.HM_GRAIN = 1;
      if (opts.water) d.HM_WATER = 1;
    }
    mat.defines = d;
    mat.needsUpdate = true;
  }

  /**
   * Patch a material so it is darkened by the fog texture (and takes part in the shared effects).
   * Call once per material. A geometry drawn with `wind` or `tint` must carry that attribute.
   */
  apply<T extends THREE.Material>(mat: T, opts: ShaderOpts = {}): T {
    const uniforms = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.fowTex = uniforms.fowTex;
      shader.uniforms.fowInv = uniforms.fowInv;
      shader.uniforms.hmTime = uniforms.hmTime;
      shader.uniforms.hmGrain = uniforms.hmGrain;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', VERT_PARS)
        .replace('#include <color_vertex>', COLOR_VERTEX)
        .replace('#include <project_vertex>', VERT_MAIN);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', FRAG_PARS)
        .replace('#include <color_fragment>', FRAG_COLOR)
        .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
        .replace('#include <opaque_fragment>', FRAG_FOW)
        .replace('#include <fog_fragment>', FRAG_HAZE);
    };
    mat.customProgramCacheKey = () => 'hm-world';
    this.mats.push({ mat, opts });
    this.define(mat, opts);
    return mat;
  }

  dispose(): void {
    this.tex.dispose();
    this.grain.dispose();
    this.mats.length = 0;
  }
}
