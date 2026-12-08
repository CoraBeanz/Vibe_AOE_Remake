// The built-in figures: every unit of the game, assembled in code.
//
// A figure is a skeleton (rig.ts), a mesh hung on it (geo.ts) and clips
// written as small functions that pose the skeleton at a moment in time.
// `makeFigures()` returns one for every key in UNITS; the renderer never
// looks inside (figure.ts says what it needs).
//
// Poses are written the way one would describe them: "the left foot is
// planted here, the sword hand comes down to there, the blade points that
// way". `reach()`, `aim()` and `face()` in rig.ts turn that into joint
// angles. To change how a unit looks or moves, edit it here and look at it
// in the figure lab: /?lab=figures (see CLAUDE.md).
//
// Models face +Z with +Y up, so the right hand is at -X. Sizes are in tiles
// before the renderer's UNIT_SCALE.

import type { Figure, FigureTool } from './figure';
import { C, GeoBuilder, liteGeometry, shade, TEAM } from './geo';
import { aim, bake, BoneDef, ClipDef, cross3, ease, face, key, mix3, moveTo, placeOf, Pose, reach, Rig, TAU, track, turnOf, V3 } from './rig';

const PI = Math.PI;
const HALF = Math.PI / 2;
const sin = Math.sin;
const cos = Math.cos;

/** A builder whose parts go onto named bones. */
class Mesh {
  readonly g = new GeoBuilder();

  constructor(readonly rig: Rig) {
    this.g.bone(0);
  }

  /** The parts added next hang on this bone and keep their own colour. */
  on(bone: string): GeoBuilder {
    return this.g.bone(this.rig.bone(bone)).tinted(0).fine(false);
  }

  /** The parts added next hang on this bone and take the owner's colour (paint them TEAM, or a shade of it). */
  team(bone: string): GeoBuilder {
    return this.g.bone(this.rig.bone(bone)).tinted(1).fine(false);
  }

  /** As `on`, for fine detail: hands, straps, ropes, hub caps. The figure's lighter mesh goes without it. */
  fine(bone: string): GeoBuilder {
    return this.g.bone(this.rig.bone(bone)).tinted(0).fine(true);
  }

  /** As `team`, for fine detail. */
  fineTeam(bone: string): GeoBuilder {
    return this.g.bone(this.rig.bone(bone)).tinted(1).fine(true);
  }

  /** The two meshes of a finished figure: all of it, and the lighter one. */
  done(): { geo: ReturnType<GeoBuilder['build']>; lite: ReturnType<GeoBuilder['build']> } {
    return liteGeometry(this.g.build());
  }
}

// ---------------------------------------------------------------- people

type Side = 'R' | 'L';
const SIDES: Side[] = ['L', 'R'];
const sign = (side: Side) => (side === 'R' ? -1 : 1);

/** Shoulders, elbows and fists are this far either side of the middle; the arm hangs straight down from the shoulder. */
const SX = 0.185;
const SHOULDER_Y = 0.54;
const ELBOW_Y = 0.405;
/** Height of the middle of a fist with the arm hanging: what a hand holds is built around this point. */
const GRIP_Y = 0.26;
/** Hips, knees and soles are this far either side of the middle. */
const HX = 0.068;
const HIP_Y = 0.305;
const KNEE_Y = 0.165;

/**
 * The skeleton of a person and the helpers that pose it. `dy` and `dz` lift and shift the whole person (a rider
 * sits on a horse); without `legs` there are none to walk on (they are part of the saddle).
 */
class Man {
  constructor(readonly dy = 0, readonly dz = 0, readonly legs = true) {}

  /** The middle of the right or left fist in the bind pose. */
  grip(side: Side): [number, number, number] {
    return [sign(side) * SX, GRIP_Y + this.dy, this.dz];
  }

  bones(root: string | null): BoneDef[] {
    const { dy, dz } = this;
    const out: BoneDef[] = [
      ['hips', root, 0, 0.31 + dy, dz],
      ['chest', 'hips', 0, 0.35 + dy, dz],
      ['head', 'chest', 0, 0.585 + dy, dz],
      ['armR', 'chest', -SX, SHOULDER_Y + dy, dz],
      ['foreR', 'armR', -SX, ELBOW_Y + dy, dz],
      ['main', 'foreR', -SX, GRIP_Y + dy, dz],
      ['armL', 'chest', SX, SHOULDER_Y + dy, dz],
      ['foreL', 'armL', SX, ELBOW_Y + dy, dz],
      ['off', 'foreL', SX, GRIP_Y + dy, dz],
      ['back', 'chest', 0, 0.5 + dy, -0.09 + dz],
    ];
    if (this.legs) {
      out.push(
        ['legR', 'hips', -HX, HIP_Y + dy, dz],
        ['shinR', 'legR', -HX, KNEE_Y + dy, dz],
        ['legL', 'hips', HX, HIP_Y + dy, dz],
        ['shinL', 'legL', HX, KNEE_Y + dy, dz],
      );
    }
    return out;
  }

  /** Where a point of the chest of the figure standing in its bind pose is under the pose so far (model space). */
  chest(p: Pose, at: V3): [number, number, number] {
    return placeOf(p, 'chest', [at[0], at[1] + this.dy, at[2] + this.dz]);
  }

  /** A fist to a place in model space. The elbow points down, out and back unless `pole` (model space) says otherwise. */
  hand(p: Pose, side: Side, to: V3, pole?: V3): void {
    reach(p, 'arm' + side, 'fore' + side, GRIP_Y + this.dy, to, pole ?? turnOf(p, 'chest', [sign(side) * 0.75, -0.6, -0.35]), -1);
  }

  /**
   * A fist to a place given from the chest: a point of the figure standing in its bind pose, carried along by
   * whatever the hips and the chest are doing. Most of what arms do is written this way.
   */
  handAt(p: Pose, side: Side, at: V3, pole?: V3): void {
    this.hand(p, side, this.chest(p, at), pole ? turnOf(p, 'chest', pole) : undefined);
  }

  /** A sole to a place in model space (y 0 is the ground). The knee points forward and a little out. */
  foot(p: Pose, side: Side, to: V3): void {
    reach(p, 'leg' + side, 'shin' + side, this.dy, to, turnOf(p, 'hips', [sign(side) * 0.15, 0, 1]), 1);
  }

  /**
   * Stand with the feet apart: the left one `lead` ahead of the middle and the right one as far behind, the hips
   * `dip` lower and `fwd` further forward. Turn the hips first if they are to be turned.
   */
  plant(p: Pose, lead: number, dip: number, fwd = 0, wide = 0.075): void {
    p.shift('hips', 0, -dip, fwd);
    this.foot(p, 'L', [wide, 0, lead]);
    this.foot(p, 'R', [-wide, 0, -lead]);
  }
}

const EYE = 0x2b2420;

interface Look {
  skin?: number;
  /** Hair colour, or null for a head that is covered. */
  hair?: number | null;
  /** A hat sits on the hair: only what shows at the back of the head is made. */
  hat?: boolean;
  /** Chest: the owner's colour unless given. */
  chest?: number;
  /** Upper arms: the owner's colour unless given. */
  sleeves?: number;
  /** Forearms: skin unless given (bracers, gloves). */
  fore?: number;
  legs?: number;
  boots?: number;
  belt?: number;
  /** A skirt of the tunic below the belt (false for someone in the saddle). */
  skirt?: boolean;
}

/** The body of a person in the bind pose: standing straight, arms at the sides. */
function body(m: Mesh, man: Man, look: Look): void {
  const skin = look.skin ?? C.skin;
  const legs = look.legs ?? 0x6b4a2f;
  const boots = look.boots ?? 0x3d2a1c;
  const dz = man.dz;
  const y = (v: number) => v + man.dy;
  if (man.legs) {
    for (const side of SIDES) {
      const s = sign(side);
      m.on('leg' + side).taper(0.08, 0.09, 0.094, 0.104, 0.155, s * HX, y(0.235), dz, legs);
      m.on('shin' + side).taper(0.07, 0.076, 0.08, 0.088, 0.12, s * HX, y(0.112), dz, legs);
      m.on('shin' + side).box(0.088, 0.064, 0.14, s * HX, y(0.032), dz + 0.02, boots);
    }
  }
  // Belt, and the skirt of the tunic over the tops of the legs.
  m.on('hips').box(0.232, 0.046, 0.156, 0, y(0.338), dz, look.belt ?? C.leather);
  if (look.skirt !== false) m.team('hips').taper(0.272, 0.19, 0.228, 0.152, 0.09, 0, y(0.272), dz, shade(TEAM, 0.84));
  // Chest, wider at the shoulders.
  if (look.chest === undefined) m.team('chest').taper(0.218, 0.146, 0.304, 0.178, 0.215, 0, y(0.4575), dz, TEAM);
  else m.on('chest').taper(0.218, 0.146, 0.304, 0.178, 0.215, 0, y(0.4575), dz, look.chest);
  m.fine('chest').box(0.088, 0.04, 0.088, 0, y(0.578), dz, skin);
  // Head: a block a little wider at the brow, eyes, hair.
  m.on('head').taper(0.15, 0.146, 0.18, 0.174, 0.17, 0, y(0.68), dz + 0.004, skin);
  // Eyes are flat: two triangles each, so even the lighter mesh keeps its face.
  m.on('head').plate(0.026, 0.03, -0.043, y(0.69), dz + 0.098, EYE);
  m.on('head').plate(0.026, 0.03, 0.043, y(0.69), dz + 0.098, EYE);
  if (look.hair !== null) {
    const hair = look.hair ?? 0x4a3524;
    if (!look.hat) m.on('head').taper(0.188, 0.182, 0.15, 0.146, 0.05, 0, y(0.788), dz, hair);
    m.fine('head').box(0.188, 0.115, 0.034, 0, y(0.716), dz - 0.082, hair);
  }
  // Arms.
  for (const side of SIDES) {
    const s = sign(side);
    const upper = ELBOW_Y + (SHOULDER_Y - ELBOW_Y) / 2;
    if (look.sleeves === undefined) m.team('arm' + side).taper(0.07, 0.076, 0.082, 0.088, 0.15, s * SX, y(upper - 0.004), dz, shade(TEAM, 0.92));
    else m.on('arm' + side).taper(0.07, 0.076, 0.082, 0.088, 0.15, s * SX, y(upper - 0.004), dz, look.sleeves);
    m.on('fore' + side).taper(0.058, 0.062, 0.07, 0.074, 0.125, s * SX, y(0.347), dz, look.fore ?? skin);
    m.fine('fore' + side).box(0.064, 0.064, 0.072, s * SX, y(GRIP_Y), dz + 0.004, skin);
  }
}

/** Breathing and a look around: laid over every pose of someone standing. */
function alive(p: Pose, t: number): void {
  const b = sin(t * TAU);
  p.shift('chest', 0, 0.004 * b, 0).turn('chest', 0.012 * b);
  p.turn('head', -0.012 * b, 0.32 * (ease(0.3, 0.42, t) - ease(0.62, 0.74, t)));
}

/** How a walk goes: the length of a step, how high a foot lifts, how the body rides. */
interface Gait {
  step: number;
  lift: number;
  /** How far the hips sit below standing height, and how much further they sink when both feet are down. */
  dip: number;
  bob: number;
  /** Forward lean of the chest. */
  lean: number;
  /** How far the hips turn with the leading leg (the chest turns against it). */
  sway: number;
}

const WALK: Gait = { step: 0.26, lift: 0.075, dip: 0.012, bob: 0.03, lean: 0.07, sway: 0.13 };

/**
 * The legs, hips and chest of a walk at the moment t: two steps a pass, the left foot planted ahead at t = 0.
 * A planted foot goes back at the speed of the ground, so nothing slides if the figure covers two steps a pass
 * (`Figure.stride`). Returns the arm swing: 1 with the right arm forward, -1 with the left.
 */
function stride(man: Man, p: Pose, t: number, g: Gait = WALK): number {
  const a = t * TAU;
  const c = cos(a);
  const s = sin(a);
  // Lowest with both feet down (t = 0 and 0.5), highest over the standing leg.
  p.shift('hips', 0, -(g.dip + g.bob * (0.5 + 0.5 * cos(2 * a))), 0);
  p.turn('hips', 0, -g.sway * c, 0.035 * s);
  for (const side of SIDES) {
    let ph = t + (side === 'R' ? 0.5 : 0);
    ph -= Math.floor(ph);
    let z: number;
    let y = 0;
    if (ph < 0.5) {
      z = g.step * (0.5 - ph * 2);
    } else {
      const k = (ph - 0.5) * 2;
      z = g.step * (ease(0, 1, k) - 0.5);
      y = g.lift * sin(k * PI);
    }
    man.foot(p, side, [sign(side) * HX, y, z]);
  }
  p.turn('chest', g.lean, 1.7 * g.sway * c, -0.03 * s);
  p.turn('head', -g.lean * 0.5, -0.7 * g.sway * c);
  return c;
}

/** Arms hanging free; `swing` is the walk's arm swing. */
function freeArms(p: Pose, swing: number): void {
  p.turn('armR', -0.55 * swing, 0, -0.08).turn('foreR', -0.25 - 0.2 * Math.max(0, swing));
  p.turn('armL', 0.55 * swing, 0, 0.08).turn('foreL', -0.25 - 0.2 * Math.max(0, -swing));
}

/** Someone falling on their back and lying still. Laid over whatever the arms were doing. */
function fallBack(p: Pose, t: number): void {
  const stagger = ease(0, 0.22, t);
  const fall = ease(0.16, 0.62, t);
  const lie = ease(0.6, 0.85, t);
  // Knees give way, the arms fly up, then the whole body tips back about the hips and comes down.
  p.turn('hips', -1.48 * fall - 0.1 * stagger * (1 - fall));
  p.shift('hips', 0, -0.215 * fall + 0.02 * sin(lie * PI) * (1 - lie), -0.06 * stagger);
  p.turn('chest', -0.25 * stagger * (1 - lie)).turn('head', -0.3 * stagger + 0.25 * lie);
  p.turn('legL', -0.45 * stagger * (1 - lie) - 0.06 * lie, 0, 0.1 * lie).turn('shinL', 0.8 * stagger * (1 - lie) + 0.1 * lie);
  p.turn('legR', -0.3 * stagger * (1 - lie) - 0.16 * lie, 0, -0.14 * lie).turn('shinR', 0.6 * stagger * (1 - lie) + 0.25 * lie);
  p.turn('armR', -1.3 * stagger * (1 - lie) - 0.2 * lie, 0, -0.5 * stagger - 0.55 * lie).turn('foreR', -0.5 * stagger);
  p.turn('armL', -1.1 * stagger * (1 - lie) - 0.1 * lie, 0, 0.6 * stagger + 0.5 * lie).turn('foreL', -0.4 * stagger);
}

const ARM_BONES = ['armR', 'foreR', 'main', 'armL', 'foreL', 'off'];

/** Let the arms go slack: scale what they were doing by k (1 keeps it, 0 lets them hang). */
function slacken(p: Pose, k: number, bones: string[] = ARM_BONES): void {
  for (const b of bones) {
    if (!p.rig.has(b)) continue;
    const i = p.rig.bone(b) * 3;
    p.rot[i] *= k;
    p.rot[i + 1] *= k;
    p.rot[i + 2] *= k;
  }
}

interface ManKit {
  /** Hips, feet and chest of standing ready. Default: upright, feet a little apart. */
  stance?: (p: Pose) => void;
  /** The arms and what they hold when nothing else is going on. `swing` is the walk's arm swing, 0 when standing. */
  rest: (p: Pose, swing: number) => void;
  /** The blow. Its `strike` says when it lands. */
  attack: ClipDef;
  gait?: Gait;
  /**
   * What the hands hold comes to lie on the ground as the body falls: called with k rising from 0 to 1.
   * Default: what the right fist holds turns to lie along the arm.
   */
  lay?: (p: Pose, k: number) => void;
  /** More clips (work), or replacements of the standard ones. */
  more?: Record<string, ClipDef>;
}

/** The clips of someone on foot. */
function manClips(man: Man, kit: ManKit): Record<string, ClipDef> {
  const stance = kit.stance ?? ((p: Pose) => man.plant(p, 0, 0.004));
  return {
    idle: {
      secs: 4.2,
      loop: true,
      pose: (t, p) => {
        p.shift('hips', 0.007 * sin(t * TAU), 0, 0);
        stance(p);
        alive(p, t);
        kit.rest(p, 0);
      },
    },
    walk: {
      secs: 0.52,
      loop: true,
      pose: (t, p) => {
        kit.rest(p, stride(man, p, t, kit.gait));
      },
    },
    attack: kit.attack,
    die: {
      secs: 0.95,
      loop: false,
      pose: (t, p) => {
        kit.rest(p, 0);
        // The arms let go of their stance as the body falls, and what the hands held ends up lying beside it.
        slacken(p, 1 - ease(0, 0.3, t));
        fallBack(p, t);
        if (kit.lay) kit.lay(p, ease(0.3, 0.8, t));
        else p.turn('main', HALF * ease(0.3, 0.8, t));
      },
    },
    ...(kit.more ?? {}),
  };
}

function footFigure(man: Man, rig: Rig, m: Mesh, clips: Record<string, ClipDef>, extra: Partial<Figure> = {}): Figure {
  return { ...m.done(), rig, baked: bake(rig, clips), two: false, flat: true, height: 1.0, kind: 'foot', stride: 2 * WALK.step, carry: null, tools: {}, ...extra };
}

// ---- The villager.


function villager(): Figure {
  const man = new Man();
  const gl = man.grip('L');
  const gr = man.grip('R');
  // The long tools are swung with both hands and ride in the left one, which holds the end of the handle; the
  // hammer is in the right.
  const rig = new Rig([
    ...man.bones(null),
    ['axe', 'foreL', ...gl],
    ['pick', 'foreL', ...gl],
    ['hoe', 'foreL', ...gl],
    ['hammer', 'foreR', ...gr],
  ]);
  const m = new Mesh(rig);
  body(m, man, { hair: 0x5a3e28, hat: true, legs: 0x7a5a3a, sleeves: C.skin });
  // Straw hat: a wide brim (two faces, no edge to speak of) and a low crown with a band in the owner's colour.
  m.on('head').disc(0.21, 0, 0.8, 0, C.thatch, 8);
  m.on('head').disc(0.21, 0, 0.786, 0, shade(C.thatch, 0.8), 8, true);
  m.on('head').cyl(0.085, 0.118, 0.07, 0, 0.834, 0, shade(C.thatch, 0.92), 6, 0, 0, true);
  m.on('head').disc(0.085, 0, 0.869, 0, shade(C.thatch, 0.92), 6);
  m.fineTeam('head').cyl(0.121, 0.121, 0.02, 0, 0.81, 0, TEAM, 6, 0, 0, true);
  // A pouch on the belt.
  m.fine('hips').box(0.07, 0.07, 0.05, 0.1, 0.305, 0.09, 0x5a3e28);
  // Tools: each a mesh of its own on a bone of its own, drawn only for the villagers whose clip has it in hand
  // (most of a town is villagers, and all of them carrying every tool cost more than the villagers themselves).
  // The handle runs forward from the fist; what bites (the axe's edge, the pick's point, the hoe's blade) is on
  // the underside.
  const tools: Record<string, FigureTool> = {};
  const tool = (name: string, g: V3, len: number, head: (b: GeoBuilder) => void) => {
    const b = new GeoBuilder();
    b.box(0.026, 0.026, len, g[0], g[1], g[2] + len / 2 - 0.05, C.wood);
    head(b);
    tools[name] = { geo: b.build(), bone: rig.bone(name) };
  };
  tool('axe', gl, 0.36, (b) => {
    b.box(0.028, 0.125, 0.085, gl[0], gl[1] - 0.04, gl[2] + 0.265, C.metalDark);
    b.box(0.016, 0.022, 0.105, gl[0], gl[1] - 0.112, gl[2] + 0.265, C.metal);
  });
  tool('pick', gl, 0.4, (b) => {
    b.taper(0.014, 0.014, 0.042, 0.042, 0.15, gl[0], gl[1] + 0.05, gl[2] + 0.325, C.metalDark, 0, PI);
    b.taper(0.012, 0.012, 0.042, 0.042, 0.19, gl[0], gl[1] - 0.105, gl[2] + 0.325, C.metalDark);
  });
  tool('hoe', gl, 0.46, (b) => b.box(0.105, 0.1, 0.02, gl[0], gl[1] - 0.05, gl[2] + 0.4, C.metalDark, 0, -0.3));
  tool('hammer', gr, 0.25, (b) => b.box(0.07, 0.115, 0.07, gr[0], gr[1], gr[2] + 0.2, C.metalDark));

  /**
   * Both hands on a long tool: the left fist, which holds the end of the handle, at `at` (from the chest), the
   * handle along `dir` (from the chest), the right fist `apart` up the handle. `axis` is what the swing turns about.
   */
  const wield = (p: Pose, tool: string, at: V3, dir: V3, axis: V3, apart: number) => {
    man.handAt(p, 'L', at, [0.5, -0.8, -0.1]);
    const d = turnOf(p, 'chest', dir);
    aim(p, tool, d, cross3(d, turnOf(p, 'chest', axis)));
    man.hand(p, 'R', placeOf(p, tool, [gl[0], gl[1], gl[2] + apart]), turnOf(p, 'chest', [-0.6, -0.75, -0.2]));
  };
  /** The swing of the axe at the moment t of a pass that starts and ends at the ready; the blow lands at 0.5. */
  const fell = (p: Pose, t: number) => {
    const w = key(t, 0, 0.2, 0.3, 1, 0.5, 0, 0.64, 0.06, 1, 0.2); // 1 wound up, 0 at the blow
    p.turn('hips', 0, -0.08 - 0.22 * w);
    man.plant(p, 0.075, 0.02 + 0.016 * (1 - w), 0.02 * (1 - w));
    p.turn('chest', 0.22 - 0.28 * w, 0.32 - 1.0 * w);
    p.turn('head', -0.1 + 0.1 * w, -0.5 * (0.32 - 1.0 * w));
    const at = track(t, [[0, [0.1, 0.37, 0.15]], [0.3, [-0.06, 0.55, 0.15]], [0.5, [0.03, 0.46, 0.2]], [0.64, [0.03, 0.46, 0.19]], [1, [0.1, 0.37, 0.15]]]);
    const dir = track(t, [[0, [-0.62, 0.7, 0.3]], [0.3, [-0.77, 0.62, -0.14]], [0.5, [0.1, 0, 1]], [0.64, [0.1, 0.03, 1]], [1, [-0.62, 0.7, 0.3]]]);
    wield(p, 'axe', at, dir, [0, 1, 0], key(t, 0, 0.2, 0.3, 0.17, 0.5, 0.085, 0.64, 0.085, 1, 0.2));
  };
  const work = (name: string, secs: number, strike: number, pose: (t: number, p: Pose) => void): ClipDef => ({ secs, loop: true, strike, tool: name, pose });
  const clips = manClips(man, {
    rest: freeArms,
    // A villager defends itself with the axe.
    attack: {
      secs: 0.8,
      loop: false,
      strike: 0.4,
      tool: 'axe',
      // The first and last tenth lift the axe from, and lower it to, the hands at the sides.
      pose: (t, p) => fell(p, t < 0.4 ? 0.1 + t : 0.5 + (t - 0.4) * (0.5 / 0.6)),
    },
    more: {
      // A load on the back, a hand on each strap.
      carry: {
        secs: 0.56,
        loop: true,
        pose: (t, p) => {
          const s = stride(man, p, t, { ...WALK, lean: 0.2, bob: 0.036 });
          man.handAt(p, 'R', [-0.135, 0.5, 0.115 + 0.01 * s]);
          man.handAt(p, 'L', [0.135, 0.5, 0.115 - 0.01 * s]);
        },
      },
      // Felling: the axe comes round from the right shoulder into the trunk.
      chop: work('axe', 1.0, 0.5, (t, p) => fell(p, t)),
      // Mining: the pick goes up over the head and comes down in front.
      mine: work('pick', 1.15, 0.52, (t, p) => {
        const w = key(t, 0, 0.2, 0.34, 1, 0.52, 0, 0.66, 0.08, 1, 0.2); // 1 raised, 0 at the blow
        man.plant(p, 0.03, 0.03 + 0.03 * (1 - w), 0.01, 0.09);
        p.turn('chest', 0.56 - 0.66 * w).turn('head', -0.3 + 0.3 * w);
        const at = track(t, [[0, [0.02, 0.45, 0.17]], [0.34, [0.03, 0.66, 0.1]], [0.52, [0.02, 0.42, 0.19]], [0.66, [0.02, 0.42, 0.18]], [1, [0.02, 0.45, 0.17]]]);
        const dir = track(t, [[0, [0, 0.25, 1]], [0.34, [0, 0.85, -0.5]], [0.52, [0, -0.5, 0.85]], [0.66, [0, -0.45, 0.88]], [1, [0, 0.25, 1]]]);
        wield(p, 'pick', at, dir, [1, 0, 0], 0.085 + 0.07 * w);
      }),
      // Hoeing and picking: bent over, the hoe reaches out and is drawn back through the soil.
      farm: work('hoe', 1.3, 0.55, (t, p) => {
        const out = key(t, 0, 0.3, 0.32, 1, 0.55, 0.75, 0.9, 0, 1, 0.3); // 1 reached out
        const lift = key(t, 0, 0.6, 0.32, 0.5, 0.5, 0, 0.9, 0, 1, 0.6); // the blade off the ground
        man.plant(p, 0.05, 0.035, -0.01, 0.08);
        p.turn('hips', 0.12).turn('chest', 0.42 + 0.16 * out).turn('head', -0.3);
        wield(p, 'hoe', [0.02, 0.44 + 0.03 * lift, 0.14 + 0.05 * out], [0, -0.3 + 0.22 * lift - 0.1 * out, 0.95], [1, 0, 0], 0.12);
      }),
      // Picking: bent to the bush, one hand after the other out to it and back to the pouch.
      forage: {
        secs: 1.2,
        loop: true,
        strike: 0.3,
        pose: (t, p) => {
          const a = key(t, 0, 0, 0.3, 1, 0.5, 0, 1, 0); // the right hand out
          const b = key(t, 0, 0, 0.5, 0, 0.8, 1, 1, 0); // the left hand out
          man.plant(p, 0.04, 0.03, 0, 0.08);
          p.turn('hips', 0.1).turn('chest', 0.42 + 0.06 * (a + b), 0.12 * (a - b)).turn('head', -0.2);
          man.handAt(p, 'R', [-0.11 + 0.03 * a, 0.42 - 0.03 * a, 0.14 + 0.11 * a]);
          man.handAt(p, 'L', [0.11 - 0.03 * b, 0.42 - 0.03 * b, 0.14 + 0.11 * b]);
        },
      },
      // Building: taps of the hammer at chest height, the other hand steadying the work.
      build: work('hammer', 0.62, 0.5, (t, p) => {
        const w = key(t, 0, 0.3, 0.3, 1, 0.5, 0, 0.62, 0.1, 1, 0.3); // 1 raised, 0 at the tap
        man.plant(p, 0.055, 0.012);
        p.turn('chest', 0.16 - 0.08 * w, 0.14 - 0.3 * w).turn('head', 0.05);
        man.handAt(p, 'R', [-0.13 - 0.04 * w, 0.47 + 0.13 * w, 0.2 - 0.1 * w]);
        const d = turnOf(p, 'chest', [0.12, 0.1 + 0.85 * w, 1 - 0.55 * w]);
        aim(p, 'hammer', d, cross3(d, [1, 0, 0]));
        man.handAt(p, 'L', [0.11, 0.43, 0.21]);
      }),
    },
  });
  return footFigure(man, rig, m, clips, { tools, carry: { bone: rig.bone('chest'), x: 0, y: 0.47, z: -0.15 } });
}

// ---- Foot soldiers.

interface Soldier {
  look: Look;
  /** More bones than a person's own (a spear that slides in the fist). */
  bones?: (man: Man) => BoneDef[];
  /** Adds helmet, weapon, shield and the rest to the body. */
  gear: (m: Mesh, man: Man) => void;
  kit: (man: Man) => ManKit;
  height?: number;
  /** How many times the size of a soldier it is (a hero is a person like any other, only bigger). Default 1. */
  size?: number;
}

function soldier(s: Soldier): Figure {
  const man = new Man();
  const rig = new Rig([...man.bones(null), ...(s.bones ? s.bones(man) : [])]);
  const m = new Mesh(rig);
  body(m, man, s.look);
  s.gear(m, man);
  const kit = s.kit(man);
  const fig = footFigure(man, rig, m, manClips(man, kit), { height: s.height ?? 1.02, stride: 2 * (kit.gait ?? WALK).step });
  return s.size ? grown(fig, s.size) : fig;
}

/**
 * A finished figure made k times the size: its meshes, the pivots of its skeleton, how far its poses carry
 * things, its height and its stride. (A pose is a turn and a shift for every bone; only the shift has a size.)
 */
function grown(fig: Figure, k: number): Figure {
  fig.geo.scale(k, k, k);
  if (fig.lite !== fig.geo) fig.lite.scale(k, k, k);
  for (let i = 0; i < fig.rig.pivot.length; i++) fig.rig.pivot[i] *= k;
  const d = fig.baked.data;
  for (let i = 3; i < d.length; i += 4) d[i] *= k;
  return { ...fig, height: fig.height * k, stride: fig.stride * k };
}

/** A straight sword in the right fist: the blade runs forward from it, flat side up so that it shows from above. */
function sword(m: Mesh, man: Man, len: number, wide = 0.052): void {
  const [x, y, z] = man.grip('R');
  m.fine('main').box(0.03, 0.03, 0.1, x, y, z + 0.01, C.leather);
  m.on('main').box(0.135, 0.032, 0.03, x, y, z + 0.075, C.metalDark);
  m.on('main').taper(wide, 0.02, wide * 0.5, 0.012, len, x, y, z + 0.09 + len / 2, C.metal, 0, HALF);
}

/**
 * A round shield on the left fist. With the arm hanging its face looks to the left; `face()` turns it. `front` is
 * the colour of its face (null: the owner's colour); `badge` adds a disc of the owner's colour in the middle.
 */
function roundShield(m: Mesh, man: Man, r: number, front: number | null, rim: number, badge = false): void {
  const [x, y, z] = man.grip('L');
  m.on('off').cyl(r, r, 0.026, x + 0.058, y + 0.07, z, rim, 8, 0, HALF);
  // What is painted on it is flat: a disc on the face, and another on that.
  if (front === null) m.team('off').disc(r * 0.8, x + 0.0725, y + 0.07, z, TEAM, 8, false, 0, -HALF);
  else m.on('off').disc(r * 0.8, x + 0.0725, y + 0.07, z, front, 8, false, 0, -HALF);
  if (badge) m.team('off').disc(r * 0.45, x + 0.074, y + 0.07, z, TEAM, 6, false, 0, -HALF);
  m.fine('off').cyl(0.012, 0.042, 0.03, x + 0.09, y + 0.07, z, C.metal, 5, 0, -HALF);
}

/** A tall shield that narrows to a point, in the owner's colour, on the left fist. */
function kiteShield(m: Mesh, man: Man): void {
  const [x, y, z] = man.grip('L');
  m.on('off').box(0.026, 0.2, 0.225, x + 0.058, y + 0.13, z, C.metalDark);
  m.on('off').taper(0.026, 0.05, 0.026, 0.225, 0.22, x + 0.058, y - 0.08, z, C.metalDark);
  m.team('off').box(0.03, 0.17, 0.185, x + 0.062, y + 0.125, z, TEAM);
  m.team('off').taper(0.03, 0.03, 0.03, 0.185, 0.19, x + 0.062, y - 0.055, z, TEAM);
  m.fine('off').box(0.034, 0.3, 0.03, x + 0.064, y + 0.05, z, shade(C.cloth, 0.95));
}

/** The shield arm at the ready: the shield in front of the left side, its face forward. `swing` rocks it with the walk. */
function shieldUp(man: Man, p: Pose, swing: number, high = 0): void {
  man.handAt(p, 'L', [0.15, 0.4 + high, 0.165 + 0.015 * swing]);
  face(p, 'off', turnOf(p, 'chest', [0.3, 0.06, 1]), [0, 1, 0]);
}

/** A soldier's ready stance: the shield side leading, the weight low. */
function ready(man: Man, p: Pose, turn = -0.28): void {
  p.turn('hips', 0, turn * 0.5);
  man.plant(p, 0.055, 0.014);
  p.turn('chest', 0.03, turn * 0.5);
  p.turn('head', 0, -turn * 0.8);
}

function militia(): Figure {
  return soldier({
    look: { hair: null, legs: 0x5e4630, sleeves: 0x8c7355 },
    gear: (m, man) => {
      // A plain iron cap with a nose guard.
      m.on('head').taper(0.192, 0.186, 0.12, 0.116, 0.085, 0, 0.798, 0.002, C.metal);
      m.fine('head').box(0.196, 0.022, 0.19, 0, 0.762, 0.002, C.metalDark);
      m.fine('head').box(0.024, 0.085, 0.016, 0, 0.722, 0.094, C.metalDark);
      // A leather jerkin over the tunic's shoulders, and a scabbard at the left hip.
      m.on('chest').taper(0.3, 0.18, 0.312, 0.186, 0.05, 0, 0.547, 0, 0x7a5533);
      m.fine('hips').box(0.03, 0.2, 0.035, 0.13, 0.25, -0.03, 0x4a3524, 0, 0.5);
      sword(m, man, 0.34);
      roundShield(m, man, 0.158, null, C.wood);
    },
    kit: (man) => {
      // The sword at the ready: by the right hip, the point forward and up.
      const guard = (p: Pose, swing: number) => {
        man.handAt(p, 'R', [-0.2, 0.35, 0.09 + 0.05 * swing]);
        aim(p, 'main', turnOf(p, 'chest', [0.12, 0.5, 0.85]), [0, 1, 0]);
      };
      return {
        stance: (p) => ready(man, p),
        rest: (p, swing) => {
          guard(p, swing);
          shieldUp(man, p, swing);
        },
        // A cut from over the right shoulder, down across the body, with a step into it.
        attack: {
          secs: 0.8,
          loop: false,
          strike: 0.38,
          pose: (t, p) => {
            const up = key(t, 0, 0, 0.23, 1, 0.38, 0, 1, 0); // wound up
            const hit = key(t, 0, 0, 0.23, 0, 0.38, 1, 0.52, 1, 1, 0); // through the blow
            const turn = -0.28 - 0.5 * up + 0.7 * hit;
            p.turn('hips', 0, turn * 0.45);
            man.plant(p, 0.055 + 0.05 * hit, 0.014 + 0.03 * hit, 0.05 * hit);
            p.turn('chest', 0.03 - 0.1 * up + 0.24 * hit, turn * 0.55);
            p.turn('head', 0, -turn * 0.8);
            const at = track(t, [[0, [-0.2, 0.35, 0.09]], [0.23, [-0.235, 0.63, -0.02]], [0.38, [-0.08, 0.43, 0.22]], [0.52, [-0.02, 0.36, 0.18]], [1, [-0.2, 0.35, 0.09]]]);
            const dir = track(t, [[0, [0.12, 0.5, 0.85]], [0.23, [-0.2, 0.75, -0.6]], [0.38, [0.3, -0.25, 0.9]], [0.52, [0.6, -0.55, 0.5]], [1, [0.12, 0.5, 0.85]]]);
            man.handAt(p, 'R', at, [-0.9, -0.2, -0.3]);
            aim(p, 'main', turnOf(p, 'chest', dir), [0, 1, 0]);
            shieldUp(man, p, 0, -0.03 * hit);
          },
        },
      };
    },
  });
}

function spearman(): Figure {
  /** How far behind the fist the butt of the spear is. */
  const BUTT = 0.36;
  return soldier({
    look: { hair: null, legs: 0x55504a, sleeves: 0x9b927f, fore: C.leather },
    // The spear rides in the fist on a bone of its own, so that it can slide forward in a thrust.
    bones: (man) => [['spear', 'main', ...man.grip('R')]],
    gear: (m, man) => {
      // A kettle helm: a wide brim and a round crown.
      m.on('head').disc(0.156, 0, 0.786, 0.002, C.metalDark, 8);
      m.on('head').disc(0.156, 0, 0.768, 0.002, shade(C.metalDark, 0.8), 8, true);
      m.on('head').cyl(0.066, 0.106, 0.068, 0, 0.82, 0.002, C.metal, 6, 0, 0, true);
      m.on('head').disc(0.066, 0, 0.854, 0.002, C.metal, 6);
      // A quilted collar.
      m.on('chest').taper(0.3, 0.18, 0.312, 0.186, 0.05, 0, 0.547, 0, C.cloth);
      const [x, y, z] = man.grip('R');
      const len = 1.0;
      m.on('spear').box(0.024, 0.024, len, x, y, z + len / 2 - BUTT, C.woodLight);
      m.on('spear').taper(0.052, 0.018, 0.008, 0.008, 0.14, x, y, z + len - BUTT + 0.06, C.metal, 0, HALF);
      m.fineTeam('spear').box(0.034, 0.034, 0.05, x, y, z + len - BUTT - 0.03, TEAM);
      kiteShield(m, man);
    },
    kit: (man) => {
      // The spear upright at the right side, its butt just off the ground.
      const shoulder = (p: Pose, swing: number) => {
        man.handAt(p, 'R', [-0.215, 0.365, 0.07 + 0.03 * swing]);
        aim(p, 'main', [0.02, 1, 0.1 + 0.05 * swing], [0, 0, -1]);
      };
      return {
        stance: (p) => ready(man, p, -0.22),
        rest: (p, swing) => {
          shoulder(p, swing);
          shieldUp(man, p, swing);
        },
        // The spear comes down level, the arm draws back, and the thrust goes in with a step.
        attack: {
          secs: 0.9,
          loop: false,
          strike: 0.33,
          pose: (t, p) => {
            const level = key(t, 0, 0, 0.17, 1, 0.55, 1, 1, 0); // the spear down from upright
            const back = key(t, 0, 0, 0.2, 1, 0.33, 0, 1, 0); // drawn back
            const hit = key(t, 0, 0, 0.2, 0, 0.33, 1, 0.5, 1, 1, 0); // through the thrust
            const turn = -0.22 - 0.45 * back + 0.5 * hit;
            p.turn('hips', 0, turn * 0.45);
            man.plant(p, 0.055 + 0.07 * hit, 0.014 + 0.035 * hit, 0.06 * hit);
            p.turn('chest', 0.03 - 0.06 * back + 0.22 * hit, turn * 0.55);
            p.turn('head', -0.08 * hit, -turn * 0.8);
            man.handAt(p, 'R', [-0.215 + 0.075 * hit, 0.365 + 0.07 * level, 0.07 - 0.1 * back + 0.17 * hit], [-0.9, -0.3, -0.3]);
            const up: V3 = [0.02, 1, 0.1];
            const fwd = turnOf(p, 'chest', [0.12, -0.04 - 0.08 * hit, 1]);
            aim(p, 'main', [up[0] + (fwd[0] - up[0]) * level, up[1] + (fwd[1] - up[1]) * level, up[2] + (fwd[2] - up[2]) * level], [0, 0.3, -1]);
            p.shift('spear', 0, 0, 0.12 * hit);
            shieldUp(man, p, 0, -0.02 * hit);
          },
        },
      };
    },
  });
}

function archer(): Figure {
  return soldier({
    look: { hair: null, chest: 0x6d6a42, legs: 0x5c5340, fore: C.leather },
    gear: (m, man) => {
      // A hood and a short cape in the owner's colour.
      m.team('head').taper(0.198, 0.19, 0.13, 0.13, 0.07, 0, 0.8, -0.006, TEAM);
      m.team('head').box(0.198, 0.16, 0.1, 0, 0.7, -0.052, TEAM);
      m.fineTeam('head').taper(0.06, 0.05, 0.1, 0.09, 0.09, 0, 0.66, -0.12, shade(TEAM, 0.85), 0, 0.5);
      m.team('chest').taper(0.31, 0.2, 0.2, 0.15, 0.05, 0, 0.562, -0.004, shade(TEAM, 0.9));
      m.team('back').taper(0.25, 0.03, 0.27, 0.03, 0.2, 0, 0.44, -0.108, shade(TEAM, 0.8));
      // A quiver across the back, the arrows over the right shoulder.
      m.on('back').box(0.07, 0.25, 0.06, -0.04, 0.47, -0.145, C.leather, 0, 0, 0.4);
      m.fine('back').box(0.06, 0.05, 0.045, -0.105, 0.6, -0.145, C.cloth, 0, 0, 0.4);
      // The bow in the left fist: with the arm hanging its back looks forward and its limbs run up and down.
      const [x, y, z] = man.grip('L');
      m.on('off').box(0.03, 0.13, 0.036, x, y, z + 0.03, C.woodDark);
      m.on('off').box(0.024, 0.21, 0.028, x, y + 0.158, z + 0.004, C.woodDark, 0, -0.28);
      m.on('off').box(0.024, 0.21, 0.028, x, y - 0.158, z + 0.004, C.woodDark, 0, 0.28);
      m.fine('off').box(0.008, 0.5, 0.008, x, y, z - 0.03, C.cloth);
      // An arrow in the right fist, shown only while the bow is drawn.
      const [ax, ay, az] = man.grip('R');
      m.on('main').box(0.012, 0.012, 0.36, ax, ay, az + 0.17, C.woodLight);
      m.fine('main').taper(0.03, 0.012, 0.004, 0.004, 0.05, ax, ay, az + 0.37, C.metal, 0, HALF);
      m.fine('main').box(0.03, 0.006, 0.05, ax, ay, az + 0.005, C.cloth);
    },
    kit: bowman,
  });
}

/** How someone with a bow in the left fist and an arrow in the right carries it, and how they shoot. */
function bowman(man: Man): ManKit {
  // The bow held upright at the left side, leaning forward.
  const BACK: V3 = [0.45, -0.3, 0.84];
  const STAVE: V3 = [0.06, 0.88, 0.47];
  const carry = (p: Pose, swing: number) => {
    man.handAt(p, 'L', [0.21, 0.35, 0.1 - 0.03 * swing]);
    aim(p, 'off', turnOf(p, 'chest', BACK), turnOf(p, 'chest', STAVE), 'up');
  };
  const rightFree = (p: Pose, swing: number) => {
    p.size('main', 0);
    p.turn('armR', -0.5 * swing, 0, -0.08).turn('foreR', -0.3 - 0.2 * Math.max(0, swing));
  };
  return {
    rest: (p, swing) => {
      carry(p, swing);
      rightFree(p, swing);
    },
    // Side on to the mark: the bow arm goes out, the string hand comes back to the cheek, and the arrow is gone.
    attack: {
      secs: 1.0,
      loop: false,
      strike: 0.35,
      pose: (t, p) => {
        const side = key(t, 0, 0, 0.14, 1, 0.55, 1, 0.9, 0); // turned side on, bow up
        const draw = key(t, 0, 0, 0.1, 0, 0.33, 1, 0.35, 1); // the string hand on its way back
        const loosed = t >= 0.35 ? 1 : 0;
        const turn = -1.05 * side;
        p.turn('hips', 0, turn * 0.4);
        man.plant(p, 0.05 * side, 0.004 + 0.008 * side, 0, 0.075);
        p.turn('chest', -0.05 * side, turn * 0.6);
        p.turn('head', 0, -turn * 0.92);
        // The bow arm: from where the bow is carried to straight out at the mark.
        const sh = man.chest(p, [SX, SHOULDER_Y, 0]);
        const low = man.chest(p, [0.21, 0.35, 0.1]);
        const out: V3 = [sh[0] - 0.03, sh[1] - 0.005, sh[2] + 0.265];
        man.hand(p, 'L', [low[0] + (out[0] - low[0]) * side, low[1] + (out[1] - low[1]) * side, low[2] + (out[2] - low[2]) * side]);
        const stave = turnOf(p, 'chest', STAVE);
        const back = turnOf(p, 'chest', BACK);
        const k = ease(0, 1, side);
        aim(p, 'off', [back[0] * (1 - k), back[1] * (1 - k) + 0.05 * k, back[2] * (1 - k) + k], [stave[0] * (1 - k) + 0.1 * k, stave[1] * (1 - k) + k, stave[2] * (1 - k)], k > 0.5 ? 'fwd' : 'up');
        // The string hand: up to the bow, back to the cheek, and a flick away when the arrow goes.
        if (side < 0.02) {
          rightFree(p, 0);
        } else {
          const nock: V3 = [out[0] - 0.03, out[1] + 0.02, out[2] - 0.13];
          const cheek: V3 = [out[0] - 0.04, out[1] + 0.045, out[2] - 0.385 - 0.04 * loosed * (1 - ease(0.35, 0.6, t))];
          const hang = man.chest(p, [-0.2, 0.3, 0.04]);
          const to: V3 = [nock[0] + (cheek[0] - nock[0]) * draw, nock[1] + (cheek[1] - nock[1]) * draw, nock[2] + (cheek[2] - nock[2]) * draw];
          const s2 = ease(0, 0.6, side);
          man.hand(p, 'R', [hang[0] + (to[0] - hang[0]) * s2, hang[1] + (to[1] - hang[1]) * s2, hang[2] + (to[2] - hang[2]) * s2], [-0.5, 0.25, -1]);
          aim(p, 'main', [0, 0.05, 1], [0, 1, 0]);
          p.size('main', t > 0.08 && loosed === 0 ? 1 : 0);
        }
      },
    },
  };
}

function skirmisher(): Figure {
  return soldier({
    look: { hair: 0x3a2a1c, legs: 0x6a5a3c, sleeves: C.skin, belt: 0x4a3524 },
    gear: (m, man) => {
      // A band round the head, a padded vest over the tunic.
      m.team('head').box(0.192, 0.03, 0.186, 0, 0.752, 0.004, TEAM);
      m.on('chest').taper(0.222, 0.15, 0.25, 0.182, 0.13, 0, 0.5, 0, C.cloth);
      // A wicker shield with spare javelins behind it.
      roundShield(m, man, 0.168, shade(C.thatch, 0.92), C.woodDark, true);
      const [x, y, z] = man.grip('L');
      for (const dz of [-0.04, 0.04]) {
        m.fine('off').box(0.016, 0.5, 0.016, x + 0.03, y + 0.1, z + dz, C.woodLight);
        m.fine('off').taper(0.004, 0.004, 0.026, 0.012, 0.07, x + 0.03, y + 0.385, z + dz, C.metal, 0, PI);
      }
      // The javelin in the right fist, held at its middle.
      const [jx, jy, jz] = man.grip('R');
      m.on('main').box(0.02, 0.02, 0.6, jx, jy, jz + 0.02, C.woodLight);
      m.on('main').taper(0.034, 0.014, 0.006, 0.006, 0.1, jx, jy, jz + 0.37, C.metal, 0, HALF);
    },
    kit: (man) => {
      // The javelin carried at the right side, its point forward and up.
      const trail = (p: Pose, swing: number) => {
        man.handAt(p, 'R', [-0.21, 0.37, 0.06 + 0.05 * swing]);
        aim(p, 'main', turnOf(p, 'chest', [0.04, 0.4, 0.9]), [0, 1, 0]);
      };
      return {
        stance: (p) => ready(man, p, -0.2),
        rest: (p, swing) => {
          trail(p, swing);
          shieldUp(man, p, swing);
        },
        // Back over the shoulder, a step, and the arm whips through; the hand then takes a javelin from behind the shield.
        attack: {
          secs: 0.95,
          loop: false,
          strike: 0.37,
          pose: (t, p) => {
            const back = key(t, 0, 0, 0.24, 1, 0.37, 0, 1, 0); // wound up
            const hit = key(t, 0, 0, 0.24, 0, 0.37, 1, 0.52, 1, 0.8, 0); // through the throw
            const turn = -0.2 - 0.6 * back + 0.75 * hit;
            p.turn('hips', 0, turn * 0.45);
            man.plant(p, 0.055 + 0.07 * hit - 0.02 * back, 0.014 + 0.03 * hit, 0.055 * hit - 0.02 * back);
            p.turn('chest', 0.03 - 0.16 * back + 0.3 * hit, turn * 0.55);
            p.turn('head', 0.05 * back - 0.12 * hit, -turn * 0.8);
            const at = track(t, [[0, [-0.21, 0.37, 0.06]], [0.24, [-0.225, 0.655, -0.06]], [0.37, [-0.14, 0.6, 0.2]], [0.52, [-0.05, 0.42, 0.2]], [0.8, [0.02, 0.42, 0.15]], [1, [-0.21, 0.37, 0.06]]]);
            const dir = track(t, [[0, [0.04, 0.4, 0.9]], [0.24, [0.05, 0.18, 1]], [0.37, [0.05, 0.02, 1]], [0.8, [0.1, 0.8, 0.5]], [1, [0.04, 0.4, 0.9]]]);
            man.handAt(p, 'R', at, [-0.9, -0.1, -0.4]);
            aim(p, 'main', turnOf(p, 'chest', dir), [0, 1, 0]);
            // In the air from the throw until a new one is in the hand.
            p.size('main', t >= 0.37 && t < 0.8 ? 0 : 1);
            shieldUp(man, p, 0, -0.03 * hit);
          },
        },
      };
    },
  });
}

// ---- Heroes: one for a player in a match with heroes (the simulation's heroes.ts). People on foot like the
// soldiers, a size bigger, each with a cloak in the owner's colour, a touch of gold and one thing no soldier
// carries: a great sword, a tower shield, a longbow, a staff.

/** The pale light of a Wayseer's staff, and of the bolt it throws (world.ts draws the bolt in the same colour). */
export const SEER_LIGHT = 0xfff0b8;

/** A cloak in the owner's colour on the bone `back`, from the shoulders to `low` above the ground, and its clasp. */
function cloak(m: Mesh, low = 0.15): void {
  const h = 0.552 - low;
  m.team('back').taper(0.31, 0.03, 0.25, 0.03, h, 0, low + h / 2, -0.116, shade(TEAM, 0.78));
  m.fine('chest').box(0.05, 0.034, 0.02, 0, 0.556, 0.093, C.gold);
}

/** A kit whose wearer has a cloak: it hangs while they stand and streams behind them while they walk. */
function cloaked(man: Man, kit: ManKit): ManKit {
  return {
    ...kit,
    rest: (p, swing) => {
      kit.rest(p, swing);
      p.turn('back', 0.06);
    },
    more: {
      ...(kit.more ?? {}),
      walk: {
        secs: 0.52,
        loop: true,
        pose: (t, p) => {
          kit.rest(p, stride(man, p, t, kit.gait));
          p.turn('back', 0.3 + 0.07 * sin(2 * t * TAU), 0, 0.04 * sin(t * TAU));
        },
      },
    },
  };
}

/**
 * Both hands on something long that rides in the left fist (the bone `off`), which holds its end: the left fist
 * at `at`, the thing along `dir` with its upper side toward `up` (all three from the chest), the right fist
 * `apart` further along it.
 */
function bothHands(man: Man, p: Pose, at: V3, dir: V3, up: V3, apart: number): void {
  const g = man.grip('L');
  man.handAt(p, 'L', at, [0.5, -0.8, -0.1]);
  aim(p, 'off', turnOf(p, 'chest', dir), turnOf(p, 'chest', up));
  man.hand(p, 'R', placeOf(p, 'off', [g[0], g[1], g[2] + apart]), turnOf(p, 'chest', [-0.6, -0.75, -0.2]));
}

/**
 * Bring what a bone holds to lie along `dir` (model space) with its upper side up: k = 0 leaves it as the pose
 * so far has it, 1 has it there. For something too long to be left sticking up from a dead hand.
 */
function layDown(p: Pose, bone: string, dir: V3, k: number): void {
  if (k <= 0) return;
  aim(p, bone, mix3(turnOf(p, bone, [0, 0, 1]), dir, k), mix3(turnOf(p, bone, [0, 1, 0]), [0, 1, 0], k));
}

/** The warrior: plate, a crested helm, and a great sword held in both hands. */
function oathblade(): Figure {
  const STEEL = 0xaab1bc;
  return soldier({
    size: 1.2,
    height: 1.12,
    look: { hair: null, chest: STEEL, sleeves: 0x9aa1ad, fore: 0x7d8491, legs: 0x5a5650, boots: 0x3a3d45, belt: 0x4a3524 },
    gear: (m, man) => {
      // An open helm with cheek guards, a band of gold round the brow and a crest in the owner's colour.
      m.on('head').box(0.2, 0.16, 0.12, 0, 0.705, -0.036, C.metal);
      m.on('head').taper(0.2, 0.196, 0.13, 0.126, 0.085, 0, 0.823, 0.002, C.metal);
      m.fine('head').box(0.206, 0.022, 0.202, 0, 0.782, 0.002, C.gold);
      for (const s of [-1, 1]) m.fine('head').box(0.03, 0.1, 0.07, s * 0.088, 0.66, 0.05, C.metalDark);
      m.team('head').taper(0.04, 0.21, 0.04, 0.13, 0.1, 0, 0.912, -0.012, TEAM);
      // Shoulder plates, and a tabard over the breastplate.
      for (const side of SIDES) m.on('arm' + side).taper(0.11, 0.12, 0.13, 0.135, 0.07, sign(side) * (SX + 0.012), 0.532, 0, C.metal);
      m.team('chest').box(0.15, 0.2, 0.196, 0, 0.452, 0, TEAM);
      cloak(m);
      // The great sword rides in the left fist, which holds the end of its grip; the right is a hand further up.
      const [x, y, z] = man.grip('L');
      m.fine('off').box(0.03, 0.03, 0.24, x, y, z + 0.06, C.leather);
      m.fine('off').box(0.05, 0.05, 0.04, x, y, z - 0.075, C.gold);
      m.on('off').box(0.21, 0.034, 0.036, x, y, z + 0.19, C.gold);
      m.on('off').taper(0.08, 0.022, 0.04, 0.012, 0.56, x, y, z + 0.205 + 0.28, C.metal, 0, HALF);
    },
    kit: (man) => {
      // At the ready: the sword upright before the right shoulder, its flat to the front.
      const AT: V3 = [-0.05, 0.36, 0.12];
      const DIR: V3 = [-0.3, 0.92, -0.14];
      const FLAT: V3 = [0, 0.2, 1];
      return cloaked(man, {
        stance: (p) => ready(man, p, -0.26),
        lay: (p, k) => layDown(p, 'off', [0.55, -0.17, 0.8], k),
        rest: (p, swing) => bothHands(man, p, [AT[0], AT[1], AT[2] + 0.02 * swing], [DIR[0], DIR[1], DIR[2] + 0.05 * swing], FLAT, 0.11),
        // Back over the right shoulder, then all the way round at the height of the chest, with a step into it:
        // a blow for everyone who stands before it.
        attack: {
          secs: 0.95,
          loop: false,
          strike: 0.4,
          pose: (t, p) => {
            const back = key(t, 0, 0, 0.25, 1, 0.4, 0, 1, 0); // wound up
            const hit = key(t, 0, 0, 0.25, 0, 0.4, 1, 0.58, 1, 1, 0); // through the blow
            const turn = -0.26 - 0.55 * back + 0.85 * hit;
            p.turn('hips', 0, turn * 0.45);
            man.plant(p, 0.055 + 0.06 * hit, 0.014 + 0.035 * hit, 0.05 * hit);
            p.turn('chest', 0.03 - 0.08 * back + 0.2 * hit, turn * 0.55);
            p.turn('head', 0, -turn * 0.7);
            const at = track(t, [[0, AT], [0.25, [-0.13, 0.5, 0.05]], [0.4, [0.03, 0.43, 0.09]], [0.58, [0.09, 0.41, 0.09]], [1, AT]]);
            const dir = track(t, [[0, DIR], [0.25, [-0.7, 0.4, -0.6]], [0.4, [-0.4, -0.06, 0.9]], [0.58, [0.6, -0.2, 0.75]], [1, DIR]]);
            const flat = track(t, [[0, FLAT], [0.25, [0, 1, 0.3]], [0.4, [0, 1, 0]], [0.58, [0, 1, 0]], [1, FLAT]]);
            bothHands(man, p, at, dir, flat, 0.11);
            p.turn('back', 0.06 + 0.3 * hit);
          },
        },
      });
    },
  });
}

/** The tank: the heaviest plate there is, a great helm, a mace, and a shield as tall as a door. */
function bulwark(): Figure {
  const PLATE = 0x8d949f;
  return soldier({
    size: 1.27,
    height: 1.08,
    look: { hair: null, chest: PLATE, sleeves: PLATE, fore: 0x6f7682, legs: 0x666c76, boots: 0x45484f, belt: 0x4a3524 },
    gear: (m, man) => {
      // A breastplate broader than the man inside it, a gorget, and shoulder plates like roof tiles.
      m.on('chest').taper(0.25, 0.186, 0.35, 0.216, 0.215, 0, 0.4575, 0, 0x9aa1ad);
      m.on('chest').taper(0.21, 0.18, 0.16, 0.15, 0.04, 0, 0.583, 0, C.metalDark);
      m.team('chest').box(0.17, 0.2, 0.232, 0, 0.45, 0, TEAM);
      for (const side of SIDES) m.on('arm' + side).taper(0.135, 0.145, 0.155, 0.16, 0.085, sign(side) * (SX + 0.022), 0.528, 0, C.metal);
      // A flat-topped great helm: a slit to see through (flat, so that the lighter mesh keeps it), a ridge below
      // it, gold round the top, and a crest from ear to ear in the owner's colour.
      m.on('head').box(0.206, 0.2, 0.2, 0, 0.7, 0.004, C.metal);
      m.on('head').plate(0.15, 0.024, 0, 0.716, 0.11, 0x22252b);
      m.fine('head').box(0.024, 0.1, 0.014, 0, 0.652, 0.108, C.metalDark);
      m.fine('head').box(0.212, 0.022, 0.206, 0, 0.794, 0.004, C.gold);
      m.team('head').taper(0.2, 0.045, 0.13, 0.045, 0.085, 0, 0.847, 0, TEAM);
      cloak(m);
      // The tower shield on the left fist: with the arm hanging its face looks to the left.
      const [x, y, z] = man.grip('L');
      m.on('off').box(0.03, 0.47, 0.3, x + 0.06, y + 0.055, z, C.metalDark);
      m.team('off').box(0.034, 0.41, 0.24, x + 0.064, y + 0.055, z, TEAM);
      for (const dy of [-0.13, 0.13]) m.fine('off').box(0.038, 0.04, 0.25, x + 0.066, y + 0.055 + dy, z, C.gold);
      m.fine('off').cyl(0.02, 0.06, 0.036, x + 0.092, y + 0.055, z, C.metal, 6, 0, -HALF);
      // A flanged mace in the right fist.
      const [mx, my, mz] = man.grip('R');
      m.on('main').box(0.028, 0.028, 0.34, mx, my, mz + 0.12, C.woodDark);
      m.on('main').box(0.085, 0.085, 0.1, mx, my, mz + 0.32, C.metalDark);
      m.fine('main').box(0.125, 0.03, 0.065, mx, my, mz + 0.32, C.metal);
      m.fine('main').box(0.03, 0.125, 0.065, mx, my, mz + 0.32, C.metal);
    },
    kit: (man) => {
      // The mace by the right hip, its head forward and up.
      const AT: V3 = [-0.21, 0.36, 0.08];
      const DIR: V3 = [0.1, 0.55, 0.8];
      const WIDE = 0.086;
      return cloaked(man, {
        gait: { ...WALK, step: 0.24, bob: 0.036, lean: 0.09, sway: 0.1 },
        stance: (p) => {
          p.turn('hips', 0, -0.15);
          man.plant(p, 0.06, 0.02, 0, WIDE);
          p.turn('chest', 0.04, -0.15);
          p.turn('head', 0, 0.24);
        },
        rest: (p, swing) => {
          man.handAt(p, 'R', [AT[0], AT[1], AT[2] + 0.04 * swing]);
          aim(p, 'main', turnOf(p, 'chest', DIR), [0, 1, 0]);
          shieldUp(man, p, swing, 0.02);
        },
        // The mace goes up behind the head and comes down over the top of the shield, which never leaves the front.
        attack: {
          secs: 1.0,
          loop: false,
          strike: 0.4,
          pose: (t, p) => {
            const up = key(t, 0, 0, 0.26, 1, 0.4, 0, 1, 0); // raised
            const hit = key(t, 0, 0, 0.26, 0, 0.4, 1, 0.56, 1, 1, 0); // through the blow
            const turn = -0.3 - 0.35 * up + 0.5 * hit;
            p.turn('hips', 0, turn * 0.45);
            man.plant(p, 0.06 + 0.05 * hit, 0.02 + 0.035 * hit, 0.05 * hit, WIDE);
            p.turn('chest', 0.04 - 0.14 * up + 0.28 * hit, turn * 0.55);
            p.turn('head', 0, -turn * 0.8);
            const at = track(t, [[0, AT], [0.26, [-0.2, 0.67, -0.03]], [0.4, [-0.11, 0.43, 0.22]], [0.56, [-0.09, 0.35, 0.21]], [1, AT]]);
            const dir = track(t, [[0, DIR], [0.26, [-0.05, 0.9, -0.45]], [0.4, [0.1, -0.35, 0.93]], [0.56, [0.15, -0.6, 0.75]], [1, DIR]]);
            man.handAt(p, 'R', at, [-0.9, -0.2, -0.3]);
            aim(p, 'main', turnOf(p, 'chest', dir), [0, 1, 0]);
            shieldUp(man, p, 0, 0.02 - 0.03 * hit);
            p.turn('back', 0.06 + 0.2 * hit);
          },
        },
      });
    },
  });
}

/** The archer: a hunter's hat with a feather, a long cloak, and a bow as tall as the one who draws it. */
function farshot(): Figure {
  const FELT = 0x4a3a28;
  const YEW = 0xc9a66b;
  return soldier({
    size: 1.16,
    height: 1.12,
    look: { hair: 0x6b4a2a, hat: true, chest: 0x4f5a3a, legs: 0x4a4436, fore: C.leather, boots: 0x33261a },
    gear: (m, man) => {
      // A hat with its brim turned down in front, a band of gold, and a long feather in the owner's colour.
      m.on('head').disc(0.185, 0, 0.792, 0.012, FELT, 8);
      m.on('head').disc(0.185, 0, 0.779, 0.012, shade(FELT, 0.75), 8, true);
      m.on('head').taper(0.168, 0.168, 0.085, 0.085, 0.095, 0, 0.84, -0.006, FELT);
      m.fine('head').box(0.172, 0.022, 0.172, 0, 0.806, -0.006, C.gold);
      m.team('head').taper(0.034, 0.014, 0.01, 0.006, 0.24, 0.085, 0.9, -0.07, TEAM, 0, -0.75, 0.12);
      // A mantle over the shoulders and the cloak below it.
      m.team('chest').taper(0.32, 0.2, 0.2, 0.15, 0.052, 0, 0.562, -0.004, shade(TEAM, 0.9));
      cloak(m, 0.12);
      // A quiver across the back, the arrows over the right shoulder.
      m.on('back').box(0.075, 0.27, 0.065, -0.05, 0.47, -0.162, C.leather, 0, 0, 0.4);
      m.fine('back').box(0.066, 0.05, 0.05, -0.12, 0.612, -0.162, C.cloth, 0, 0, 0.4);
      // The longbow in the left fist: with the arm hanging its back looks forward and its limbs run up and down.
      const [x, y, z] = man.grip('L');
      m.on('off').box(0.034, 0.14, 0.04, x, y, z + 0.03, C.woodDark);
      m.on('off').box(0.026, 0.3, 0.03, x, y + 0.205, z + 0.002, YEW, 0, -0.2);
      m.on('off').box(0.026, 0.3, 0.03, x, y - 0.205, z + 0.002, YEW, 0, 0.2);
      m.fineTeam('off').box(0.038, 0.03, 0.044, x, y + 0.085, z + 0.026, TEAM);
      m.fine('off').box(0.008, 0.69, 0.008, x, y, z - 0.03, C.cloth);
      // An arrow in the right fist, shown only while the bow is drawn.
      const [ax, ay, az] = man.grip('R');
      m.on('main').box(0.014, 0.014, 0.4, ax, ay, az + 0.19, C.woodLight);
      m.fine('main').taper(0.034, 0.014, 0.004, 0.004, 0.06, ax, ay, az + 0.415, C.metal, 0, HALF);
      m.fineTeam('main').box(0.034, 0.006, 0.06, ax, ay, az + 0.005, TEAM);
    },
    kit: (man) => cloaked(man, bowman(man)),
  });
}

/** The mage: a robe to the ankles, a hood that rises to a point, a beard, and a staff with a light in its head. */
function wayseer(): Figure {
  /** How far behind the fist the foot of the staff is. */
  const FOOT = 0.3;
  return soldier({
    size: 1.16,
    height: 1.16,
    look: { hair: null, skirt: false, legs: 0x4a4038, boots: 0x3a2a1c, belt: C.goldDark },
    gear: (m, man) => {
      // The robe below the belt, with a pale hem, and sleeves that widen to the wrist.
      m.team('hips').taper(0.3, 0.25, 0.236, 0.16, 0.25, 0, 0.2, 0, shade(TEAM, 0.8));
      m.fine('hips').taper(0.308, 0.258, 0.3, 0.25, 0.026, 0, 0.088, 0, C.cloth);
      for (const side of SIDES) m.team('fore' + side).taper(0.094, 0.098, 0.066, 0.07, 0.105, sign(side) * SX, 0.352, 0, shade(TEAM, 0.86));
      // A pale mantle over the shoulders.
      m.on('chest').taper(0.33, 0.21, 0.2, 0.15, 0.055, 0, 0.562, -0.004, C.cloth);
      m.fine('chest').box(0.05, 0.034, 0.02, 0, 0.556, 0.1, C.gold);
      // The hood, its point falling back, and a beard.
      m.team('head').box(0.2, 0.17, 0.11, 0, 0.705, -0.05, TEAM);
      m.team('head').taper(0.2, 0.196, 0.13, 0.12, 0.07, 0, 0.8, -0.004, TEAM);
      m.team('head').taper(0.125, 0.115, 0.03, 0.03, 0.17, 0, 0.895, -0.05, shade(TEAM, 0.88), 0, -0.5);
      m.fine('head').taper(0.05, 0.03, 0.12, 0.05, 0.1, 0, 0.6, 0.088, 0xdcd8cc);
      // The staff in the right fist: it runs forward from it, and stands upright when it is carried.
      const [x, y, z] = man.grip('R');
      const len = 0.9;
      m.on('main').box(0.028, 0.028, len, x, y, z + len / 2 - FOOT, C.woodDark);
      for (const s of [-1, 1]) m.fine('main').box(0.018, 0.034, 0.1, x + s * 0.052, y, z + len - FOOT + 0.035, C.goldDark);
      m.fine('main').box(0.12, 0.034, 0.02, x, y, z + len - FOOT - 0.005, C.goldDark);
      m.on('main').gem(0.058, x, y, z + len - FOOT + 0.06, SEER_LIGHT, 1);
    },
    kit: (man) => {
      const AT: V3 = [-0.215, 0.4, 0.09];
      const UP: V3 = [0.02, 1, 0.08];
      const leftFree = (p: Pose, swing: number) => p.turn('armL', 0.5 * swing, 0, 0.08).turn('foreL', -0.25 - 0.2 * Math.max(0, -swing));
      return {
        gait: { ...WALK, step: 0.22, lift: 0.05, bob: 0.02, lean: 0.05, sway: 0.08 },
        lay: (p, k) => layDown(p, 'main', [-0.5, -0.12, 0.85], k),
        // The staff is a walking staff until it is needed.
        rest: (p, swing) => {
          man.handAt(p, 'R', [AT[0], AT[1], AT[2] + 0.04 * swing]);
          aim(p, 'main', [UP[0], UP[1], UP[2] + 0.06 * swing], [0, 0, -1]);
          leftFree(p, swing);
        },
        // The staff is lifted and tipped back, then thrown forward to point at the mark, the free hand with it.
        attack: {
          secs: 1.1,
          loop: false,
          strike: 0.45,
          pose: (t, p) => {
            const lift = key(t, 0, 0, 0.27, 1, 0.45, 0.5, 0.64, 0.4, 1, 0); // the staff off the ground
            const tip = key(t, 0, 0, 0.27, -0.3, 0.45, 1, 0.64, 1, 1, 0); // from upright to level (below 0: tipped back)
            const cast = Math.max(0, tip);
            p.turn('hips', 0, -0.18 * lift + 0.3 * cast);
            man.plant(p, 0.03 + 0.05 * cast, 0.006 + 0.02 * cast, 0.03 * cast);
            p.turn('chest', -0.1 * lift * (1 - cast) + 0.18 * cast, -0.2 * lift + 0.3 * cast);
            p.turn('head', -0.08 * cast, 0.15 * lift - 0.2 * cast);
            man.handAt(p, 'R', track(t, [[0, AT], [0.27, [-0.22, 0.6, 0.02]], [0.45, [-0.15, 0.52, 0.2]], [0.64, [-0.14, 0.5, 0.2]], [1, AT]]), [-0.9, -0.3, -0.3]);
            const fwd = turnOf(p, 'chest', [0.12, 0.22, 0.97]);
            aim(p, 'main', [UP[0] + (fwd[0] - UP[0]) * tip, UP[1] + (fwd[1] - UP[1]) * tip, UP[2] + (fwd[2] - UP[2]) * tip], [0, 0.3, -1]);
            man.handAt(p, 'L', mix3([0.19, 0.275, 0.03], [0.13, 0.5, 0.24], cast));
          },
        },
      };
    },
  });
}

// ---------------------------------------------------------------- riders

/** Where the legs of a horse hang from its body (x either side, y, z) and how high the joint in the middle is. */
const FORE = { y: 0.5, z: 0.24, knee: 0.25 };
const HIND = { y: 0.52, z: -0.27, knee: 0.26 };
/** The four legs: bones, side, and when in the stride each one lands (hind pair first, then the fore pair). */
const HORSE_LEGS = [
  { up: 'hl', lo: 'hlo', x: 0.1, at: HIND, front: false, phase: 0 },
  { up: 'hr', lo: 'hro', x: -0.1, at: HIND, front: false, phase: 0.1 },
  { up: 'fl', lo: 'flo', x: 0.095, at: FORE, front: true, phase: 0.5 },
  { up: 'fr', lo: 'fro', x: -0.095, at: FORE, front: true, phase: 0.6 },
];
/** A gallop: how far a hoof travels on the ground, what part of the stride it is down, how high it lifts. */
const GALLOP = { step: 0.34, duty: 0.4, lift: 0.13 };

function horseBones(): BoneDef[] {
  const out: BoneDef[] = [
    ['body', null, 0, 0.56, 0],
    ['neck', 'body', 0, 0.66, 0.27],
    ['hhead', 'neck', 0, 0.92, 0.44],
    ['tail', 'body', 0, 0.66, -0.36],
  ];
  for (const l of HORSE_LEGS) out.push([l.up, 'body', l.x, l.at.y, l.at.z], [l.lo, l.up, l.x, l.at.knee, l.at.z]);
  return out;
}

function horseMesh(m: Mesh, coat: number, dark: number): void {
  // Barrel, chest and haunches.
  m.on('body').box(0.25, 0.26, 0.5, 0, 0.56, -0.02, coat);
  m.on('body').taper(0.25, 0.2, 0.275, 0.2, 0.28, 0, 0.565, 0.24, coat);
  m.on('body').taper(0.26, 0.24, 0.29, 0.24, 0.29, 0, 0.575, -0.27, coat);
  // Neck and mane, head, ears, eyes.
  m.on('neck').taper(0.13, 0.2, 0.1, 0.13, 0.36, 0, 0.79, 0.355, coat, 0, 0.58);
  m.fine('neck').box(0.036, 0.31, 0.05, 0, 0.84, 0.3, dark, 0, 0.58);
  m.on('hhead').taper(0.085, 0.09, 0.125, 0.15, 0.27, 0, 0.855, 0.535, coat, 0, -0.9);
  for (const sx of [-1, 1]) {
    m.fine('hhead').box(0.028, 0.065, 0.035, sx * 0.042, 0.98, 0.425, dark);
    m.on('hhead').plate(0.03, 0.03, sx * 0.064, 0.905, 0.5, EYE, sx * HALF);
  }
  m.on('tail').taper(0.05, 0.05, 0.078, 0.078, 0.32, 0, 0.51, -0.4, dark, 0, 0.25);
  for (const l of HORSE_LEGS) {
    const a = l.at;
    m.on(l.up).taper(0.066, 0.074, 0.09, l.front ? 0.105 : 0.135, a.y - a.knee + 0.03, l.x, (a.y + a.knee) / 2 + 0.005, a.z, coat);
    m.on(l.lo).box(0.052, a.knee - 0.04, 0.058, l.x, (a.knee + 0.05) / 2, a.z, coat);
    m.on(l.lo).box(0.07, 0.055, 0.084, l.x, 0.0275, a.z + 0.006, dark);
  }
}

/** A horse standing: breath, a nod of the head now and then, a swish of the tail. */
function horseStand(p: Pose, t: number): void {
  const b = sin(t * TAU);
  const nod = ease(0.52, 0.6, t) - ease(0.66, 0.78, t);
  const swish = ease(0.1, 0.16, t) - ease(0.34, 0.4, t);
  p.turn('neck', 0.02 * b + 0.2 * nod).turn('hhead', -0.02 * b - 0.12 * nod);
  p.turn('tail', 0.04, 0, 0.3 * swish * sin(t * TAU * 9));
}

/**
 * A horse at the gallop at the moment t of one stride: the hind pair lands, then the fore pair, then all four are
 * in the air. A hoof on the ground goes back at the speed of the ground (`GALLOP.step / GALLOP.duty` a stride).
 * Returns how far the body is pitched, for the rider to sit against.
 */
function horseGallop(p: Pose, t: number): number {
  const a = t * TAU;
  // The forehand rises as the hind legs drive and comes down onto the fore legs.
  const pitch = -0.075 * cos(a - 0.2 * TAU);
  p.shift('body', 0, -0.035 + 0.03 * cos(a - 0.95 * TAU), 0);
  p.turn('body', pitch);
  for (const l of HORSE_LEGS) {
    let ph = t - l.phase;
    ph -= Math.floor(ph);
    let z: number;
    let y = 0;
    if (ph < GALLOP.duty) {
      z = GALLOP.step * (0.5 - ph / GALLOP.duty);
    } else {
      const k = (ph - GALLOP.duty) / (1 - GALLOP.duty);
      z = GALLOP.step * (ease(0, 1, k) - 0.5);
      y = GALLOP.lift * sin(k * PI) * (l.front ? 1 : 0.8);
    }
    // A fore leg folds at the knee, which points forward; a hind leg at the hock, which points back.
    reach(p, l.up, l.lo, 0, [l.x, y, l.at.z + z + (l.front ? 0.04 : 0)], turnOf(p, 'body', [0, 0, l.front ? 1 : -1]), l.front ? 1 : -1);
  }
  p.turn('neck', 0.2 + 0.09 * cos(a - 0.7 * TAU)).turn('hhead', -0.14 - 0.07 * cos(a - 0.7 * TAU));
  p.turn('tail', 1.0 + 0.12 * sin(2 * a), 0, 0.08 * sin(a));
  return pitch;
}

/** A horse going down: the legs buckle and it rolls onto its left side. */
function horseFall(p: Pose, t: number): number {
  const buckle = ease(0, 0.3, t);
  const roll = ease(0.14, 0.66, t);
  p.turn('body', 0.1 * buckle * (1 - roll), 0, -1.47 * roll);
  p.shift('body', 0.2 * roll, -0.1 * buckle * (1 - roll) - 0.425 * roll + 0.03 * sin(PI * ease(0.66, 0.9, t)), 0);
  for (const l of HORSE_LEGS) {
    const k = buckle * (l.x > 0 ? 1 : 0.6);
    p.turn(l.up, (l.front ? -0.55 : 0.45) * k).turn(l.lo, (l.front ? 1.1 : -0.95) * k);
  }
  p.turn('neck', 0.25 * buckle + 0.45 * roll, 0, 0.2 * roll).turn('hhead', -0.2 * buckle + 0.4 * roll);
  p.turn('tail', 0.5 * roll);
  return roll;
}

interface RiderDef {
  coat: number;
  dark: number;
  look: Look;
  legs: number;
  boots: number;
  /** More bones than the horse's and the rider's own. */
  bones?: (man: Man) => BoneDef[];
  /** Adds what the horse wears and what the rider wears and carries. */
  gear: (m: Mesh, man: Man) => void;
  /** The arms and what they hold when nothing else is going on; `ride` is 0 standing and 1 at the gallop. */
  rest: (man: Man, p: Pose, ride: number) => void;
  /** The blow. Called with the horse already posed; sets the rider. */
  attack: (man: Man) => ClipDef;
  height: number;
}

function rider(d: RiderDef): Figure {
  // The rider sits in the saddle; the legs are part of the hips, bent along the horse's sides.
  const man = new Man(0.415, -0.03, false);
  const rig = new Rig([...horseBones(), ...man.bones('body'), ...(d.bones ? d.bones(man) : [])]);
  const m = new Mesh(rig);
  horseMesh(m, d.coat, d.dark);
  // Saddle, girth and a saddle cloth in the owner's colour.
  m.team('body').box(0.285, 0.15, 0.36, 0, 0.635, -0.05, TEAM);
  m.on('body').box(0.2, 0.05, 0.25, 0, 0.72, -0.04, C.leather);
  m.fine('body').box(0.262, 0.27, 0.05, 0, 0.56, 0.06, shade(C.leather, 0.8));
  body(m, man, { ...d.look, skirt: false });
  for (const sx of [-1, 1]) {
    m.on('hips').box(0.085, 0.21, 0.098, sx * 0.14, 0.655, 0.03, d.legs, 0, -0.85);
    m.on('hips').box(0.075, 0.2, 0.085, sx * 0.172, 0.5, 0.095, d.legs, 0, 0.12);
    m.on('hips').box(0.085, 0.06, 0.15, sx * 0.172, 0.385, 0.115, d.boots);
  }
  d.gear(m, man);

  /** The rider's seat over a horse pitched by `pitch`: upright against it, a little forward at speed. */
  const sit = (p: Pose, pitch: number, lean: number) => {
    p.turn('chest', lean - pitch * 0.7).turn('head', -lean * 0.6);
  };
  const attack = d.attack(man);
  const clips: Record<string, ClipDef> = {
    idle: {
      secs: 4.2,
      loop: true,
      pose: (t, p) => {
        horseStand(p, t);
        alive(p, t);
        d.rest(man, p, 0);
      },
    },
    walk: {
      secs: 0.5,
      loop: true,
      pose: (t, p) => {
        sit(p, horseGallop(p, t), 0.2);
        d.rest(man, p, 1);
      },
    },
    attack,
    die: {
      secs: 1.1,
      loop: false,
      pose: (t, p) => {
        d.rest(man, p, 0);
        slacken(p, 1 - ease(0, 0.3, t));
        const down = horseFall(p, t);
        // Thrown clear as the horse rolls: onto the back, beside it, arms flung out.
        const off = ease(0.25, 0.75, t);
        p.shift('hips', 0.07 * off, 0.24 * off + 0.05 * sin(PI * off), 0).turn('hips', 0, -HALF * off);
        p.turn('chest', -0.2 * down).turn('head', 0.2 * off);
        p.turn('armR', -0.3 * off, 0, -0.9 * off).turn('armL', -0.2 * off, 0, 0.8 * off);
        p.turn('main', HALF * off);
      },
    },
  };
  return { ...m.done(), rig, baked: bake(rig, clips), two: false, flat: true, height: d.height, kind: 'rider', stride: GALLOP.step / GALLOP.duty, carry: null, tools: {} };
}

/** The rein hand, low in front of the saddle. */
function reins(man: Man, p: Pose): void {
  man.handAt(p, 'L', [0.06, 0.4, 0.17]);
}

function scout(): Figure {
  return rider({
    coat: 0x9a6b3f,
    dark: 0x3d2a1c,
    look: { hair: null, sleeves: 0x8c7355, fore: C.leather },
    legs: 0x5e4630,
    boots: 0x3d2a1c,
    height: 1.38,
    gear: (m, man) => {
      // A pointed cap in the owner's colour over a leather band, and a short cloak.
      m.fine('head').box(0.196, 0.03, 0.19, 0, man.dy + 0.764, man.dz + 0.002, C.leather);
      m.team('head').taper(0.188, 0.182, 0.06, 0.06, 0.12, 0, man.dy + 0.838, man.dz - 0.012, TEAM, 0, -0.18);
      m.team('back').taper(0.27, 0.03, 0.28, 0.03, 0.21, 0, man.dy + 0.44, man.dz - 0.108, shade(TEAM, 0.8), 0, -0.12);
      sword(m, man, 0.3, 0.048);
    },
    rest: (man, p, ride) => {
      // The blade carried upright at the right side; forward and level at the gallop.
      man.handAt(p, 'R', [-0.215, 0.4 + 0.04 * ride, 0.1 + 0.04 * ride]);
      aim(p, 'main', turnOf(p, 'chest', [-0.12, 0.9 - 0.75 * ride, 0.35 + 0.6 * ride]), [0, 1, 0]);
      reins(man, p);
    },
    // A cut down the right side at whoever is on foot beside the horse.
    attack: (man) => ({
      secs: 0.85,
      loop: false,
      strike: 0.35,
      pose: (t, p) => {
        const up = key(t, 0, 0, 0.22, 1, 0.35, 0, 1, 0);
        const hit = key(t, 0, 0, 0.22, 0, 0.35, 1, 0.5, 1, 1, 0);
        horseStand(p, 0.3);
        p.turn('body', -0.03 * up + 0.02 * hit).turn('neck', 0.1 * hit);
        p.turn('chest', -0.08 * up + 0.3 * hit, -0.35 * up + 0.3 * hit, 0.16 * hit);
        p.turn('head', -0.1 * hit, 0.3 * up - 0.5 * hit);
        const at = track(t, [[0, [-0.215, 0.4, 0.1]], [0.22, [-0.24, 0.64, -0.03]], [0.35, [-0.2, 0.43, 0.2]], [0.5, [-0.16, 0.36, 0.18]], [1, [-0.215, 0.4, 0.1]]]);
        const dir = track(t, [[0, [-0.12, 0.9, 0.35]], [0.22, [-0.25, 0.7, -0.65]], [0.35, [-0.3, -0.5, 0.8]], [0.5, [0.1, -0.8, 0.5]], [1, [-0.12, 0.9, 0.35]]]);
        man.handAt(p, 'R', at, [-0.9, -0.2, -0.3]);
        aim(p, 'main', turnOf(p, 'chest', dir), [0, 1, 0]);
        reins(man, p);
      },
    }),
  });
}

function knight(): Figure {
  /** How far behind the fist the butt of the lance is. */
  const BUTT = 0.44;
  return rider({
    coat: 0x4d3d37,
    dark: 0x221b18,
    look: { hair: null, chest: 0xaab1bc, sleeves: 0x9aa1ad, fore: 0x7d8491, belt: 0x4a3524 },
    legs: 0x7a808a,
    boots: 0x4a4d55,
    height: 1.48,
    bones: (man) => [['lance', 'main', ...man.grip('R')]],
    gear: (m, man) => {
      const y = (v: number) => v + man.dy;
      const z = man.dz;
      // A caparison in the owner's colour over chest and quarters, and a plate on the horse's face.
      m.team('body').box(0.292, 0.21, 0.17, 0, 0.555, 0.285, TEAM);
      m.team('body').box(0.305, 0.2, 0.3, 0, 0.605, -0.27, shade(TEAM, 0.86));
      m.fine('hhead').taper(0.07, 0.022, 0.125, 0.022, 0.2, 0, 0.912, 0.563, C.metal, 0, -0.9);
      // The rider: a great helm with a plume, a surcoat over the mail.
      m.on('head').taper(0.2, 0.196, 0.192, 0.188, 0.2, 0, y(0.7), z + 0.004, C.metal);
      m.on('head').taper(0.192, 0.188, 0.12, 0.12, 0.04, 0, y(0.82), z + 0.004, C.metal);
      m.fine('head').box(0.14, 0.022, 0.012, 0, y(0.705), z + 0.103, 0x22252b);
      m.team('head').taper(0.03, 0.05, 0.05, 0.13, 0.13, 0, y(0.9), z - 0.04, TEAM, 0, -0.35);
      m.team('chest').box(0.205, 0.2, 0.192, 0, y(0.455), z, TEAM);
      kiteShield(m, man);
      // The lance, on a bone of its own so that it can slide in the fist, with a pennon near the point.
      const [x, gy, gz] = man.grip('R');
      const len = 1.32;
      m.on('lance').box(0.03, 0.03, len, x, gy, gz + len / 2 - BUTT, C.woodLight);
      m.on('lance').taper(0.05, 0.02, 0.008, 0.008, 0.15, x, gy, gz + len - BUTT + 0.07, C.metal, 0, HALF);
      const g = m.team('lance');
      g.windFn = (vx) => [0, Math.min(1, Math.max(0, (vx - x - 0.015) / 0.22))];
      g.box(0.11, 0.012, 0.1, x + 0.07, gy, gz + len - BUTT - 0.08, TEAM);
      g.box(0.11, 0.012, 0.07, x + 0.18, gy, gz + len - BUTT - 0.08, shade(TEAM, 0.88));
      g.windFn = null;
    },
    rest: (man, p, ride) => {
      // The lance upright, its butt at the stirrup; tipped forward at the gallop.
      man.handAt(p, 'R', [-0.22, 0.38, 0.06]);
      aim(p, 'main', [0.02, 1, 0.08 + 0.42 * ride], [1, 0, 0], 'fwd');
      man.handAt(p, 'L', [0.17, 0.41, 0.13]);
      face(p, 'off', turnOf(p, 'chest', [0.8, 0.08, 0.6]), [0, 1, 0]);
    },
    // The lance comes down and is driven home.
    attack: (man) => ({
      secs: 0.9,
      loop: false,
      strike: 0.33,
      pose: (t, p) => {
        const level = key(t, 0, 0, 0.18, 1, 0.56, 1, 1, 0);
        const back = key(t, 0, 0, 0.2, 1, 0.33, 0, 1, 0);
        const hit = key(t, 0, 0, 0.2, 0, 0.33, 1, 0.5, 1, 1, 0);
        horseStand(p, 0.3);
        p.turn('body', -0.03 * back + 0.03 * hit).turn('neck', 0.12 * level);
        p.turn('chest', -0.05 * back + 0.3 * hit, -0.25 * back + 0.25 * hit);
        p.turn('head', -0.12 * hit);
        man.handAt(p, 'R', [-0.22 + 0.04 * hit, 0.38 + 0.06 * level, 0.06 - 0.09 * back + 0.15 * hit], [-0.9, -0.3, -0.3]);
        const up: V3 = [0.02, 1, 0.08];
        const fwd = turnOf(p, 'chest', [0.14, -0.12, 1]);
        aim(p, 'main', [up[0] + (fwd[0] - up[0]) * level, up[1] + (fwd[1] - up[1]) * level, up[2] + (fwd[2] - up[2]) * level], [1, 0, 0]);
        p.shift('lance', 0, 0, 0.16 * hit);
        man.handAt(p, 'L', [0.17, 0.41, 0.13]);
        face(p, 'off', turnOf(p, 'chest', [0.8, 0.08, 0.6]), [0, 1, 0]);
      },
    }),
  });
}

// ---------------------------------------------------------------- engines

/** A cart wheel on an axle bone: a rim, four spokes that show it turning, a hub. Two of them, either side. */
function wheels(m: Mesh, axle: string, r: number, half: number, y: number, z: number): void {
  for (const sx of [-1, 1]) {
    m.on(axle).cyl(r, r, 0.07, sx * half, y, z, C.wood, 8, 0, HALF);
    m.on(axle).box(0.078, r * 1.9, 0.05, sx * half, y, z, C.woodDark);
    m.on(axle).box(0.078, 0.05, r * 1.9, sx * half, y, z, C.woodDark);
    m.fine(axle).box(0.1, 0.07, 0.07, sx * half, y, z, C.metalDark);
  }
  m.fine(axle).box(half * 2, 0.045, 0.045, 0, y, z, C.woodDark);
}

/** A wreck: the frame drops and tips, the axles go their own ways. */
function wreck(p: Pose, t: number, drop: number): void {
  const k = ease(0, 0.45, t);
  const settle = ease(0.4, 1, t);
  p.shift('frame', 0, -drop * k, 0).turn('frame', 0.1 * k, 0.05 * k, 0.16 * k + 0.05 * settle);
  p.turn('axF', 0.6 * k, 0.5 * k, 0).shift('axF', 0.06 * k, drop * 0.4 * k, 0.1 * k);
  p.turn('axB', -0.4 * k, -0.45 * k, 0).shift('axB', -0.05 * k, drop * 0.4 * k, -0.12 * k);
}

function ram(): Figure {
  const R = 0.16;
  const rig = new Rig([
    ['frame', null, 0, 0.2, 0],
    ['axF', 'frame', 0, R, 0.36],
    ['axB', 'frame', 0, R, -0.36],
    ['roof', 'frame', 0, 0.74, 0],
    // The log hangs from the ridge and swings about it.
    ['log', 'frame', 0, 0.98, 0],
  ]);
  const m = new Mesh(rig);
  m.on('frame').box(0.62, 0.07, 1.1, 0, 0.24, 0, C.woodDark);
  for (const sx of [-1, 1]) {
    m.on('frame').box(0.07, 0.07, 1.16, sx * 0.3, 0.3, 0, C.wood);
    for (const sz of [-1, 1]) m.on('frame').box(0.06, 0.48, 0.06, sx * 0.3, 0.52, sz * 0.5, C.wood);
    // Hide panels along the sides, in the owner's colour.
    m.team('frame').box(0.02, 0.2, 0.84, sx * 0.335, 0.44, 0, shade(TEAM, 0.8));
  }
  wheels(m, 'axF', R, 0.38, R, 0.36);
  wheels(m, 'axB', R, 0.38, R, -0.36);
  m.team('roof').roof(0.86, 0.3, 1.22, 0, 0.74, 0, TEAM);
  m.fine('roof').box(0.05, 0.05, 1.26, 0, 1.0, 0, C.woodDark);
  // The log, its iron head, and the ropes it hangs by.
  m.on('log').cyl(0.085, 0.085, 1.3, 0, 0.5, 0.1, C.woodLight, 7, HALF);
  m.on('log').cyl(0.105, 0.09, 0.17, 0, 0.5, 0.8, C.metalDark, 7, HALF);
  m.on('log').cyl(0.04, 0.105, 0.09, 0, 0.5, 0.92, C.metal, 7, HALF);
  for (const sz of [-0.3, 0.4]) m.fine('log').box(0.02, 0.42, 0.02, 0, 0.78, sz, C.cloth);

  const clips: Record<string, ClipDef> = {
    idle: { secs: 2, loop: true, pose: (t, p) => void p.turn('log', 0.012 * sin(t * TAU)) },
    // One pass is a quarter turn of the wheels: with four spokes that is where the wheel looks the same again.
    walk: {
      secs: 0.37,
      loop: true,
      pose: (t, p) => {
        p.turn('axF', t * HALF).turn('axB', t * HALF);
        p.turn('log', 0.03 * sin(t * TAU));
        p.shift('frame', 0, 0.004 * sin(t * TAU * 2), 0);
      },
    },
    // The crew hauls the log back, lets it go, and it swings on after the blow.
    attack: {
      secs: 1.8,
      loop: false,
      strike: 0.33,
      pose: (t, p) => {
        const swing = key(t, 0, 0, 0.24, 0.52, 0.33, -0.4, 0.46, 0.2, 0.6, -0.12, 0.76, 0.06, 1, 0);
        p.turn('log', swing);
        const jolt = ease(0.3, 0.33, t) * (1 - ease(0.33, 0.55, t));
        p.shift('frame', 0, 0, 0.035 * jolt - 0.012 * ease(0.05, 0.24, t) * (1 - ease(0.24, 0.33, t))).turn('frame', -0.02 * jolt);
      },
    },
    die: {
      secs: 1.0,
      loop: false,
      pose: (t, p) => {
        wreck(p, t, 0.1);
        const k = ease(0.05, 0.6, t);
        p.turn('roof', 0, 0.15 * k, 0.75 * k).shift('roof', 0.3 * k, -0.42 * k, 0);
        p.turn('log', 0.2 * k, 0.12 * k).shift('log', 0, -0.36 * k, 0);
      },
    },
  };
  return { ...m.done(), rig, baked: bake(rig, clips), two: false, flat: true, height: 1.28, kind: 'engine', stride: R * HALF, carry: null, tools: {} };
}

function catapult(): Figure {
  const R = 0.15;
  const rig = new Rig([
    ['frame', null, 0, 0.2, 0],
    ['axF', 'frame', 0, R, 0.34],
    ['axB', 'frame', 0, R, -0.34],
    // The throwing arm turns about its axle at the foot of the uprights; the stone rides in its cup.
    ['arm', 'frame', 0, 0.36, 0.16],
    ['shot', 'arm', 0, 0.42, -0.5],
  ]);
  const m = new Mesh(rig);
  for (const sx of [-1, 1]) {
    m.on('frame').box(0.08, 0.09, 1.02, sx * 0.26, 0.235, 0, C.woodDark);
    m.on('frame').box(0.07, 0.56, 0.08, sx * 0.26, 0.52, 0.2, C.wood);
    // Braces from the uprights back to the frame.
    m.fine('frame').box(0.05, 0.56, 0.05, sx * 0.26, 0.45, -0.02, C.wood, 0, 0.82);
    m.team('frame').box(0.02, 0.13, 0.5, sx * 0.305, 0.3, -0.14, shade(TEAM, 0.85));
  }
  m.on('frame').box(0.6, 0.08, 0.08, 0, 0.235, 0.46, C.woodDark);
  m.on('frame').box(0.6, 0.08, 0.08, 0, 0.235, -0.46, C.woodDark);
  m.on('frame').box(0.6, 0.09, 0.09, 0, 0.8, 0.2, C.wood);
  m.fine('frame').box(0.24, 0.1, 0.05, 0, 0.8, 0.15, C.leather);
  // A winch at the back, and a pennon in the owner's colour on the right upright.
  m.fine('frame').cyl(0.045, 0.045, 0.56, 0, 0.31, -0.36, C.wood, 5, 0, HALF);
  m.on('frame').box(0.02, 0.26, 0.02, -0.26, 0.93, 0.2, C.woodDark);
  m.team('frame').banner(0.26, 0.12, -0.25, 0.98, 0.2, TEAM, 3);
  wheels(m, 'axF', R, 0.36, R, 0.34);
  wheels(m, 'axB', R, 0.36, R, -0.34);
  // The arm lies back, cocked, in the bind pose: axle at the front, cup at the rear.
  m.on('arm').box(0.06, 0.07, 0.74, 0, 0.36, -0.17, C.woodLight);
  m.fine('arm').cyl(0.05, 0.05, 0.5, 0, 0.36, 0.16, C.woodDark, 5, 0, HALF);
  m.on('arm').taper(0.15, 0.15, 0.2, 0.2, 0.05, 0, 0.385, -0.5, C.leather);
  m.on('shot').ball(0.085, 0, 0.47, -0.5, C.rock, 0);

  /** The arm's turn: 0 lying back, cocked; a quarter turn and a little more standing against the bar. */
  const UP = 1.66;
  const clips: Record<string, ClipDef> = {
    idle: { secs: 2, loop: true, pose: () => undefined },
    walk: {
      secs: 0.35,
      loop: true,
      pose: (t, p) => {
        p.turn('axF', t * HALF).turn('axB', t * HALF);
        p.turn('arm', 0.02 + 0.02 * sin(t * TAU * 2));
        p.shift('frame', 0, 0.004 * sin(t * TAU * 2), 0);
      },
    },
    // The arm strains down, flies up against the bar and lets the stone go; then it is winched back and loaded.
    attack: {
      secs: 3.0,
      loop: false,
      strike: 0.3,
      pose: (t, p) => {
        const a = key(t, 0, 0, 0.22, -0.07, 0.3, UP, 0.34, UP - 0.16, 0.39, UP, 0.5, UP, 0.92, 0, 1, 0);
        p.turn('arm', a);
        const jolt = ease(0.27, 0.3, t) * (1 - ease(0.3, 0.5, t));
        p.turn('frame', 0.05 * jolt).shift('frame', 0, 0.02 * jolt, 0.02 * jolt);
        p.size('shot', t >= 0.3 && t < 0.94 ? 0 : 1);
      },
    },
    die: {
      secs: 1.0,
      loop: false,
      pose: (t, p) => {
        wreck(p, t, 0.09);
        p.turn('arm', key(t, 0, 0, 0.25, 0.9, 0.6, 0.3, 0.8, 0.42, 1, 0.36), 0.1 * ease(0, 0.5, t), 0.3 * ease(0.1, 0.6, t));
        // The stone rolls out of the cup and comes to rest beside the wreck.
        const out = ease(0.1, 0.7, t);
        const from = placeOf(p, 'shot', [0, 0.47, -0.5]);
        moveTo(p, 'shot', [from[0] + (0.34 - from[0]) * out, from[1] + (0.085 - from[1]) * out * out + 0.15 * sin(PI * out) * (1 - out), from[2] + (-0.62 - from[2]) * out]);
        p.shift('shot', 0, -0.05 * out, 0);
      },
    },
  };
  return { ...m.done(), rig, baked: bake(rig, clips), two: false, flat: true, height: 1.2, kind: 'engine', stride: R * HALF, carry: null, tools: {} };
}

// ---------------------------------------------------------------- the great beast

/** The Cairnback's coat, the darker hair of its fringe and mane, its horns, its eyes, the moss on its stones. */
const HIDE = 0x54463a;
const HIDE_DARK = 0x382e28;
const HORN = 0xd9cdb0;
const EMBER = 0xf5a623;
const MOSS = 0x64803d;

/** Where the legs of the beast hang from its body (y, z) and how high the joint in the middle is. */
const B_FORE = { y: 0.7, z: 0.26, knee: 0.36 };
const B_HIND = { y: 0.7, z: -0.68, knee: 0.36 };
/** The four legs: bones, side, and when in a bound each one lands (the hind pair, then the fore pair). */
const BEAST_LEGS = [
  { up: 'hl', lo: 'hlo', x: 0.34, at: B_HIND, front: false, phase: 0 },
  { up: 'hr', lo: 'hro', x: -0.34, at: B_HIND, front: false, phase: 0.12 },
  { up: 'fl', lo: 'flo', x: 0.33, at: B_FORE, front: true, phase: 0.5 },
  { up: 'fr', lo: 'fro', x: -0.33, at: B_FORE, front: true, phase: 0.62 },
];
type BeastLeg = (typeof BEAST_LEGS)[number];
/** Its charge: how far a foot travels on the ground, what part of a bound it is down, how high it lifts. */
const BOUND = { step: 0.5, duty: 0.4, lift: 0.14 };
/** It stands with its legs a little bent: the body this far below where straight legs would hold it. */
const SQUAT = 0.05;
/** Lying on its belly, the body is this far down. */
const LIE = 0.39;

/**
 * Put the beast's feet down, each on its own place under the body or where `to` says (model space). Standing, a
 * fore leg folds at the knee, which points forward, and a hind leg at the hock, which points back; with `splay`
 * 1 the joints point out to the sides instead, as they do under a beast that lies on its belly. Set the body first.
 */
function beastFeet(p: Pose, to?: (l: BeastLeg) => V3, splay = 0): void {
  for (const l of BEAST_LEGS) {
    const f = l.front ? 1 : -1;
    const pole = mix3([0, 0, f], [l.x > 0 ? 0.9 : -0.9, 0.45, 0.25 * f], splay);
    reach(p, l.up, l.lo, 0, to ? to(l) : [l.x, 0, l.at.z], turnOf(p, 'body', pole), l.front ? 1 : -1);
  }
}

/** Where a foot lies when the beast is down: the fore legs stretched out ahead, the hind legs drawn up beside the belly. */
const lying = (l: BeastLeg): V3 => (l.front ? [l.x * 1.25, 0, l.at.z + 0.38] : [l.x * 1.5, 0, l.at.z + 0.22]);

/**
 * The Cairnback: a great shaggy beast that carries its head low, with standing stones grown into its back.
 * Lying asleep it is a cairn on a mound, which is what it is taken for until it gets up.
 */
function cairnback(): Figure {
  const defs: BoneDef[] = [
    ['body', null, 0, 0.78, -0.2],
    ['neck', 'body', 0, 0.92, 0.32],
    ['bhead', 'neck', 0, 0.8, 0.64],
    ['jaw', 'bhead', 0, 0.52, 0.72],
    // The eyes are a bone of their own so that a clip can shut them (a size of nothing).
    ['eyes', 'bhead', 0, 0.78, 0.8],
    ['tail', 'body', 0, 0.98, -0.84],
  ];
  for (const l of BEAST_LEGS) defs.push([l.up, 'body', l.x, l.at.y, l.at.z], [l.lo, l.up, l.x, l.at.knee, l.at.z]);
  const rig = new Rig(defs);
  const m = new Mesh(rig);

  // Barrel, the fringe that hangs under it, the hump over the shoulders, the rump.
  m.on('body').taper(0.8, 1.2, 0.92, 1.28, 0.56, 0, 0.8, -0.21, HIDE);
  m.on('body').taper(0.56, 0.96, 0.8, 1.2, 0.14, 0, 0.45, -0.21, HIDE_DARK);
  m.on('body').taper(0.92, 0.8, 0.6, 0.5, 0.34, 0, 1.25, 0.02, HIDE);
  m.on('body').taper(0.9, 0.64, 0.62, 0.4, 0.2, 0, 1.18, -0.59, HIDE);
  // A slab of rock over each shoulder.
  for (const sx of [-1, 1]) m.on('body').box(0.1, 0.36, 0.42, sx * 0.5, 0.98, 0.14, C.stoneDark, 0, 0, -sx * 0.2);
  // Neck and mane.
  m.on('neck').box(0.58, 0.5, 0.44, 0, 0.86, 0.48, HIDE, 0, 0.4);
  m.on('neck').box(0.24, 0.2, 0.5, 0, 1.2, 0.38, HIDE_DARK, 0, 0.55);
  // Head: a blunt skull, a muzzle that points at the ground ahead, a brow of rock.
  m.on('bhead').box(0.5, 0.42, 0.36, 0, 0.72, 0.76, HIDE, 0, 0.5);
  m.on('bhead').taper(0.4, 0.3, 0.3, 0.2, 0.4, 0, 0.58, 0.96, HIDE_DARK, 0, 2.0);
  m.on('bhead').box(0.46, 0.1, 0.3, 0, 0.96, 0.86, C.stoneDark, 0, 0.5);
  m.on('jaw').box(0.3, 0.08, 0.38, 0, 0.4, 0.9, HIDE_DARK, 0, 0.32);
  for (const sx of [-1, 1]) {
    // Horns: out from the skull, then up and forward to a point.
    m.on('bhead').taper(0.13, 0.13, 0.1, 0.1, 0.28, sx * 0.36, 0.93, 0.8, shade(HORN, 0.8), 0, 0, -sx * 1.1);
    m.on('bhead').taper(0.1, 0.1, 0.025, 0.025, 0.32, sx * 0.532, 1.111, 0.898, HORN, 0, 0.7, -sx * 0.3);
    m.on('eyes').plate(0.1, 0.07, sx * 0.256, 0.78, 0.8, EMBER, sx * HALF);
    m.fine('bhead').box(0.1, 0.07, 0.14, sx * 0.3, 0.86, 0.66, HIDE_DARK, 0, 0, -sx * 0.5);
    m.fine('jaw').taper(0.06, 0.06, 0.02, 0.02, 0.16, sx * 0.17, 0.5, 1.0, HORN, 0, 0.3);
  }
  m.on('tail').taper(0.05, 0.05, 0.11, 0.11, 0.42, 0, 0.79, -0.89, HIDE_DARK, 0, 0.26);
  m.fine('tail').box(0.13, 0.15, 0.13, 0, 0.57, -0.95, HIDE_DARK);
  for (const l of BEAST_LEGS) {
    const a = l.at;
    m.on(l.up).taper(0.2, 0.24, 0.27, l.front ? 0.4 : 0.48, a.y - a.knee + 0.12, l.x, (a.y + a.knee) / 2 + 0.04, a.z, HIDE);
    m.on(l.lo).taper(0.19, 0.21, 0.2, 0.23, a.knee - 0.06, l.x, a.knee / 2 + 0.05, a.z, HIDE);
    m.on(l.lo).box(0.25, 0.1, 0.3, l.x, 0.05, a.z + 0.03, HIDE_DARK);
    m.fine(l.lo).box(0.21, 0.05, 0.07, l.x, 0.03, a.z + 0.2, HORN);
  }
  // The stones in its back: the tallest on the hump, two that carry a third across them, two on the rump.
  m.on('body').taper(0.24, 0.17, 0.16, 0.11, 0.6, 0.06, 1.66, 0.02, C.stone, 0, -0.06, 0.07);
  m.on('body').taper(0.18, 0.14, 0.12, 0.1, 0.4, -0.2, 1.5, 0.18, C.stoneLight, 0, 0.12, -0.16);
  m.on('body').taper(0.2, 0.16, 0.13, 0.1, 0.5, 0.22, 1.3, -0.34, C.stoneDark, 0, -0.12, 0.1);
  m.on('body').taper(0.17, 0.15, 0.12, 0.1, 0.42, -0.2, 1.27, -0.4, C.stone, 0, 0, -0.08);
  m.on('body').box(0.64, 0.09, 0.22, 0.01, 1.56, -0.37, C.stoneLight, 0, 0, 0.165);
  m.on('body').taper(0.22, 0.16, 0.15, 0.1, 0.48, 0.02, 1.48, -0.64, C.stone, 0, -0.18, 0);
  m.on('body').taper(0.14, 0.12, 0.09, 0.08, 0.28, -0.24, 1.36, -0.74, C.stoneDark, 0, 0, -0.2);
  // Moss where the stones stand, and rubble between them.
  m.fine('body').box(0.3, 0.03, 0.24, -0.1, 1.432, -0.1, MOSS);
  m.fine('body').box(0.26, 0.03, 0.2, 0.16, 1.292, -0.52, MOSS);
  m.fine('body').box(0.3, 0.03, 0.16, 0.08, 1.62, -0.37, MOSS, 0, 0, 0.165);
  m.fine('body').box(0.13, 0.03, 0.1, 0.08, 1.965, 0, shade(MOSS, 0.85));
  m.fine('body').gem(0.07, 0.3, 1.12, -0.12, C.stone, 0.8);
  m.fine('body').gem(0.06, -0.33, 1.11, -0.18, C.stoneDark, 0.8);
  m.fine('body').gem(0.08, 0.24, 1.31, 0.14, C.stoneLight, 0.7);

  /** Legs, body and head of one bound of its charge at the moment t: the hind pair lands, then the fore pair. */
  const bound = (p: Pose, t: number) => {
    const a = t * TAU;
    // The forehand rises as the hind legs drive and comes down onto the fore legs.
    p.shift('body', 0, -0.11 + 0.02 * cos(a - 0.05 * TAU), 0).turn('body', -0.05 * cos(a - 0.3 * TAU), 0, 0.02 * sin(a));
    beastFeet(p, (l) => {
      let ph = t - l.phase;
      ph -= Math.floor(ph);
      // A foot on the ground goes back at the speed of the ground (`BOUND.step / BOUND.duty` a bound).
      if (ph < BOUND.duty) return [l.x, 0, l.at.z + BOUND.step * (0.5 - ph / BOUND.duty)];
      const k = (ph - BOUND.duty) / (1 - BOUND.duty);
      return [l.x, BOUND.lift * sin(k * PI), l.at.z + BOUND.step * (ease(0, 1, k) - 0.5)];
    });
    p.turn('neck', 0.1 + 0.08 * cos(a - 0.55 * TAU)).turn('bhead', -0.04 - 0.07 * cos(a - 0.55 * TAU));
    p.turn('tail', 0.75 + 0.15 * sin(2 * a), 0, 0.1 * sin(a));
  };

  const clips: Record<string, ClipDef> = {
    // Standing over its lair: it breathes, its head swings slowly from side to side, it snorts, its tail flicks.
    idle: {
      secs: 5,
      loop: true,
      pose: (t, p) => {
        const b = sin(t * TAU);
        const sway = sin(t * TAU + 1.2);
        const snort = ease(0.52, 0.58, t) - ease(0.62, 0.72, t);
        const swish = ease(0.08, 0.14, t) - ease(0.36, 0.42, t);
        p.shift('body', 0.012 * sway, -SQUAT + 0.012 * b, 0).turn('body', 0.01 * b, 0, 0.012 * sway);
        beastFeet(p);
        p.turn('neck', 0.05 * b - 0.16 * snort, 0.2 * sin(t * TAU + 2.2)).turn('bhead', -0.03 * b + 0.1 * snort, 0.12 * sin(t * TAU + 2.2));
        p.turn('jaw', 0.3 * snort);
        p.turn('tail', 0.06, 0, 0.4 * swish * sin(t * TAU * 8));
      },
    },
    walk: { secs: 0.65, loop: true, pose: (t, p) => bound(p, t) },
    // It sits back on its haunches and rears, roaring; comes down with its whole weight; and gathers itself.
    attack: {
      secs: 1.8,
      loop: false,
      strike: 0.44,
      pose: (t, p) => {
        const up = key(t, 0, 0, 0.3, 1, 0.44, 0, 1, 0);
        const down = ease(0.36, 0.44, t) * (1 - ease(0.5, 0.9, t));
        const roar = ease(0.08, 0.24, t) * (1 - ease(0.4, 0.46, t));
        p.shift('body', 0, -SQUAT + 0.1 * up - 0.09 * down, -0.1 * up + 0.14 * down).turn('body', -0.62 * up + 0.1 * down);
        beastFeet(p, (l) => {
          const ground: V3 = [l.x, 0, l.at.z];
          if (!l.front) return ground;
          // The fore feet leave the ground with the body and paw the air, one after the other.
          const paw = 0.09 * sin(t * TAU * 3 + (l.x > 0 ? 0 : PI));
          return mix3(ground, placeOf(p, 'body', [l.x * 1.1, 0.36, l.at.z + 0.14 + paw]), up);
        });
        p.turn('neck', -0.3 * up + 0.5 * down).turn('bhead', -0.25 * up + 0.2 * down);
        p.turn('jaw', 0.55 * roar);
        p.turn('tail', 0.3 + 0.5 * up, 0, 0.3 * sin(t * TAU * 3) * (1 - down));
      },
    },
    // It staggers, its legs go from under it and it comes down on its belly, the head last: a cairn again.
    die: {
      secs: 1.7,
      loop: false,
      pose: (t, p) => {
        const stagger = ease(0, 0.2, t) * (1 - ease(0.3, 0.55, t));
        const fall = ease(0.22, 0.6, t);
        const settle = sin(PI * ease(0.6, 0.85, t));
        const head = ease(0.45, 0.8, t);
        p.shift('body', 0.05 * fall, -SQUAT - (LIE - SQUAT) * fall + 0.03 * settle, 0);
        p.turn('body', 0.06 * stagger, 0.08 * fall, 0.07 * stagger * sin(t * TAU * 3) + 0.14 * fall);
        beastFeet(p, (l) => mix3([l.x, 0, l.at.z], l.front ? [l.x * 1.5, 0, l.at.z + 0.3] : [l.x * 1.7, 0, l.at.z - 0.06], fall), fall);
        p.turn('neck', -0.3 * stagger + 0.04 * head, 0.3 * head).turn('bhead', -0.2 * stagger, 0.1 * head, 0.45 * head);
        p.turn('jaw', 0.45 * stagger + 0.18 * head);
        p.turn('tail', 0.5 * stagger + 0.1 * fall, 0, 0.3 * stagger * sin(t * TAU * 4));
        p.size('eyes', 1 - ease(0.66, 0.8, t));
      },
    },
    // Asleep on its belly, legs folded, head on the ground, eyes shut: only the slow breath gives it away.
    sleep: {
      secs: 6,
      loop: true,
      pose: (t, p) => {
        const b = sin(t * TAU);
        p.shift('body', 0, -LIE + 0.014 * b, 0).turn('body', -0.012 * b);
        beastFeet(p, lying, 1);
        p.turn('neck', -0.05 + 0.015 * b, 0.25).turn('bhead', 0.02, 0.2, 0.12);
        p.turn('tail', 0.12, 0, 0.5);
        p.size('eyes', 0);
      },
    },
    // Waking: the eyes open, the head comes up, the fore legs push it up, then the hind legs; it shakes itself and roars.
    rise: {
      secs: 1.9,
      loop: false,
      pose: (t, p) => {
        const up = ease(0.2, 0.62, t);
        const front = ease(0.18, 0.42, t) * (1 - ease(0.42, 0.68, t));
        const shake = ease(0.6, 0.68, t) * (1 - ease(0.78, 1, t));
        const roar = ease(0.58, 0.7, t) * (1 - ease(0.84, 0.96, t));
        const rest = 1 - ease(0.04, 0.3, t);
        p.shift('body', 0, -LIE + (LIE - SQUAT) * up, 0).turn('body', -0.24 * front, 0, 0.06 * shake * sin(t * TAU * 9));
        const step = ease(0.24, 0.6, t);
        beastFeet(p, (l) => {
          const k = mix3(lying(l), [l.x, 0, l.at.z], step);
          return [k[0], 0.07 * sin(PI * step), k[2]];
        }, 1 - step);
        p.turn('neck', -0.05 * rest - 0.3 * front - 0.28 * roar, 0.25 * rest).turn('bhead', 0.02 * rest - 0.2 * roar, 0.2 * rest, 0.12 * rest);
        p.turn('jaw', 0.55 * roar);
        p.turn('tail', 0.12 + 0.4 * roar, 0, 0.5 * rest + 0.3 * shake * sin(t * TAU * 9));
        p.size('eyes', t < 0.08 ? 0 : 1);
      },
    },
  };
  return { ...m.done(), rig, baked: bake(rig, clips), two: false, flat: true, height: 2.05, kind: 'beast', stride: BOUND.step / BOUND.duty, carry: null, tools: {} };
}

// ---------------------------------------------------------------- the lesser kin

/** Where the short legs of a cairnling hang from its body (y, z) and how high the joint in the middle is. */
const K_FORE = { y: 0.32, z: 0.15, knee: 0.15 };
const K_HIND = { y: 0.32, z: -0.19, knee: 0.15 };
/** The four legs, and when in a trot each one lands: the diagonal pairs together, half a pass apart. */
const KIN_LEGS = [
  { up: 'hl', lo: 'hlo', x: 0.12, at: K_HIND, front: false, phase: 0.5 },
  { up: 'hr', lo: 'hro', x: -0.12, at: K_HIND, front: false, phase: 0 },
  { up: 'fl', lo: 'flo', x: 0.12, at: K_FORE, front: true, phase: 0 },
  { up: 'fr', lo: 'fro', x: -0.12, at: K_FORE, front: true, phase: 0.5 },
];
type KinLeg = (typeof KIN_LEGS)[number];
/**
 * Its trot: how far a foot travels on the ground, what part of a pass it is down, how high it lifts. The legs
 * are short and the creature is quick, so each pair is in the air for longer than it is down: a pass covers
 * `step / duty`, and at its speed it takes about two of them a second, as a horse does.
 */
const TROT = { step: 0.3, duty: 0.42, lift: 0.085 };
/** It stands with its legs a little bent. */
const K_SQUAT = 0.02;

/** Put a cairnling's feet down, each under its hip or where `to` says (model space). Set the body first. */
function kinFeet(p: Pose, to?: (l: KinLeg) => V3): void {
  for (const l of KIN_LEGS) reach(p, l.up, l.lo, 0, to ? to(l) : [l.x, 0, l.at.z], turnOf(p, 'body', [0, 0, l.front ? 1 : -1]), l.front ? 1 : -1);
}

/**
 * A cairnling: one of the lesser kin of the Cairnback, a stocky youngster about the size of a boar, with a head
 * too big for it, stubby horns and tusks, and its first standing stone grown into its back. Its colours and its
 * ember eyes are the great beast's; its size and its single stone tell them apart.
 */
function cairnling(): Figure {
  const defs: BoneDef[] = [
    ['body', null, 0, 0.36, -0.02],
    ['khead', 'body', 0, 0.44, 0.22],
    ['tail', 'body', 0, 0.52, -0.32],
  ];
  for (const l of KIN_LEGS) defs.push([l.up, 'body', l.x, l.at.y, l.at.z], [l.lo, l.up, l.x, l.at.knee, l.at.z]);
  const rig = new Rig(defs);
  const m = new Mesh(rig);

  // Barrel, the fringe under it, a rounded back, the heavy shoulders and the rump.
  m.on('body').taper(0.36, 0.5, 0.34, 0.46, 0.26, 0, 0.38, -0.03, HIDE);
  m.on('body').taper(0.26, 0.36, 0.34, 0.46, 0.06, 0, 0.22, -0.03, HIDE_DARK);
  m.on('body').taper(0.34, 0.44, 0.2, 0.28, 0.09, 0, 0.555, -0.02, HIDE);
  m.on('body').taper(0.38, 0.2, 0.3, 0.16, 0.26, 0, 0.42, 0.17, HIDE);
  m.on('body').taper(0.34, 0.18, 0.28, 0.14, 0.22, 0, 0.41, -0.25, HIDE);
  // Its one stone, leaning a little, moss at its foot and on its top; a mane along the neck, pebbles in the hide.
  m.on('body').taper(0.15, 0.12, 0.09, 0.07, 0.26, 0.01, 0.69, -0.05, C.stoneLight, 0, -0.08, 0.06);
  m.on('body').box(0.22, 0.04, 0.18, -0.01, 0.6, -0.05, MOSS);
  m.fine('body').box(0.08, 0.03, 0.06, 0.018, 0.82, -0.06, shade(MOSS, 0.85), 0, -0.08, 0.06);
  m.fine('body').box(0.08, 0.05, 0.2, 0, 0.6, 0.13, HIDE_DARK, 0, -0.2);
  m.fine('body').gem(0.045, 0.1, 0.59, -0.18, C.stoneDark, 0.8);
  m.fine('body').gem(0.04, -0.1, 0.59, 0.05, C.stone, 0.8);
  // Head: a big blunt skull, a muzzle that points down ahead, a brow of rock, stubby horns, tusks, ember eyes.
  m.on('khead').box(0.3, 0.26, 0.26, 0, 0.45, 0.34, HIDE, 0, 0.25);
  m.on('khead').taper(0.24, 0.2, 0.17, 0.13, 0.16, 0, 0.36, 0.49, HIDE_DARK, 0, 1.9);
  m.on('khead').box(0.21, 0.05, 0.13, 0, 0.59, 0.36, C.stoneDark, 0, 0.25);
  for (const sx of [-1, 1]) {
    m.on('khead').taper(0.075, 0.075, 0.05, 0.05, 0.12, sx * 0.16, 0.58, 0.32, shade(HORN, 0.8), 0, 0, -sx * 0.9);
    m.on('khead').taper(0.05, 0.05, 0.014, 0.014, 0.13, sx * 0.223, 0.668, 0.356, HORN, 0, 0.6, -sx * 0.25);
    m.on('khead').plate(0.075, 0.05, sx * 0.153, 0.47, 0.41, EMBER, sx * HALF);
    m.fine('khead').taper(0.035, 0.035, 0.01, 0.01, 0.09, sx * 0.085, 0.36, 0.57, HORN, 0, -0.4, -sx * 0.25);
    m.fine('khead').box(0.04, 0.08, 0.07, sx * 0.16, 0.56, 0.24, HIDE_DARK, 0, -0.3, -sx * 0.9);
  }
  m.on('tail').taper(0.04, 0.04, 0.07, 0.07, 0.15, 0, 0.45, -0.35, HIDE_DARK, 0, 0.3);
  for (const l of KIN_LEGS) {
    const a = l.at;
    m.on(l.up).taper(0.1, 0.12, 0.13, l.front ? 0.14 : 0.17, 0.2, l.x, 0.235, a.z, HIDE);
    m.on(l.lo).taper(0.085, 0.095, 0.095, 0.105, 0.12, l.x, 0.09, a.z, HIDE);
    m.on(l.lo).box(0.11, 0.05, 0.13, l.x, 0.025, a.z + 0.015, HIDE_DARK);
  }

  const clips: Record<string, ClipDef> = {
    // On guard: it breathes, shifts its weight, looks one way and then the other, flicks its tail.
    idle: {
      secs: 4.4,
      loop: true,
      pose: (t, p) => {
        const b = sin(t * TAU);
        const sway = sin(t * TAU + 0.8);
        const look = ease(0.2, 0.3, t) - ease(0.48, 0.58, t);
        const back = ease(0.68, 0.75, t) - ease(0.86, 0.94, t);
        const sniff = ease(0.6, 0.63, t) - ease(0.65, 0.7, t);
        const swish = ease(0.05, 0.1, t) - ease(0.3, 0.36, t);
        p.shift('body', 0.012 * sway, -K_SQUAT + 0.006 * b, 0).turn('body', 0.012 * b, 0, 0.03 * sway);
        kinFeet(p);
        p.turn('khead', 0.04 * b + 0.15 * sniff, 0.55 * look - 0.4 * back, 0.08 * look - 0.06 * back);
        p.turn('tail', 0.1, 0, 0.4 * swish * sin(t * TAU * 7));
      },
    },
    // A trot: the diagonal pairs land together, the body bobs twice a pass, the big head nods along.
    walk: {
      secs: 0.42,
      loop: true,
      pose: (t, p) => {
        const a = t * TAU;
        p.shift('body', 0, -0.035 + 0.014 * cos(2 * a), 0).turn('body', 0.02 * cos(2 * a), 0, 0.03 * sin(a));
        kinFeet(p, (l) => {
          let ph = t - l.phase;
          ph -= Math.floor(ph);
          // A foot on the ground goes back at the speed of the ground (`TROT.step / TROT.duty` a pass).
          if (ph < TROT.duty) return [l.x, 0, l.at.z + TROT.step * (0.5 - ph / TROT.duty)];
          const k = (ph - TROT.duty) / (1 - TROT.duty);
          return [l.x, TROT.lift * sin(k * PI), l.at.z + TROT.step * (ease(0, 1, k) - 0.5)];
        });
        p.turn('khead', 0.06 + 0.05 * cos(2 * a - 0.6), 0, -0.03 * sin(a));
        p.turn('tail', 0.5 + 0.12 * sin(2 * a), 0, 0.12 * sin(a));
      },
    },
    // It draws back and drops its head, lunges with a step of the fore feet and butts, tossing its horns up.
    attack: {
      secs: 1.0,
      loop: false,
      strike: 0.45,
      pose: (t, p) => {
        const gather = ease(0.04, 0.34, t) * (1 - ease(0.36, 0.45, t));
        const lunge = ease(0.34, 0.45, t) * (1 - ease(0.6, 0.95, t));
        const toss = ease(0.43, 0.52, t) * (1 - ease(0.62, 0.88, t));
        p.shift('body', 0, -K_SQUAT - 0.04 * gather - 0.03 * lunge, -0.07 * gather + 0.13 * lunge);
        p.turn('body', 0.12 * gather + 0.06 * lunge - 0.08 * toss);
        const step = ease(0.33, 0.46, t) * (1 - ease(0.65, 0.95, t));
        const lift = 0.06 * (sin(PI * ease(0.33, 0.46, t)) + sin(PI * ease(0.65, 0.95, t)));
        kinFeet(p, (l) => (l.front ? [l.x, lift, l.at.z + 0.11 * step] : [l.x, 0, l.at.z]));
        p.turn('khead', 0.45 * gather + 0.3 * lunge - 0.6 * toss);
        p.turn('tail', 0.3 * gather + 0.7 * lunge, 0, 0.2 * sin(t * TAU * 3) * lunge);
      },
    },
    // It staggers, its legs give way and it rolls onto its side, the legs drawn up, the head last.
    die: {
      secs: 1.3,
      loop: false,
      pose: (t, p) => {
        const stagger = ease(0, 0.18, t) * (1 - ease(0.26, 0.45, t));
        const fall = ease(0.2, 0.62, t);
        const settle = sin(PI * ease(0.62, 0.82, t));
        const head = ease(0.5, 0.85, t);
        p.shift('body', 0.07 * fall, -K_SQUAT - 0.13 * fall + 0.02 * settle, 0);
        p.turn('body', 0.08 * stagger, 0.12 * fall, 0.1 * stagger * sin(t * TAU * 3) - 1.45 * fall);
        kinFeet(p, (l) => mix3([l.x, 0, l.at.z], placeOf(p, 'body', [l.x, 0.1, l.at.z + (l.front ? 0.12 : -0.1)]), fall));
        p.turn('khead', -0.35 * stagger + 0.15 * head, 0.2 * head, -0.2 * head);
        p.turn('tail', 0.4 * stagger + 0.2 * fall, 0, 0.3 * stagger * sin(t * TAU * 4));
      },
    },
  };
  return { ...m.done(), rig, baked: bake(rig, clips), two: false, flat: true, height: 0.78, kind: 'rider', stride: TROT.step / TROT.duty, carry: null, tools: {} };
}

/** Every unit's figure, by its key in UNITS. */
export function makeFigures(): Record<string, Figure> {
  return {
    villager: villager(),
    militia: militia(),
    spearman: spearman(),
    archer: archer(),
    skirmisher: skirmisher(),
    scout: scout(),
    knight: knight(),
    ram: ram(),
    catapult: catapult(),
    cairnback: cairnback(),
    cairnling: cairnling(),
    oathblade: oathblade(),
    bulwark: bulwark(),
    farshot: farshot(),
    wayseer: wayseer(),
  };
}
