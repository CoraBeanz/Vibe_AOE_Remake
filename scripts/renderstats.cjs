#!/usr/bin/env node
// Counts what the renderer draws: the draw calls and triangles of one bot match, frozen at one tick and looked
// at from three distances. It is for comparing a change to the renderer with what was there before
// (CLAUDE.md, hard rule 9: "Keep it light").
//
// The match is the same every time. `Math.random` is replaced by a seeded generator that starts over when the
// skirmish is put together (the bots' factions are drawn from it), the match is a 4v4 of bots watched as a
// spectator, and it is run ahead to exactly the tick asked for and paused there. Two checkouts with the same
// simulation therefore show the same units in the same places; the `checksum` printed is taken over them, so
// two runs that print the same one looked at the same thing.
//
//   npm run dev                                                    (in another terminal)
//   node scripts/renderstats.cjs                                   (Medium, tick 24000: a late 4v4 on the open map)
//   node scripts/renderstats.cjs low 12000
//   BASE=http://localhost:5174 node scripts/renderstats.cjs high   (another checkout on another port, to compare)
//
// Arguments: quality (low, medium or high; default medium), tick (default 24000),
//            query (default teams=4v4&level=3&seed=7&map=steppe&spectate=1&reveal=1).
// Environment: BASE (default http://localhost:5173; it has to be a dev server, because the seeding looks for
//              the name of `buildSkirmish`, which a production build shortens),
//              SHOTS (a path prefix: also saves a picture of each view).
//
// For each view (`close`, `mid`, and `far`, which is as far as the camera goes) over the busiest spot of the
// map it prints `calls` and `triangles` from `renderer.stats()`, and two times in milliseconds, each the
// median of 60 frames: `draw`, the graphics work of one frame, finished, and `prep`, the rest of the
// renderer's frame. A headless browser renders in software, so `draw` says little about a real graphics chip:
// use it only to compare two checkouts on the same machine, and expect a few milliseconds of noise. Draw calls
// and triangles are exact, apart from the particles in the air at that moment.
//
// Playwright is not a dependency of this repository. Where it is missing:
//   npm install --no-save playwright && npx playwright install chromium

const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:5173';
const SHOTS = process.env.SHOTS || '';
const [quality = 'medium', tick = '24000', query = 'teams=4v4&level=3&seed=7&map=steppe&spectate=1&reveal=1'] = process.argv.slice(2);
const W = 1280;
const H = 720;
/** Camera distances of the views; 0 stands for the furthest the camera goes. */
const VIEWS = [['close', 22], ['mid', 40], ['far', 0]];
/** Milliseconds to let the renderer catch up after the camera has jumped. */
const SETTLE = 2500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (!['low', 'medium', 'high'].includes(quality) || !(Number(tick) > 0)) {
    console.error('usage: node scripts/renderstats.cjs [low|medium|high] [tick] [query]');
    process.exit(2);
  }
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: W, height: H } });
  await ctx.addInitScript((q) => {
    localStorage.setItem('hm.settings', JSON.stringify({ volume: 0, quality: q, edgeScroll: false, scrollSpeed: 1 }));
    let s = 12345;
    let armed = false;
    // The numbers start over at the first call made while the skirmish is being put together, however many
    // the page used up before it (three.js draws one for the name of every object it makes).
    Math.random = () => {
      if (!armed && (new Error().stack || '').includes('buildSkirmish')) { armed = true; s = 12345; }
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      return ((s >>> 8) & 0xffffff) / 0x1000000;
    };
    window.__seeded = () => armed;
  }, quality);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}/?quick=1&${query}`);
  await page.waitForFunction(() => window.__hm && window.__hm.session && window.__hm.driver, null, { timeout: 120000 });
  await page.evaluate(() => { window.__hm.driver.paused = true; });
  // Run ahead in pieces, so that no single call holds the page for minutes.
  for (;;) {
    const left = await page.evaluate((t) => {
      const s = window.__hm.session;
      const n = Math.min(2400, t - s.state.tick);
      if (n > 0) s.fastForward(n);
      return t - s.state.tick;
    }, Number(tick));
    if (left <= 0) break;
  }
  const found = await page.evaluate(() => {
    const s = window.__hm.session;
    const st = s.state;
    const units = st.ents.filter((e) => !e.dead && e.k === 0);
    let sum = 0;
    for (const e of units) sum += e.x * 3 + e.y * 7 + e.hp;
    // The busiest spot: the unit with the most units within twelve tiles of it.
    let best = units[0];
    let most = -1;
    for (const a of units) {
      let n = 0;
      for (const o of units) {
        const dx = o.x - a.x;
        const dy = o.y - a.y;
        if (dx * dx + dy * dy < 144) n++;
      }
      if (n > most) { most = n; best = a; }
    }
    return {
      tick: st.tick, units: units.length, checksum: Math.round(sum * 1000), seeded: window.__seeded(),
      spot: best ? { x: Math.round(best.x), y: Math.round(best.y), units: most } : { x: st.map.w / 2, y: st.map.h / 2, units: 0 },
      maxDist: s.renderer.camera.maxDist, errors: st.rt.errors,
    };
  });
  const out = { quality, base: BASE, tick: found.tick, units: found.units, checksum: found.checksum, seeded: found.seeded, simErrors: found.errors, spot: found.spot, views: {} };
  for (const [name, dist] of VIEWS) {
    await page.evaluate(([x, y, d]) => {
      const cam = window.__hm.session.renderer.camera;
      cam.jump(x, y);
      cam.dist = d;
    }, [found.spot.x, found.spot.y, dist || found.maxDist]);
    await sleep(SETTLE);
    const view = await page.evaluate(() => window.__hm.session.renderer.stats());
    // Times, where the renderer is the three.js one: the graphics work of a frame is over when a pixel can be read back.
    Object.assign(view, await page.evaluate(() => new Promise((done) => {
      const world = window.__hm.session.renderer;
      const gl3 = world.renderer;
      if (!gl3 || typeof gl3.getContext !== 'function') return done({});
      if (!window.__timed) {
        window.__timed = { draw: [], frame: [] };
        const gl = gl3.getContext();
        const px = new Uint8Array(4);
        const render = gl3.render.bind(gl3);
        gl3.render = (scene, camera) => {
          const t0 = performance.now();
          render(scene, camera);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          window.__timed.draw.push(performance.now() - t0);
        };
        const frame = world.frame.bind(world);
        world.frame = (...args) => {
          const t0 = performance.now();
          frame(...args);
          window.__timed.frame.push(performance.now() - t0);
        };
      }
      const t = window.__timed;
      t.draw.length = 0;
      t.frame.length = 0;
      const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
      const wait = () => {
        if (t.frame.length < 60) return setTimeout(wait, 100);
        const d = median(t.draw);
        done({ draw: Math.round(d * 10) / 10, prep: Math.round((median(t.frame) - d) * 10) / 10 });
      };
      wait();
    })));
    out.views[name] = view;
    if (SHOTS) await page.screenshot({ path: `${SHOTS}-${name}.png` });
  }
  await browser.close();

  const n = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : '-');
  console.log(`${quality}, tick ${out.tick}: ${out.units} units, checksum ${out.checksum}, busiest spot ${out.spot.x},${out.spot.y} (${out.spot.units} units within 12 tiles)`);
  console.log('view    calls  triangles  draw ms  prep ms');
  for (const [name] of VIEWS) {
    const v = out.views[name];
    console.log(`${name.padEnd(6)}${n(v.calls).padStart(7)}${n(v.triangles).padStart(11)}${n(v.draw).padStart(9)}${n(v.prep).padStart(9)}`);
  }
  console.log(JSON.stringify(out));
  if (!out.seeded) console.log('warning: the match was not seeded (is BASE a dev server?), so another run may play another match');
  if (out.simErrors) console.log(`warning: the simulation counted ${out.simErrors} errors (state.rt.errors)`);
  for (const e of errors.slice(0, 5)) console.log('page error:', e.slice(0, 300));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
