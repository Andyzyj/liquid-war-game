'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');

async function run() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {})
  });
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 640 } });
    await page.setContent(
      '<style>*{margin:0}canvas{display:block}</style><canvas width="400" height="640"></canvas>'
    );
    for (const name of ['lan-art', 'lan-battle', 'lan-scenery', 'lan-liquid', 'lan-field']) {
      await page.addScriptTag({ path: path.join(root, 'wechat', name + '.js') });
    }
    const river = fs.readFileSync(path.join(root, 'web/assets/ink-river.webp')).toString('base64');
    const observations = await page.evaluate(async (river) => {
      const image = new Image();
      image.src = 'data:image/webp;base64,' + river;
      await image.decode();
      const canvas = document.querySelector('canvas'),
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      const viewport = { x: 0, y: 0, width: canvas.width, height: canvas.height };
      let allocated = 0;
      const makeCanvas = (w, h) => {
        allocated++;
        const c = document.createElement('canvas');
        c.width = w || 1;
        c.height = h || 1;
        return c;
      };
      const field = LanField.createField('a', { skin: 'tech', makeCanvas, image });
      const players = ['a', 'b', 'c', 'd'],
        battle = LanBattle.createBattle(players, 19);
      const snap = battle.snapshot();
      field.update(snap, 0);
      field.draw(ctx, viewport, 0);
      const region = () => ctx.getImageData(130, 210, 70, 70).data;
      const rgba = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      function differences(a, b) {
        let total = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 18)
            total++;
        }
        return total;
      }
      const before = region();
      const cmd = field.touch(
        [
          { x: 160, y: 240 },
          { x: 260, y: 270 }
        ],
        viewport
      );
      // Render at the same time, before any reply or simulated step.
      field.draw(ctx, viewport, 0);
      const echo = differences(before, region());
      battle.input('a', cmd);
      const split = battle.snapshot();
      const splitCounts = LanBattle.decodePoints(split.data).filter(
        (p) => p.team === 0 && p.branch === 1
      ).length;
      const single = field.touch([{ x: 260, y: 270 }], viewport);
      battle.input('a', single);
      const acceptedBeforeRelease = battle.snapshot().targets[0];
      const merged = LanBattle.decodePoints(battle.snapshot().data).filter(
        (p) => p.team === 0 && p.branch === 1
      ).length;
      const release = field.touch([], viewport),
        retained = battle.snapshot().targets[0];
      players.forEach((id, i) => battle.input(id, { targets: [{ x: 390 + i * 6, y: 396 + i * 4 }] }));
      const gameFrames = [];
      let layoutChanges = 0;
      for (let tick = 1; tick < 175; tick++) {
        battle.step(1 / 30);
        if (tick % 3 === 0) {
          const accepted = battle.snapshot();
          field.update(accepted, (tick * 1000) / 30);
          if (tick % 9 === 0) field.update(snap, (tick * 1000) / 30); // stale packet
        }
        field.draw(ctx, viewport, (tick * 1000) / 30);
        if (tick === 16) layoutChanges = allocated;
        if (tick > 25) gameFrames.push(field.viewport.left);
      }
      const tech = rgba(),
        allocatedTech = allocated;
      field.setSkin('ink');
      field.draw(ctx, viewport, 5800);
      const ink = rgba(),
        themeDifference = differences(tech, ink),
        allocatedInk = allocated;
      field.setSkin('tech');
      field.draw(ctx, viewport, 5810);
      return {
        echo,
        splitCounts,
        merged,
        acceptedBeforeRelease,
        retained,
        release,
        themeDifference,
        reused: allocated === allocatedInk,
        steady: allocatedTech === layoutChanges,
        cameraGlide: Math.max(...gameFrames.map((v, i) => (i ? Math.abs(v - gameFrames[i - 1]) : 0))),
        moved: gameFrames.at(-1) - gameFrames[0]
      };
    }, river);
    assert(observations.echo > 40, 'same-frame local touch echo');
    assert.equal(observations.splitCounts, 100);
    assert.equal(observations.merged, 0);
    assert.equal(observations.release, null);
    assert.deepEqual(
      observations.retained,
      observations.acceptedBeforeRelease
    );
    assert(observations.themeDifference > 150000, 'two distinct complete themes');
    assert(observations.reused && observations.steady, 'reuse scene and density buffers');
    assert(observations.cameraGlide < 9 && observations.moved > 45, 'camera glides through delayed samples');
    console.log('联机视场及指尖回显通过', JSON.stringify(observations));
  } finally {
    await browser.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
