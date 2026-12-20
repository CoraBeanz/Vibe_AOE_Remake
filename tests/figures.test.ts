// The units' figures: the skeleton arithmetic (src/client/render/rig.ts), and what every figure owes the
// renderer (src/client/render/figure.ts). Nothing here needs a browser: figures are plain data until drawn.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { boneMatrix, clipOf, posedParts } from '../src/client/render/figure';
import { makeFigures } from '../src/client/render/figures';
import { triangleCount } from '../src/client/render/geo';
import { RIG_NORMAL, rigVertex } from '../src/client/render/fow';
import { getModels, useFigure } from '../src/client/render/models';
import {
  aim, bake, face, frameOf, moveTo, placeOf, Pose, reach, Rig, RIG_FPS, track, turnOf, V3,
} from '../src/client/render/rig';
import { UNITS } from '../src/sim';

const figures = makeFigures();
const REQUIRED = ['idle', 'walk', 'attack', 'die'];

const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Where a bind-pose point on a bone is at a frame of a figure's table. */
function at(fig: (typeof figures)[string], frame: number, bone: number, p: V3): [number, number, number] {
  const d = fig.baked.data;
  const o = (frame * fig.baked.bones + bone) * 12;
  return [
    d[o] * p[0] + d[o + 1] * p[1] + d[o + 2] * p[2] + d[o + 3],
    d[o + 4] * p[0] + d[o + 5] * p[1] + d[o + 6] * p[2] + d[o + 7],
    d[o + 8] * p[0] + d[o + 9] * p[1] + d[o + 10] * p[2] + d[o + 11],
  ];
}

describe('figures: every unit has one', () => {
  it('there is a figure for every unit and no other', () => {
    expect(Object.keys(figures).sort()).toEqual(Object.keys(UNITS).sort());
  });

  it('every figure has the clips the renderer asks for', () => {
    for (const key in figures) {
      const fig = figures[key];
      for (const name of REQUIRED) expect(fig.baked.clips[name], `${key}.${name}`).toBeDefined();
      expect(fig.baked.clips.idle.loop, `${key}.idle`).toBe(true);
      expect(fig.baked.clips.walk.loop, `${key}.walk`).toBe(true);
      expect(fig.baked.clips.attack.loop, `${key}.attack`).toBe(false);
      expect(fig.baked.clips.die.loop, `${key}.die`).toBe(false);
      expect(fig.stride, `${key}.stride`).toBeGreaterThan(0);
      expect(fig.height, `${key}.height`).toBeGreaterThan(0.5);
      // Whatever it is asked for, there is something to show.
      for (const purpose of ['carry', 'chop', 'mine', 'farm', 'forage', 'build']) expect(clipOf(fig, purpose)).toBeDefined();
    }
  });

  it('the blow of an attack lands where the unit windup can reach it', () => {
    for (const key in figures) {
      const a = figures[key].baked.clips.attack;
      expect(a.strike, key).toBeGreaterThan(0.1);
      expect(a.strike, key).toBeLessThan(0.7);
    }
  });

  it('the villager has its work clips and a place for its load', () => {
    const v = figures.villager;
    for (const name of ['carry', 'chop', 'mine', 'farm', 'forage', 'build']) expect(v.baked.clips[name], name).toBeDefined();
    expect(v.carry).not.toBeNull();
  });

  it('a clip with a tool in hand finds it among the tools the figure brings', () => {
    for (const key in figures) {
      const fig = figures[key];
      for (const name in fig.baked.clips) {
        const tool = fig.baked.clips[name].tool;
        if (tool !== '') expect(fig.tools[tool], `${key}.${name} wants ${tool}`).toBeDefined();
      }
      for (const name in fig.tools) {
        const t = fig.tools[name];
        expect(t.bone, `${key}.${name}`).toBeGreaterThanOrEqual(0);
        expect(t.bone, `${key}.${name}`).toBeLessThan(fig.rig.count);
        // A rigid thing, drawn with the material of the world's other props.
        for (const a of ['position', 'normal', 'color', 'tint', 'wind']) expect(t.geo.getAttribute(a), `${key}.${name}.${a}`).toBeDefined();
        expect(t.geo.getAttribute('hmSkin'), `${key}.${name}`).toBeUndefined();
        expect(triangleCount(t.geo), `${key}.${name}`).toBeLessThanOrEqual(48);
      }
    }
    const v = figures.villager;
    expect(Object.keys(v.tools).sort()).toEqual(['axe', 'hammer', 'hoe', 'pick']);
    const tools = Object.fromEntries(Object.entries(v.baked.clips).map(([name, c]) => [name, c.tool]));
    expect(tools).toEqual({
      idle: '', walk: '', carry: '', die: '', forage: '', attack: 'axe', chop: 'axe', mine: 'pick', farm: 'hoe', build: 'hammer',
    });
    // The tool stays in the fist that holds it: its bone is never further from the forearm's end than at rest.
    for (const [clip, bone, hand] of [['chop', 'axe', 'foreL'], ['mine', 'pick', 'foreL'], ['farm', 'hoe', 'foreL'], ['build', 'hammer', 'foreR']]) {
      const c = v.baked.clips[clip];
      const o = v.rig.bone(bone) * 3;
      const grip: V3 = [v.rig.pivot[o], v.rig.pivot[o + 1], v.rig.pivot[o + 2]];
      for (let i = 0; i < c.count; i++) {
        const a = at(v, c.start + i, v.rig.bone(bone), grip);
        const b = at(v, c.start + i, v.rig.bone(hand), grip);
        expect(dist(a, b), `${clip} frame ${i}`).toBeLessThan(1e-6);
      }
    }
  });

  it('what rides on a bone is eased from frame to frame as the shader eases the figure', () => {
    const v = figures.villager;
    const bone = v.rig.bone('axe');
    const a = v.baked.clips.chop.start + 3;
    const b = v.baked.clips.walk.start + 5;
    const ma = boneMatrix(v.baked, a, bone, new THREE.Matrix4()).elements.slice();
    const mb = boneMatrix(v.baked, b, bone, new THREE.Matrix4()).elements.slice();
    expect(boneMatrix(v.baked, a, bone, new THREE.Matrix4(), b, 0).elements).toEqual(ma);
    const all = boneMatrix(v.baked, a, bone, new THREE.Matrix4(), b, 1).elements;
    const half = boneMatrix(v.baked, a, bone, new THREE.Matrix4(), b, 0.5).elements;
    for (let i = 0; i < 16; i++) {
      expect(all[i]).toBeCloseTo(mb[i], 6);
      expect(half[i]).toBeCloseTo((ma[i] + mb[i]) / 2, 6);
    }
  });

  it('meshes hang on bones the skeleton has, and stay light', () => {
    for (const key in figures) {
      const fig = figures[key];
      for (const [which, geo] of [['geo', fig.geo], ['lite', fig.lite]] as const) {
        const n = geo.getAttribute('position').count;
        for (const name of ['normal', 'color', 'tint', 'wind', 'hmSkin']) {
          expect(geo.getAttribute(name), `${key}.${which}.${name}`).toBeDefined();
          expect(geo.getAttribute(name).count, `${key}.${which}.${name}`).toBe(n);
        }
        // The mark that sorted its parts into the two meshes is the builder's own business.
        expect(geo.getAttribute('hmFine'), `${key}.${which}`).toBeUndefined();
        const skin = geo.getAttribute('hmSkin');
        for (let i = 0; i < n; i++) {
          expect(skin.getX(i)).toBeLessThan(fig.rig.count);
          expect(skin.getX(i)).toBeGreaterThanOrEqual(0);
          expect(skin.getZ(i)).toBe(1);
        }
        // Faces share their corners: fewer points than triangles, where separate triangles have three each.
        expect(geo.index, `${key}.${which}`).not.toBeNull();
        for (let i = 0; i < geo.index!.count; i++) expect(geo.index!.getX(i)).toBeLessThan(n);
        expect(n, `${key}.${which} points`).toBeLessThan(triangleCount(geo));
      }
      // Shared corners cannot hold the slope of each face, so such a mesh must say it is lit by face.
      expect(fig.flat, key).toBe(true);
      // Hundreds of these are on screen at once on an ordinary laptop.
      expect(triangleCount(fig.geo), `${key} triangles`).toBeLessThanOrEqual(800);
      expect(triangleCount(fig.lite), `${key} triangles, lighter mesh`).toBeLessThanOrEqual(600);
      expect(triangleCount(fig.lite), `${key} lighter mesh`).toBeLessThan(triangleCount(fig.geo));
      expect(fig.rig.count, `${key} bones`).toBeLessThanOrEqual(40);
      expect(fig.baked.bones).toBe(fig.rig.count);
      expect(fig.baked.data.length).toBe(fig.baked.frames * fig.baked.bones * 12);
    }
  });

  it('the lighter mesh is the same figure without its fine parts', () => {
    for (const key in figures) {
      const fig = figures[key];
      // Every corner of the lighter mesh is a corner of the full one, hung on the same bone.
      const full = new Set<string>();
      const sig = (g: THREE.BufferGeometry, i: number) => {
        const p = g.getAttribute('position');
        const k = g.getAttribute('hmSkin');
        return `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)},${k.getX(i)}`;
      };
      for (let i = 0; i < fig.geo.getAttribute('position').count; i++) full.add(sig(fig.geo, i));
      for (let i = 0; i < fig.lite.getAttribute('position').count; i++) expect(full.has(sig(fig.lite, i)), `${key} point ${i}`).toBe(true);
    }
  });

  it('a loop runs into its own start without a jump', () => {
    for (const key in figures) {
      const fig = figures[key];
      // An engine's wheels turn a quarter turn a pass: the same to the eye, not to the numbers.
      if (fig.kind === 'engine') continue;
      const per = fig.baked.bones * 12;
      const d = fig.baked.data;
      const gap = (a: number, b: number) => {
        let m = 0;
        for (let i = 0; i < per; i++) m = Math.max(m, Math.abs(d[a * per + i] - d[b * per + i]));
        return m;
      };
      for (const name in fig.baked.clips) {
        const c = fig.baked.clips[name];
        if (!c.loop) continue;
        let step = 0;
        for (let i = 0; i + 1 < c.count; i++) step = Math.max(step, gap(c.start + i, c.start + i + 1));
        expect(gap(c.start + c.count - 1, c.start), `${key}.${name}`).toBeLessThanOrEqual(step * 2.5 + 1e-4);
      }
    }
  });

  it('a planted foot stays on the ground and goes back at the speed of the ground', () => {
    for (const key of ['villager', 'militia', 'spearman', 'archer', 'skirmisher']) {
      const fig = figures[key];
      const walk = fig.baked.clips.walk;
      const shin = fig.rig.bone('shinL');
      const sole: V3 = [fig.rig.pivot[shin * 3], 0, fig.rig.pivot[shin * 3 + 2]];
      // The left foot is down for the first half of a pass.
      const half = Math.floor(walk.count / 2);
      const first = at(fig, walk.start, shin, sole);
      const last = at(fig, walk.start + half - 1, shin, sole);
      for (let i = 0; i < half; i++) expect(Math.abs(at(fig, walk.start + i, shin, sole)[1]), `${key} frame ${i}`).toBeLessThan(0.015);
      const perFrame = (first[2] - last[2]) / (half - 1);
      expect(perFrame * walk.count, key).toBeCloseTo(fig.stride, 1);
    }
  });

  it('someone who has died lies on the ground', () => {
    for (const key of ['villager', 'militia', 'spearman', 'archer', 'skirmisher']) {
      const fig = figures[key];
      const die = fig.baked.clips.die;
      const head = fig.rig.bone('head');
      const top: V3 = [0, 0.75, 0];
      expect(at(fig, die.start, head, top)[1], key).toBeGreaterThan(0.6);
      expect(at(fig, die.start + die.count - 1, head, top)[1], key).toBeLessThan(0.25);
    }
  });

  it('the great beast lies down to sleep, gets up, keeps its feet on the ground and falls on its belly', () => {
    const fig = figures.cairnback;
    expect(fig.kind).toBe('beast');
    const c = fig.baked.clips;
    expect(c.sleep.loop).toBe(true);
    expect(c.rise.loop).toBe(false);
    const body = fig.rig.bone('body');
    const eyes = fig.rig.bone('eyes');
    const back: V3 = [0, 1.4, 0];
    const eye: V3 = [0.256, 0.78, 0.8];
    const eyeMid: V3 = [0, 0.78, 0.8];
    // Standing, its back is well over a rider's head; asleep it is a mound, with its eyes shut (folded into a point).
    const up = at(fig, c.idle.start, body, back)[1];
    expect(up).toBeGreaterThan(1.3);
    for (let i = 0; i < c.sleep.count; i++) {
      expect(at(fig, c.sleep.start + i, body, back)[1], `sleep frame ${i}`).toBeLessThan(up - 0.3);
      expect(dist(at(fig, c.sleep.start + i, eyes, eye), at(fig, c.sleep.start + i, eyes, eyeMid)), `sleep frame ${i}`).toBeLessThan(1e-6);
    }
    expect(dist(at(fig, c.idle.start, eyes, eye), at(fig, c.idle.start, eyes, eyeMid))).toBeGreaterThan(0.2);
    // Getting up starts where it lay and ends where it stands.
    expect(at(fig, c.rise.start, body, back)[1]).toBeCloseTo(at(fig, c.sleep.start, body, back)[1], 1);
    expect(at(fig, c.rise.start + c.rise.count - 1, body, back)[1]).toBeCloseTo(up, 1);
    // Dead, it is down for good, eyes shut.
    const last = c.die.start + c.die.count - 1;
    expect(at(fig, last, body, back)[1]).toBeLessThan(up - 0.3);
    expect(dist(at(fig, last, eyes, eye), at(fig, last, eyes, eyeMid))).toBeLessThan(1e-6);
    // No sole ever goes under the ground or far off it, whatever the body does, in any clip but its charge.
    const legs: [string, V3][] = ['hlo', 'hro', 'flo', 'fro'].map((name) => {
      const b = fig.rig.bone(name);
      return [name, [fig.rig.pivot[b * 3], 0, fig.rig.pivot[b * 3 + 2]]];
    });
    for (const name of ['idle', 'sleep', 'rise', 'die']) {
      for (let i = 0; i < c[name].count; i++) {
        for (const [leg, sole] of legs) {
          const y = at(fig, c[name].start + i, fig.rig.bone(leg), sole)[1];
          expect(y, `${name} frame ${i} ${leg}`).toBeGreaterThan(-0.02);
          expect(y, `${name} frame ${i} ${leg}`).toBeLessThan(0.09);
        }
      }
    }
    // The hind feet stay where they are when it rears to strike; the fore feet leave the ground and are back
    // on it when the blow lands.
    const strike = c.attack.start + Math.round(c.attack.strike * (c.attack.count - 1));
    let highest = 0;
    for (let i = 0; i < c.attack.count; i++) {
      for (const [leg, sole] of legs.slice(0, 2)) expect(Math.abs(at(fig, c.attack.start + i, fig.rig.bone(leg), sole)[1]), `attack frame ${i} ${leg}`).toBeLessThan(0.02);
      highest = Math.max(highest, at(fig, c.attack.start + i, fig.rig.bone('flo'), legs[2][1])[1]);
    }
    expect(highest).toBeGreaterThan(0.4);
    for (const [leg, sole] of legs.slice(2)) expect(Math.abs(at(fig, strike, fig.rig.bone(leg), sole)[1]), leg).toBeLessThan(0.03);
    // In its charge a foot on the ground goes back at the speed of the ground: the left hind foot is down for
    // the first two fifths of a bound.
    const [, sole] = legs[0];
    const hl = fig.rig.bone('hlo');
    const down = Math.floor(c.walk.count * 0.4) - 1;
    for (let i = 0; i <= down; i++) expect(Math.abs(at(fig, c.walk.start + i, hl, sole)[1]), `walk frame ${i}`).toBeLessThan(0.02);
    const perFrame = (at(fig, c.walk.start, hl, sole)[2] - at(fig, c.walk.start + down, hl, sole)[2]) / down;
    expect(perFrame * c.walk.count).toBeCloseTo(fig.stride, 1);
  });

  it('a hero is a soldier half as tall again, in its owner\'s colour, who walks without sliding and lies down when it falls', () => {
    const heroes = Object.keys(UNITS).filter((k) => UNITS[k].hero);
    expect(heroes.length).toBe(4);
    const man = figures.militia;
    const head = man.rig.bone('head');
    for (const key of heroes) {
      const fig = figures[key];
      // The same skeleton as a soldier's, grown: every pivot is that much further out, and the figure that much taller.
      // About half as tall again, so that a hero stands out of a press of soldiers (it was a fifth taller once, and
      // was lost in one), and no more, so that it is still a person beside them.
      const k = fig.rig.pivot[fig.rig.bone('head') * 3 + 1] / man.rig.pivot[head * 3 + 1];
      expect(k, key).toBeGreaterThan(1.4);
      expect(k, key).toBeLessThan(1.7);
      expect(fig.height, key).toBeGreaterThan(man.height * 1.4);
      // Its cloak and its crest are its owner's: there is a part of it that takes the team colour.
      const parts = posedParts(fig, frameOf(clipOf(fig, 'idle'), 0));
      expect(parts.some((p) => p.tint && p.geo.getAttribute('position').count > 0), key).toBe(true);
      // The planted foot keeps the ground and goes back at the speed of the ground, at the hero's own stride.
      const walk = fig.baked.clips.walk;
      const shin = fig.rig.bone('shinL');
      const sole: V3 = [fig.rig.pivot[shin * 3], 0, fig.rig.pivot[shin * 3 + 2]];
      const half = Math.floor(walk.count / 2);
      for (let i = 0; i < half; i++) expect(Math.abs(at(fig, walk.start + i, shin, sole)[1]), `${key} frame ${i}`).toBeLessThan(0.02);
      const perFrame = (at(fig, walk.start, shin, sole)[2] - at(fig, walk.start + half - 1, shin, sole)[2]) / (half - 1);
      expect(perFrame * walk.count, key).toBeCloseTo(fig.stride, 1);
      // Fallen, it lies on the ground.
      const die = fig.baked.clips.die;
      const top: V3 = [0, 0.75 * k, 0];
      expect(at(fig, die.start, fig.rig.bone('head'), top)[1], key).toBeGreaterThan(0.6 * k);
      expect(at(fig, die.start + die.count - 1, fig.rig.bone('head'), top)[1], key).toBeLessThan(0.25 * k);
    }
  });

  it('posed parts hold the whole mesh, split by what takes the team colour', () => {
    const fig = figures.militia;
    const parts = posedParts(fig, frameOf(clipOf(fig, 'idle'), 0));
    expect(parts.map((p) => p.tint)).toEqual([false, true]);
    const total = parts.reduce((s, p) => s + p.geo.getAttribute('position').count, 0);
    expect(total).toBe(triangleCount(fig.geo) * 3);
    for (const p of parts) {
      const pos = p.geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    }
  });

  it('a figure can be swapped for another: the seam loaded models come in by', () => {
    const models = getModels();
    const before = models.units.militia;
    useFigure('militia', figures.archer);
    expect(getModels().units.militia).toBe(figures.archer);
    useFigure('militia', before);
    expect(getModels().units.militia).toBe(before);
  });
});

describe('figures: the skeleton arithmetic', () => {
  const rig = new Rig([
    ['root', null, 0, 1, 0],
    ['upper', 'root', 0.2, 1, 0],
    ['lower', 'upper', 0.2, 0.5, 0],
    ['item', 'lower', 0.2, 0, 0],
  ]);

  it('the bind pose is no change at all', () => {
    const b = bake(rig, { still: { secs: 0.1, loop: false, pose: () => undefined } });
    for (let f = 0; f < b.frames; f++) {
      for (let bone = 0; bone < b.bones; bone++) {
        const o = (f * b.bones + bone) * 12;
        const m = Array.from(b.data.subarray(o, o + 12));
        const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
        for (let i = 0; i < 12; i++) expect(m[i]).toBeCloseTo(identity[i], 6);
      }
    }
  });

  it('a loop is baked without its last moment, a one-shot with it', () => {
    const b = bake(rig, {
      loop: { secs: 1, loop: true, pose: () => undefined },
      once: { secs: 1, loop: false, strike: 0.25, pose: () => undefined },
    });
    expect(b.clips.loop.count).toBe(RIG_FPS);
    expect(b.clips.once.count).toBe(RIG_FPS + 1);
    expect(b.clips.once.start).toBe(RIG_FPS);
    expect(b.clips.once.strike).toBe(0.25);
    expect(frameOf(b.clips.loop, 0)).toBe(0);
    expect(frameOf(b.clips.loop, 1)).toBe(0);
    expect(frameOf(b.clips.loop, 2.5)).toBe(RIG_FPS / 2);
    expect(frameOf(b.clips.loop, -0.25)).toBe(Math.floor(RIG_FPS * 0.75));
    expect(frameOf(b.clips.once, -1)).toBe(RIG_FPS);
    expect(frameOf(b.clips.once, 0.5)).toBe(RIG_FPS + RIG_FPS / 2);
    expect(frameOf(b.clips.once, 7)).toBe(RIG_FPS * 2);
  });

  it('a clip that produces a pose that is not a number is refused', () => {
    expect(() => bake(rig, { bad: { secs: 0.1, loop: false, pose: (_t, p) => void p.turn('upper', NaN) } })).toThrow();
  });

  it('reach puts the end of a limb on its target, whatever the body is doing', () => {
    const end: V3 = [0.2, 0, 0];
    const cases: { target: V3; turn: [number, number, number]; shift: V3 }[] = [
      { target: [0.3, 0.4, 0.5], turn: [0, 0, 0], shift: [0, 0, 0] },
      { target: [0.1, 0.9, 0.6], turn: [0.3, -0.8, 0.2], shift: [0.1, -0.05, 0.2] },
      { target: [-0.2, 1.3, -0.3], turn: [-0.5, 1.9, -0.4], shift: [0, 0.1, 0] },
      { target: [0.25, 0.2, 0.05], turn: [0.9, 0.4, 1.1], shift: [-0.1, 0, 0.1] },
    ];
    for (const bend of [1, -1] as const) {
      for (const c of cases) {
        const p = new Pose(rig);
        p.turn('root', ...c.turn).shift('root', ...c.shift);
        reach(p, 'upper', 'lower', 0, c.target, [0.2, 0, bend], bend);
        expect(dist(placeOf(p, 'lower', end), c.target)).toBeLessThan(1e-4);
      }
    }
  });

  it('a limb bends the way it is told to', () => {
    const p = new Pose(rig);
    // A knee: the joint goes forward of the line from hip to foot.
    reach(p, 'upper', 'lower', 0, [0.2, 0.3, 0], [0, 0, 1], 1);
    expect(placeOf(p, 'lower', [0.2, 0.5, 0])[2]).toBeGreaterThan(0.1);
    // An elbow: the joint goes back.
    reach(p, 'upper', 'lower', 0, [0.2, 0.6, 0.3], [0, 0, -1], -1);
    expect(placeOf(p, 'lower', [0.2, 0.5, 0])[2]).toBeLessThan(0.1);
  });

  it('a target out of reach is reached for with a straight limb', () => {
    const p = new Pose(rig);
    reach(p, 'upper', 'lower', 0, [0.2, 1, 5], [0, 1, 0], -1);
    const tip = placeOf(p, 'lower', [0.2, 0, 0]);
    expect(tip[2]).toBeGreaterThan(0.99);
    expect(Math.abs(tip[0] - 0.2)).toBeLessThan(0.02);
    expect(Math.abs(tip[1] - 1)).toBeLessThan(0.03);
  });

  it('aim and face point a bone where they are told, whatever its parents are doing', () => {
    const p = new Pose(rig);
    p.turn('root', 0.4, 1.2, -0.3).turn('upper', -0.7, 0.2, 0.5).turn('lower', 0.9);
    aim(p, 'item', [1, 2, -0.5], [0, 1, 0]);
    const f = turnOf(p, 'item', [0, 0, 1]);
    const l = Math.hypot(1, 2, 0.5);
    expect(dist(f, [1 / l, 2 / l, -0.5 / l])).toBeLessThan(1e-5);
    aim(p, 'item', [1, 0.2, 0.3], [0.2, 1, 0.1], 'up');
    const u = turnOf(p, 'item', [0, 1, 0]);
    const lu = Math.hypot(0.2, 1, 0.1);
    expect(dist(u, [0.2 / lu, 1 / lu, 0.1 / lu])).toBeLessThan(1e-5);
    face(p, 'item', [0.3, 0.1, 1], [0, 1, 0]);
    const s = turnOf(p, 'item', [1, 0, 0]);
    const ls = Math.hypot(0.3, 0.1, 1);
    expect(dist(s, [0.3 / ls, 0.1 / ls, 1 / ls])).toBeLessThan(1e-5);
    expect(turnOf(p, 'item', [0, 1, 0])[1]).toBeGreaterThan(0.9);
  });

  it('moveTo brings a bone to a place, whatever its parents are doing', () => {
    const p = new Pose(rig);
    p.turn('root', 0.4, 1.2, -0.3).shift('root', 0.3, -0.2, 0.1).turn('upper', -0.7, 0.2, 0.5).turn('lower', 0.9);
    moveTo(p, 'item', [0.5, 0.25, -0.75]);
    expect(dist(placeOf(p, 'item', [0.2, 0, 0]), [0.5, 0.25, -0.75])).toBeLessThan(1e-5);
    moveTo(p, 'root', [1, 2, 3]);
    expect(dist(placeOf(p, 'root', [0, 1, 0]), [1, 2, 3])).toBeLessThan(1e-6);
  });

  it('track passes through its keys and holds outside them', () => {
    const keys: [number, V3][] = [[0.2, [0, 0, 0]], [0.5, [1, 2, 3]], [0.8, [1, 0, 0]]];
    expect(track(0, keys)).toEqual([0, 0, 0]);
    expect(track(0.5, keys)).toEqual([1, 2, 3]);
    expect(dist(track(0.35, keys), [0.5, 1, 1.5])).toBeLessThan(1e-9);
    expect(track(1, keys)).toEqual([1, 0, 0]);
  });

  it('bones must come after their parents and have names of their own', () => {
    expect(() => new Rig([['a', 'b', 0, 0, 0], ['b', null, 0, 0, 0]])).toThrow();
    expect(() => new Rig([['a', null, 0, 0, 0], ['a', null, 0, 0, 0]])).toThrow();
    expect(() => rig.bone('nothing')).toThrow();
    // A clip written for one skeleton may pose another: a bone it lacks is passed over.
    expect(() => new Pose(rig).turn('nothing', 1).shift('nothing', 1, 1, 1).size('nothing', 0)).not.toThrow();
  });
});

describe('figures: the shader patch still fits three.js', () => {
  // The rig is spliced into three's own shaders at these two places. If an upgrade renames them the units would be
  // drawn in their bind pose without any error, so say so here.
  it('the lit material has the places the pose goes into', () => {
    const vs = THREE.ShaderLib.lambert.vertexShader;
    expect(vs).toContain('#include <beginnormal_vertex>');
    expect(vs).toContain('#include <begin_vertex>');
    expect(vs).toContain('#include <common>');
    expect(RIG_NORMAL).toContain('hmPose()');
    expect(rigVertex(false)).toContain('#include <begin_vertex>');
  });

  it('the shadow material has them too', () => {
    const vs = THREE.ShaderLib.depth.vertexShader;
    expect(vs).toContain('#include <begin_vertex>');
    expect(vs).toContain('#include <common>');
  });
});
