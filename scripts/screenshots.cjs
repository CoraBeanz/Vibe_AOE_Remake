#!/usr/bin/env node
// Takes the pictures the README shows (docs/images/*.jpg) from real games.
//
// Nothing is staged by hand: the script starts quick skirmishes in a headless
// browser, hands the player's own seat to a Hard bot so that a whole 4v4 is
// played by bots, runs the match ahead, and takes a picture whenever a bigger
// fight than any before is on screen. Run it again after the look of the game
// has changed; every run plays different matches (bot factions are random),
// so look at the results before committing them. The one picture that is not
// of a match is the line-up of the units, which is the game's own figure lab
// (/?lab=figures) drawing every unit's figure once.
//
//   npm run dev                       (in another terminal: the pages come from the dev server)
//   node scripts/screenshots.cjs      (all scenes)
//   node scripts/screenshots.cjs battle maps
//
// Scenes: battle (banner.jpg, battle.jpg, siege.jpg, town.jpg), maps (map-<type>.jpg),
//         screens (skirmish.jpg, lobby.jpg; the lobby needs the game server),
//         keepfall (keepfall.jpg), upgrades (keepfall-upgrades.jpg), beast (lair.jpg, beast.jpg, hunt.jpg),
//         camps (camp.jpg, clearing.jpg),
//         shelter (shelter.jpg),
//         heroes (heroes.jpg, hero-setup.jpg, hero-camp.jpg, hero-battle.jpg), units (units.jpg),
//         sides (colours-own.jpg, colours-sides.jpg: one fight in the players' own colours and by side).
// Environment: BASE (default http://localhost:5173), OUT (default docs/images),
//              SCALE (device pixels per CSS pixel, default 1.5: 1920 x 1080 pictures), SEED (default 7).
//
// Playwright is not a dependency of this repository. Where it is missing:
//   npm install --no-save playwright && npx playwright install chromium
// WebGL in a headless browser needs the two launch flags below; software
// rendering is slow, which does not matter for still pictures.

const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://localhost:5173';
const OUT = path.resolve(process.env.OUT || path.join(__dirname, '..', 'docs', 'images'));
const SCALE = Number(process.env.SCALE || 1.5);
const SEED = process.env.SEED || '7';
const W = 1280;
const H = 720;
/** Milliseconds to let the renderer catch up after the camera or the game has jumped. */
const SETTLE = 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

async function newPage(browser, scale = SCALE, height = H) {
  const ctx = await browser.newContext({ viewport: { width: W, height }, deviceScaleFactor: scale });
  // Pictures are taken at the High quality setting (shadows, ground detail, smoke), without sound.
  await ctx.addInitScript(() => {
    localStorage.setItem('hm.settings', JSON.stringify({ volume: 0, quality: 'high', edgeScroll: false, scrollSpeed: 1 }));
    localStorage.setItem('hm.name', 'You');
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('  page error:', e.message));
  return page;
}

/** A quick skirmish with the player's own seat handed to a Hard bot (the bots run inside the simulation). */
async function openGame(browser, query, scale = SCALE) {
  const page = await newPage(browser, scale);
  await page.goto(`${BASE}/?quick=1&${query}`);
  await page.waitForFunction(() => window.__hm && window.__hm.session && window.__hm.driver.state.tick >= 1, null, { timeout: 120000 });
  await page.evaluate(() => { window.__hm.driver.state.players[0].ai = 3; });
  return page;
}

const ff = (page, ticks) => page.evaluate((n) => window.__hm.session.fastForward(n), ticks);
const minute = (page) => page.evaluate(() => window.__hm.session.state.tick / 1200);

async function look(page, x, y, dist) {
  await page.evaluate(([x, y, d]) => { const r = window.__hm.session.renderer.camera; r.jump(x, y); r.dist = d; }, [x, y, dist]);
  await sleep(SETTLE);
}

/**
 * Show or hide everything that is drawn over the world (top bar, panels, minimap). The alerts in the middle of
 * the screen are left out of every picture: one always arrives in the moment the picture is taken.
 */
async function hud(page, on) {
  await page.evaluate((on) => {
    const h = document.querySelector('.hud');
    // Opacity, not visibility: a part that sets its own visibility (the bar of an age on its way) would stay in the picture.
    if (h) h.style.opacity = on ? '' : '0';
    const a = document.querySelector('.hud .alerts');
    if (a) a.style.visibility = 'hidden';
  }, on);
}

async function snap(page, name, clip) {
  const file = path.join(OUT, `${name}.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: 84, clip });
  log(`  ${path.relative(process.cwd(), file)}`);
}

/**
 * The busiest fight on the map that the player's team is in: the soldier of
 * that team with the most friends and enemies within seven tiles. Returns
 * null when nobody is fighting.
 */
const busiestFight = (page) => page.evaluate(() => {
  const st = window.__hm.session.state;
  if (st.winner !== -1) return { over: true };
  const myTeam = st.players[0].team;
  const teamOf = (e) => st.players[e.owner].team;
  const soldiers = st.ents.filter((e) => !e.dead && e.k === 0 && e.owner >= 0 && e.type !== 'villager');
  const enemyBuildings = st.ents.filter((e) => !e.dead && e.k === 1 && e.owner >= 0 && teamOf(e) !== myTeam && e.type !== 'waystone');
  const best = { field: null, siege: null, mine: null };
  for (const a of soldiers) {
    if (teamOf(a) !== myTeam) continue;
    let friends = 0;
    let enemies = 0;
    let mine = 0;
    for (const o of soldiers) {
      const dx = o.x - a.x;
      const dy = o.y - a.y;
      if (dx * dx + dy * dy >= 49) continue;
      if (teamOf(o) === myTeam) { friends++; if (o.owner === 0) mine++; } else enemies++;
    }
    const size = Math.min(friends, enemies);
    if (size < 8) continue;
    let near = 0;
    for (const b of enemyBuildings) { const dx = b.x - a.x; const dy = b.y - a.y; if (dx * dx + dy * dy < 100) near++; }
    const c = { x: a.x, y: a.y, friends, enemies, mine, near, size };
    const kind = near >= 6 ? 'siege' : near <= 2 ? 'field' : null;
    if (kind && (!best[kind] || size > best[kind].size)) best[kind] = c;
    if (mine >= 8 && (!best.mine || size > best.mine.size)) best.mine = c;
  }
  return { minute: st.tick / 1200, best };
});

/** Select the player's own soldiers around a point, as a drag box would. */
const selectArmyAt = (page, x, y) => page.evaluate(([x, y]) => {
  const s = window.__hm.session;
  const own = s.state.ents.filter((e) => !e.dead && e.k === 0 && e.owner === 0 && e.type !== 'villager' && (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y) < 100);
  s.select(own);
  return own.length;
}, [x, y]);

/** banner.jpg, battle.jpg, siege.jpg and town.jpg: one 4v4 on the open map, from the player's own seat. */
async function sceneBattle(browser) {
  log('battle: a 4v4 on Highgrass Steppe');
  const page = await openGame(browser, `teams=4v4&level=3&seed=${SEED}&map=steppe`);
  // The town, a quarter of an hour in, with the Great Hall selected and the fog of war as a player sees it.
  await ff(page, 15 * 1200);
  const town = await page.evaluate(() => {
    const s = window.__hm.session;
    const b = s.state.ents.filter((e) => !e.dead && e.k === 1 && e.owner === 0);
    const hall = b.find((e) => e.type === 'hall' && e.built);
    if (hall) s.select([hall]);
    return b.length ? { x: b.reduce((a, e) => a + e.x, 0) / b.length, y: b.reduce((a, e) => a + e.y, 0) / b.length } : null;
  });
  if (town) {
    await hud(page, true);
    await look(page, town.x, town.y, 40);
    await snap(page, 'town');
  }
  // From here on the whole map is shown, so that a fight is visible wherever it breaks out.
  await page.evaluate(() => { const s = window.__hm.session; s.state.config.reveal = true; s.select([]); });
  const top = { field: 0, siege: 0, mine: 0 };
  for (let i = 0; i < 400; i++) {
    await ff(page, 200);
    const f = await busiestFight(page);
    if (f.over || f.minute > 60) break;
    const b = f.best;
    // Each picture is taken again whenever a clearly bigger fight of its kind is found.
    if (b.field && b.field.size >= top.field * 1.15) {
      top.field = b.field.size;
      log(`  minute ${f.minute.toFixed(1)}: a field battle of ${b.field.friends} against ${b.field.enemies}`);
      await hud(page, false);
      await look(page, b.field.x, b.field.y, 31);
      await snap(page, 'banner', { x: 0, y: 95, width: W, height: 540 });
    }
    if (b.siege && b.siege.size >= top.siege * 1.15) {
      top.siege = b.siege.size;
      log(`  minute ${f.minute.toFixed(1)}: ${b.siege.friends} against ${b.siege.enemies} among ${b.siege.near} enemy buildings`);
      await hud(page, false);
      await look(page, b.siege.x, b.siege.y, 34);
      await snap(page, 'siege');
    }
    if (b.mine && b.mine.size >= top.mine * 1.15) {
      top.mine = b.mine.size;
      const n = await selectArmyAt(page, b.mine.x, b.mine.y);
      log(`  minute ${f.minute.toFixed(1)}: ${n} of the player's own soldiers in a fight of ${b.mine.friends} against ${b.mine.enemies}`);
      await hud(page, true);
      await look(page, b.mine.x, b.mine.y, 29);
      await snap(page, 'battle');
      await page.evaluate(() => window.__hm.session.select([]));
    }
  }
  await page.context().close();
}

/** map-<type>.jpg: the land between the player's town and the middle of each map type, ten minutes in. */
async function sceneMaps(browser) {
  for (const map of ['steppe', 'gloamwood', 'marchwood']) {
    log(`maps: ${map}`);
    // Shown three in a row, so these are taken at one device pixel per CSS pixel at most.
    const page = await openGame(browser, `teams=4v4&level=3&seed=${SEED}&map=${map}&reveal=1`, Math.min(SCALE, 1));
    await ff(page, 10 * 1200);
    const at = await page.evaluate(() => {
      const st = window.__hm.session.state;
      const s = st.map.starts[0];
      return { x: s.x + (st.map.w / 2 - s.x) * 0.3, y: s.y + (st.map.h / 2 - s.y) * 0.3 };
    });
    await hud(page, false);
    await look(page, at.x, at.y, 72);
    await snap(page, `map-${map}`, { x: 160, y: 0, width: 960, height: H });
    await page.context().close();
  }
}

/** skirmish.jpg and lobby.jpg: the two screens a match is set up on. */
async function sceneScreens(browser) {
  log('screens: skirmish setup and the multiplayer lobby');
  const page = await newPage(browser);
  await page.goto(`${BASE}/`);
  await page.click('text=Skirmish');
  await sleep(800);
  await snap(page, 'skirmish');
  await page.goto(`${BASE}/`);
  await page.click('text=Multiplayer');
  try {
    await page.waitForSelector('.lobby-entry-panel', { timeout: 15000 });
    await page.fill('.lobby-entry-panel input[type=text] >> nth=0', 'You');
    await page.click('button:has-text("Create room")');
    await page.waitForSelector('.lobby-room', { timeout: 15000 });
    // A full room: bots in the other seven seats.
    await page.click('button:has-text("Fill with bots")');
    await sleep(1200);
    await snap(page, 'lobby');
  } catch (err) {
    log('  no lobby picture: the game server did not answer (npm run dev starts it).', String(err.message || err).split('\n')[0]);
  }
  await page.context().close();
}

/**
 * The busiest fight around a keep that the player's team is in: the keep with
 * the most soldiers of both sides within nine tiles. `best` is null when no
 * keep is fought over.
 */
const keepFight = (page) => page.evaluate(() => {
  const st = window.__hm.session.state;
  if (st.winner !== -1) return { over: true };
  const myTeam = st.players[0].team;
  const teamOf = (e) => st.players[e.owner].team;
  const soldiers = st.ents.filter((e) => !e.dead && e.k === 0 && e.owner >= 0);
  let best = null;
  for (const k of st.ents) {
    if (k.dead || k.k !== 1 || k.type !== 'keep' || k.owner < 0) continue;
    let friends = 0;
    let enemies = 0;
    for (const o of soldiers) {
      const dx = o.x - k.x;
      const dy = o.y - k.y;
      if (dx * dx + dy * dy >= 81) continue;
      if (teamOf(o) === myTeam) friends++; else enemies++;
    }
    const size = Math.min(friends, enemies);
    if (size >= 8 && (!best || size > best.size)) best = { x: k.x, y: k.y, friends, enemies, size, own: teamOf(k) === myTeam };
  }
  return { minute: st.tick / 1200, best };
});

/**
 * keepfall.jpg: a 4v4 of the battle mode, at the biggest fight over a keep.
 * The player's own keep stays selected, so the picture has the mode's top bar
 * and the muster card as well as the fight.
 */
async function sceneKeepfall(browser) {
  log('keepfall: a 4v4 of the battle mode on Highgrass Steppe');
  const page = await openGame(browser, `mode=keepfall&teams=4v4&level=3&seed=${SEED}&map=steppe`);
  // The whole map is shown, so that a siege is visible wherever it happens.
  await page.evaluate(() => { window.__hm.session.state.config.reveal = true; });
  let top = 0;
  for (let i = 0; i < 300; i++) {
    await ff(page, 200);
    const f = await keepFight(page);
    if (f.over || f.minute > 50) break;
    // Taken again whenever a clearly bigger fight over a keep is found.
    if (!f.best || f.best.size < top * 1.15) continue;
    const mine = await page.evaluate(() => {
      const s = window.__hm.session;
      const keep = s.state.ents.find((e) => !e.dead && e.k === 1 && e.owner === 0 && e.type === 'keep' && e.built);
      if (keep) s.select([keep]);
      return !!keep;
    });
    if (!mine) {
      log(`  minute ${f.minute.toFixed(1)}: the player has no keep left, so the last picture stands.`);
      break;
    }
    top = f.best.size;
    log(`  minute ${f.minute.toFixed(1)}: ${f.best.friends} against ${f.best.enemies} at ${f.best.own ? 'a keep of the player\'s team' : 'an enemy keep'}`);
    // A little south of the keep, which lifts it clear of the panels along the bottom.
    await hud(page, true);
    await look(page, f.best.x, f.best.y + 2, 36);
    await snap(page, 'keepfall');
  }
  if (!top) log('  no keepfall picture: no keep was fought over.');
  await page.context().close();
}

/**
 * lair.jpg and beast.jpg: the great beast in a 4v4 that bots play, with the
 * whole map shown. The first is its lair while it sleeps, close up. The second
 * is taken just after it has woken, with the beast selected as a click on it
 * would, so that the picture has its chip in the top bar, its panel and the
 * ring on the minimap.
 */
async function sceneBeast(browser) {
  log('beast: the lair at the middle of a 4v4 on Highgrass Steppe');
  const page = await openGame(browser, `teams=4v4&level=3&seed=${SEED}&map=steppe&reveal=1`);
  const lair = await page.evaluate(() => {
    const b = window.__hm.session.state.beast;
    return b.on ? { x: b.x, y: b.y, hx: b.hx, hy: b.hy, due: b.due } : null;
  });
  if (!lair) {
    log('  no pictures: this match has no great beast.');
    await page.context().close();
    return;
  }
  // Asleep: half way to the minute it wakes, from close by.
  await ff(page, Math.round(lair.due / 2));
  await hud(page, false);
  await look(page, (lair.x + lair.hx) / 2, (lair.y + lair.hy) / 2 + 1, 17);
  await snap(page, 'lair');
  // Awake: run to the tick it wakes and a little past, then give the picture the seconds it takes to get up.
  const tick = await page.evaluate(() => window.__hm.session.state.tick);
  await ff(page, lair.due - tick + 40);
  const awake = await page.evaluate(() => {
    const s = window.__hm.session;
    const e = s.state.rt.byId.get(s.state.beast.id);
    if (!e || e.dead || s.state.beast.due > 0) return false;
    s.select([e]);
    return true;
  });
  if (awake) {
    await hud(page, true);
    // A little south of the ring's middle, which lifts the ring clear of the panels along the bottom.
    await look(page, lair.x, lair.y + 3.2, 30);
    await snap(page, 'beast');
    // A hunt: on in steps of five seconds until a team of bots is well into its fight with the beast.
    const whole = await page.evaluate(() => {
      const s = window.__hm.session;
      s.select([]);
      return s.state.rt.byId.get(s.state.beast.id).hp;
    });
    let fight = null;
    for (let i = 0; i < 240 && !fight; i++) {
      await ff(page, 100);
      fight = await page.evaluate((whole) => {
        const st = window.__hm.session.state;
        if (st.winner !== -1) return { over: true };
        const e = st.beast.id ? st.rt.byId.get(st.beast.id) : null;
        return e && st.beast.hurt > 0 && e.hp < whole * 0.8 && e.hp > whole * 0.3 ? { x: e.x, y: e.y } : null;
      }, whole);
    }
    if (fight && !fight.over) {
      log(`  a hunt at minute ${(await minute(page)).toFixed(1)}`);
      await look(page, (fight.x + lair.x) / 2, (fight.y + lair.y) / 2 + 2.4, 24);
      await snap(page, 'hunt');
    } else {
      log('  no picture of a hunt: no team of bots went for the beast within twenty minutes of its waking.');
    }
  } else {
    log('  no picture of the beast awake: it was not in its lair when it should have woken.');
  }
  await page.context().close();
}

/**
 * camp.jpg and clearing.jpg: the guarded camp beside the player's own base in
 * a 4v4 that bots play, with the whole map shown (a camp lies in the dark until
 * somebody has been there). The first is the camp at rest, close up, a few
 * minutes in. The second is taken while the bot in the player's seat fights it, with
 * one of the guards selected as a click on it would, so that the picture has
 * the camp's chip in the top bar, the guard's panel and the rings on the minimap.
 */
async function sceneCamps(browser) {
  log('camps: the camp beside the player\'s base in a 4v4 on Highgrass Steppe');
  const page = await openGame(browser, `teams=4v4&level=3&seed=${SEED}&map=steppe&reveal=1`);
  const camp = await page.evaluate(() => {
    const c = window.__hm.session.state.camps.find((c) => c.home === 0);
    return c ? { x: c.x, y: c.y } : null;
  });
  if (!camp) {
    log('  no pictures: this match has no guarded camps.');
    await page.context().close();
    return;
  }
  // At rest: three minutes in, from close by.
  await ff(page, 3 * 1200);
  await hud(page, false);
  await look(page, camp.x, camp.y + 1, 15);
  await snap(page, 'camp');
  // The clearing: on in steps of two seconds until the bot's party is well into its fight with the guards.
  let fight = null;
  for (let i = 0; i < 900 && !fight; i++) {
    await ff(page, 40);
    fight = await page.evaluate(() => {
      const st = window.__hm.session.state;
      if (st.winner !== -1) return { over: true };
      const c = st.camps.find((c) => c.home === 0);
      if (!c || c.hurt === 0) return null;
      const guards = c.ids.filter((id) => id !== 0).map((id) => st.rt.byId.get(id)).filter((g) => g && !g.dead);
      // (All three still up, one of them well wounded, and a real party inside the ring.)
      const inside = st.ents.filter((e) => !e.dead && e.k === 0 && e.owner === 0 && (e.x - c.x) * (e.x - c.x) + (e.y - c.y) * (e.y - c.y) < 36).length;
      if (guards.length < 3 || inside < 6 || !guards.some((g) => g.hp < 80)) return null;
      const g = guards.reduce((a, b) => (a.hp < b.hp ? a : b));
      window.__hm.session.select([g]);
      return { x: c.x, y: c.y };
    });
  }
  if (fight && !fight.over) {
    log(`  a clearing at minute ${(await minute(page)).toFixed(1)}`);
    await hud(page, true);
    await look(page, fight.x, fight.y + 2.2, 19);
    await snap(page, 'clearing');
  } else {
    log('  no picture of a clearing: the bot in the player\'s seat did not go for its camp within half an hour.');
  }
  await page.context().close();
}

/**
 * keepfall-upgrades.jpg: the Forge and the Guildhall behind the player's keep in a 2v2 of the battle mode, a
 * little after the Banner Age has come. Up to there a bot plays the seat, as in every scene; then the seat is
 * a person's, and the player's part is one key: U, which selects the next of the two buildings that stands
 * idle with something to research. So the picture has that building's card of upgrades and the button in the
 * top bar that counts the upgrades waiting.
 */
async function sceneUpgrades(browser) {
  log('upgrades: the Forge and the Guildhall of a Keepfall 2v2 on Highgrass Steppe');
  const page = await openGame(browser, `mode=keepfall&teams=2v2&level=3&seed=${SEED}&map=steppe`);
  const state = () => page.evaluate(() => {
    const s = window.__hm.session;
    const st = s.state;
    const mine = st.ents.filter((e) => !e.dead && e.k === 1 && e.owner === 0 && e.built);
    const works = mine.filter((e) => e.type === 'forge' || e.type === 'guildhall');
    const keep = mine.find((e) => e.type === 'keep');
    return {
      over: st.winner !== -1 || st.players[0].defeated || !keep || works.length < 2,
      age: st.players[0].age,
      waiting: s.waitingResearch(),
      idle: s.idleWorks().length,
      busy: works.filter((e) => e.q.length > 0).length,
      keep: keep ? { x: keep.x, y: keep.y } : null,
      works: works.map((e) => ({ type: e.type, x: e.x, y: e.y })),
    };
  });
  // On in steps of five seconds until the Banner Age has come to the player: the Forge has nothing before it.
  let at = await state();
  for (let i = 0; i < 400 && !at.over && at.age < 1; i++) {
    await ff(page, 100);
    at = await state();
  }
  if (at.over || at.age < 1) {
    log('  no picture: the player never reached the Banner Age.');
    await page.context().close();
    return;
  }
  // The seat is a person's from here, and what the bot had its two buildings at runs out.
  await page.evaluate(() => { window.__hm.session.state.players[0].ai = 0; });
  for (let i = 0; i < 60 && !at.over && at.busy > 0; i++) {
    await ff(page, 40);
    at = await state();
  }
  if (at.over || at.idle < 1) {
    log('  no picture: neither building stood idle with something to research.');
    await page.context().close();
    return;
  }
  log(`  minute ${(await minute(page)).toFixed(1)}: ${at.idle} of the two buildings idle, ${at.waiting} upgrades to choose from`);
  await hud(page, true);
  // The keep and both buildings in the picture, a little south of their middle to clear the panels along the bottom.
  const xs = at.works.map((w) => w.x).concat(at.keep.x);
  const ys = at.works.map((w) => w.y).concat(at.keep.y);
  await look(page, xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length + 2, 26);
  // The pointer off the top bar, or its tooltip is in the picture.
  await page.mouse.move(W / 2, H / 2);
  await page.keyboard.press('KeyU');
  await sleep(600);
  const sel = await page.evaluate(() => window.__hm.session.selected().map((e) => e.type));
  log(`  selected with U: ${sel.join(', ') || 'nothing'}`);
  await snap(page, 'keepfall-upgrades');
  await page.context().close();
}

/**
 * shelter.jpg: a raid on the player's town, met from inside the Great Hall. Bots do not shelter their people, so
 * this is the one picture for which the script plays the player's part. A bot plays the seat until enemy
 * soldiers come at the player's Great Hall; then the script takes the seat back, selects the hall and presses Z
 * (Sound the alarm), as a player would, and takes the picture once villagers are inside and the arrows fly.
 */
async function sceneShelter(browser) {
  log('shelter: a raid on the player\'s Great Hall in a 2v2 on Highgrass Steppe');
  const page = await openGame(browser, `teams=2v2&level=3&seed=${SEED}&map=steppe`);
  // On in steps of five seconds until a raid is at the hall: a handful of soldiers, and villagers to call in.
  let raid = null;
  for (let i = 0; i < 720 && !raid; i++) {
    await ff(page, 100);
    raid = await page.evaluate(() => {
      const st = window.__hm.session.state;
      if (st.winner !== -1 || st.players[0].defeated) return { over: true };
      const myTeam = st.players[0].team;
      const units = st.ents.filter((e) => !e.dead && e.k === 0 && e.owner >= 0);
      for (const h of st.ents) {
        if (h.dead || h.k !== 1 || h.owner !== 0 || h.type !== 'hall' || !h.built) continue;
        const within = (e, r) => (e.x - h.x) * (e.x - h.x) + (e.y - h.y) * (e.y - h.y) < r * r;
        const foes = units.filter((e) => st.players[e.owner].team !== myTeam && e.type !== 'villager' && within(e, 8));
        const vils = units.filter((e) => e.owner === 0 && e.type === 'villager' && within(e, 16)).length;
        if (foes.length < 4 || foes.length > 16 || vils < 8) continue;
        // (The middle of the raiders, so that the picture can hold them and the hall.)
        const fx = foes.reduce((a, e) => a + e.x, 0) / foes.length;
        const fy = foes.reduce((a, e) => a + e.y, 0) / foes.length;
        return { id: h.id, x: h.x, y: h.y, fx, fy, foes: foes.length, vils };
      }
      return null;
    });
  }
  if (!raid || raid.over) {
    log('  no picture: nobody raided the player\'s Great Hall within the hour.');
    await page.context().close();
    return;
  }
  log(`  minute ${(await minute(page)).toFixed(1)}: ${raid.foes} raiders at the hall, ${raid.vils} villagers near it`);
  // The player's part: the seat is a person's again, the hall is selected, and Z sounds the alarm.
  await page.evaluate((id) => {
    const s = window.__hm.session;
    s.state.players[0].ai = 0;
    s.select([s.state.rt.byId.get(id)]);
  }, raid.id);
  await hud(page, true);
  await look(page, raid.x * 0.6 + raid.fx * 0.4, raid.y * 0.6 + raid.fy * 0.4 + 1, 25);
  await page.keyboard.press('KeyZ');
  // The picture: as many inside as are going to be, and a volley in the air.
  let seen = { inside: 0, arrows: 0 };
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    seen = await page.evaluate((id) => {
      const st = window.__hm.session.state;
      const h = st.rt.byId.get(id);
      if (!h || h.dead) return { inside: -1, arrows: 0 };
      const coming = st.ents.filter((e) => !e.dead && e.owner === 0 && e.order && e.order.t === 'garrison').length;
      return { inside: h.gar.length, coming, arrows: st.projs.filter((p) => p.srcId === id).length };
    }, raid.id);
    if (seen.inside < 0 || (seen.inside >= 5 && seen.coming === 0 && seen.arrows >= 5)) break;
  }
  if (seen.inside >= 5) {
    log(`  ${seen.inside} inside, ${seen.arrows} arrows in the air`);
    await snap(page, 'shelter');
  } else {
    log('  no picture: the hall fell, or too few villagers reached it.');
  }
  await page.context().close();
}

/**
 * heroes.jpg, hero-setup.jpg, hero-camp.jpg and hero-battle.jpg: the optional heroes.
 * The first is the figure lab again: a militiaman, for the size, beside the four heroes. The second is the
 * skirmish setup with Heroes ticked. The other two are of one 4v4 with heroes, from the player's own seat with
 * the whole map shown (as the camps' pictures are), and with the hero selected as a click on it or the key left
 * of 1 would: the bot in the player's seat clearing the camp beside its base with its hero, which is where a
 * hero earns its first level, and the biggest fight the hero stands in during the first 36 minutes.
 */
async function sceneHeroes(browser) {
  log('heroes: the four classes, the setup screen, and a 4v4 with heroes on Highgrass Steppe');
  let page = await newPage(browser);
  await page.goto(`${BASE}/?lab=figures&parade=5&unit=militia,oathblade,bulwark,farshot,wayseer&clip=idle&u=0.15&px=300&yaw=0.5&tilt=0.8&lift=0.9`);
  await page.waitForFunction(() => window.__lab, null, { timeout: 120000 });
  await sleep(SETTLE);
  const file = path.join(OUT, 'heroes.jpg');
  await page.locator('canvas').screenshot({ path: file, type: 'jpeg', quality: 84 });
  log(`  ${path.relative(process.cwd(), file)}`);
  await page.context().close();

  // The setup screen is taller with heroes: every seat has a class, and the player's own is described.
  page = await newPage(browser, SCALE, 840);
  await page.goto(`${BASE}/`);
  await page.click('text=Skirmish');
  await sleep(800);
  await page.locator('label', { hasText: 'Heroes' }).locator('input[type=checkbox]').first().check();
  await sleep(800);
  await snap(page, 'hero-setup');
  await page.context().close();

  page = await openGame(browser, `teams=4v4&level=3&seed=${SEED}&map=steppe&heroes=1&reveal=1`);
  // The clearing: on in steps of two seconds until the hero and its party are well into their fight with the guards.
  let fight = null;
  for (let i = 0; i < 900 && !fight; i++) {
    await ff(page, 40);
    fight = await page.evaluate(() => {
      const s = window.__hm.session;
      const st = s.state;
      if (st.winner !== -1) return { over: true };
      const c = st.camps.find((c) => c.home === 0);
      const h = st.players[0].hero;
      const hero = h && h.id ? st.rt.byId.get(h.id) : null;
      if (!c || c.hurt === 0 || !hero || hero.dead) return null;
      const d2 = (e) => (e.x - c.x) * (e.x - c.x) + (e.y - c.y) * (e.y - c.y);
      const guards = c.ids.filter((id) => id !== 0).map((id) => st.rt.byId.get(id)).filter((g) => g && !g.dead);
      // (The hero inside the ring with some of its soldiers, a guard well wounded, and at least two guards still up.)
      const inside = st.ents.filter((e) => !e.dead && e.k === 0 && e.owner === 0 && d2(e) < 36).length;
      if (d2(hero) > 30 || guards.length < 2 || inside < 3 || !guards.some((g) => g.hp < 70)) return null;
      s.select([hero]);
      // The view is on the ground between the den and the hero, so that both are in the picture.
      return { x: (c.x + hero.x) / 2, y: (c.y + hero.y) / 2, level: h.level };
    });
  }
  if (fight && !fight.over) {
    log(`  the hero (level ${fight.level}) at its camp at minute ${(await minute(page)).toFixed(1)}`);
    await hud(page, true);
    // (A little further off than the camps' own picture, and the view a little south of the middle: the hero's plate
    // stands over its head, and the top bar would cover it.)
    await look(page, fight.x, fight.y + 0.4, 19);
    await snap(page, 'hero-camp');
  } else {
    log('  no picture of the hero at its camp: the bot in the player\'s seat did not go for it with its hero within half an hour.');
  }
  // The battle: taken again whenever the hero stands in a clearly bigger fight than any before.
  let top = 0;
  for (let i = 0; i < 1200; i++) {
    await ff(page, 40);
    const f = await page.evaluate(() => {
      const st = window.__hm.session.state;
      if (st.winner !== -1) return { over: true };
      const h = st.players[0].hero;
      const hero = h && h.id ? st.rt.byId.get(h.id) : null;
      if (!hero || hero.dead) return { minute: st.tick / 1200, size: 0 };
      const myTeam = st.players[0].team;
      let friends = 0;
      let enemies = 0;
      for (const o of st.ents) {
        if (o.dead || o.k !== 0 || o.owner < 0 || o.type === 'villager') continue;
        const dx = o.x - hero.x;
        const dy = o.y - hero.y;
        if (dx * dx + dy * dy >= 49) continue;
        if (st.players[o.owner].team === myTeam) friends++; else enemies++;
      }
      return { minute: st.tick / 1200, x: hero.x, y: hero.y, id: hero.id, level: h.level, friends, enemies, size: Math.min(friends, enemies) };
    });
    if (f.over || f.minute > 36) break;
    if (f.size < 8 || f.size < top * 1.2) continue;
    top = f.size;
    log(`  minute ${f.minute.toFixed(1)}: the hero (level ${f.level}) in a fight of ${f.friends} against ${f.enemies}`);
    await page.evaluate((id) => { const s = window.__hm.session; const e = s.state.rt.byId.get(id); if (e && !e.dead) s.select([e]); }, f.id);
    await hud(page, true);
    await look(page, f.x, f.y + 0.3, 24);
    await snap(page, 'hero-battle');
  }
  if (top === 0) log('  no picture of the hero in a battle: it stood in no fight of eight a side within 36 minutes.');
  await page.context().close();
}

/** units.jpg: every unit's figure once, standing ready, as the figure lab draws them. */
async function sceneUnits(browser) {
  log('units: the line-up of the figure lab');
  const page = await newPage(browser);
  // Five to a row: the people on foot, then the riders and the engines. 270 pixels a row fits the page's width.
  await page.goto(`${BASE}/?lab=figures&parade=5&clip=idle&u=0.15&px=270&yaw=0.5&tilt=0.8`);
  await page.waitForFunction(() => window.__lab, null, { timeout: 120000 });
  await sleep(SETTLE);
  const file = path.join(OUT, 'units.jpg');
  await page.locator('canvas').screenshot({ path: file, type: 'jpeg', quality: 84 });
  log(`  ${path.relative(process.cwd(), file)}`);
  await page.context().close();
}

/**
 * colours-own.jpg and colours-sides.jpg: one moment of a 4v4 painted both ways, every player in their own colour
 * and by side. The moment is the biggest fight the player's own soldiers, their allies' and the enemy's are all in.
 */
async function sceneSides(browser) {
  log('sides: one fight of a 4v4 in the players\' own colours and by side');
  const page = await openGame(browser, `teams=4v4&level=3&seed=${SEED}&map=steppe`, Math.min(SCALE, 1));
  const paint = async (bySide) => {
    await page.evaluate((on) => window.__hm.session.setSideColors(on), bySide);
    await hud(page, true); // the line that says what was switched is an alert, and those stay out of the pictures
    await sleep(800);
  };
  await ff(page, 10 * 1200);
  let top = 0;
  for (let i = 0; i < 300; i++) {
    await ff(page, 200);
    const f = await page.evaluate(() => {
      const st = window.__hm.session.state;
      if (st.winner !== -1) return { over: true };
      const myTeam = st.players[0].team;
      const soldiers = st.ents.filter((e) => !e.dead && e.k === 0 && e.owner >= 0 && e.type !== 'villager');
      let best = null;
      for (const a of soldiers) {
        if (a.owner !== 0) continue;
        let mine = 0;
        let allies = 0;
        let enemies = 0;
        for (const o of soldiers) {
          const dx = o.x - a.x;
          const dy = o.y - a.y;
          if (dx * dx + dy * dy >= 64) continue;
          if (o.owner === 0) mine++;
          else if (st.players[o.owner].team === myTeam) allies++;
          else enemies++;
        }
        const size = Math.min(mine, allies, enemies);
        if (size >= 6 && (!best || size > best.size)) best = { x: a.x, y: a.y, mine, allies, enemies, size };
      }
      // A fight in an enemy's town counts double: there the picture has the enemies' buildings in it as well.
      if (best) {
        let town = 0;
        for (const b of st.ents) {
          if (b.dead || b.k !== 1 || b.owner < 0 || st.players[b.owner].team === myTeam) continue;
          const dx = b.x - best.x;
          const dy = b.y - best.y;
          if (dx * dx + dy * dy < 100) town++;
        }
        best.town = town;
        if (town >= 4) best.size *= 2;
      }
      return { minute: st.tick / 1200, best };
    });
    if (f.over || f.minute > 45) break;
    if (!f.best || f.best.size < top * 1.25) continue;
    top = f.best.size;
    log(`  minute ${f.minute.toFixed(1)}: ${f.best.mine} of the player's soldiers and ${f.best.allies} of their allies' against ${f.best.enemies}, ${f.best.town} enemy buildings near`);
    // The clock stands still for the pair, so that both pictures are the same moment. (A pause would write so on the screen.)
    const speed = await page.evaluate(() => { const d = window.__hm.driver; const was = d.speed; d.speed = 0; return was; });
    await paint(false);
    await look(page, f.best.x, f.best.y, 32);
    await snap(page, 'colours-own');
    await paint(true);
    await snap(page, 'colours-sides');
    await paint(false);
    await page.evaluate((was) => { window.__hm.driver.speed = was; }, speed);
  }
  await page.context().close();
}

const SCENES = {
  battle: sceneBattle, maps: sceneMaps, screens: sceneScreens, keepfall: sceneKeepfall, upgrades: sceneUpgrades, beast: sceneBeast, camps: sceneCamps, shelter: sceneShelter, heroes: sceneHeroes, units: sceneUnits,
  sides: sceneSides,
};

(async () => {
  const names = process.argv.slice(2);
  const unknown = names.filter((n) => !SCENES[n]);
  if (unknown.length) {
    console.error(`Unknown scene: ${unknown.join(', ')}. Scenes: ${Object.keys(SCENES).join(', ')}`);
    process.exit(2);
  }
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  try {
    for (const n of names.length ? names : Object.keys(SCENES)) await SCENES[n](browser);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
