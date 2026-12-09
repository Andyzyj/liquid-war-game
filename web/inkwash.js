// Mountain-and-river painting. The paper and rock painting are cached between turns.
function createInkWashRenderer(canvas, defaultWorld, landscapeImage) {
  'use strict';
  const g = canvas.getContext('2d', { alpha: false });
  const TAU = Math.PI * 2;
  const paper = '#eee6d2',
    gold = '#a87926',
    indigo = '#284957',
    cinnabar = '#a13d2d';
  const pigment = [indigo, cinnabar];
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const board = () => document.createElement('canvas');
  const sheet = board(),
    stones = board(),
    trail = board();
  const tc = trail.getContext('2d');
  let scale,
    pad,
    density,
    tier,
    terrainSlices = [];
  const trailTile = 48;
  let trailColumns = 0,
    trailRows = 0,
    trailExpiry,
    lastTrailUpdate = -1;
  const trailSlices = [];
  const edgeByMass = new Float32Array(3072),
    uptakeByMass = new Float32Array(3072);
  for (let m = 0; m < edgeByMass.length; m++) {
    edgeByMass[m] = Math.exp(-Math.abs(m - 124) / 65);
    uptakeByMass[m] = m / (m + 133);
  }
  let W,
    H,
    sw,
    sh,
    stride,
    fields,
    oldBattle,
    oldLevel,
    oldKey,
    oldImage,
    turned = false;
  let lastTime = 0,
    lastTouch = false,
    rippleAge = 2,
    aimX = 0,
    aimY = 0;
  function random(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }
  function line(c, pts, color, weight, close = false) {
    if (!pts.length) return;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    if (close) c.closePath();
    c.strokeStyle = color;
    c.lineWidth = weight;
    c.stroke();
  }
  function poly(c, pts, color, edge, pen = 0.7) {
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
    c.fillStyle = color;
    c.fill();
    if (edge) {
      c.strokeStyle = edge;
      c.lineWidth = pen;
      c.stroke();
    }
  }
  function circle(c, x, y, r, color) {
    c.beginPath();
    c.arc(x, y, Math.max(0.01, r), 0, TAU);
    c.fillStyle = color;
    c.fill();
  }
  // A ring is built from tapered, slightly irregular brushstrokes instead of a compass line.
  let innerX = new Float32Array(128),
    innerY = new Float32Array(128);
  const taper = new Map();
  function brushArc(c, x, y, r, a, b, size, color, seed = 0) {
    const n = Math.max(6, Math.ceil(Math.abs(b - a) * r * 0.55));
    if (innerX.length <= n) {
      innerX = new Float32Array(n + 16);
      innerY = new Float32Array(n + 16);
    }
    let envelope = taper.get(n);
    if (!envelope) {
      envelope = new Float32Array(n + 1);
      for (let i = 0; i <= n; i++) envelope[i] = 0.15 + 0.85 * Math.sin((Math.PI * i) / n) ** 0.4;
      taper.set(n, envelope);
    }
    c.beginPath();
    for (let i = 0; i <= n; i++) {
      const t = a + ((b - a) * i) / n,
        ct = Math.cos(t),
        st = Math.sin(t);
      const edge =
        r +
        0.4 * Math.sin(4 * t + seed) +
        0.34 * Math.sin(7 * t + seed * 2.14) +
        0.14 * Math.cos(14 * t + seed);
      const w = size * envelope[i] * (0.86 + 0.14 * Math.sin(3 * t + seed));
      const outer = edge + w * 0.5,
        inner = edge - w * 0.5;
      if (i === 0) c.moveTo(x + outer * ct, y + outer * st);
      else c.lineTo(x + outer * ct, y + outer * st);
      innerX[i] = x + inner * ct;
      innerY[i] = y + inner * st;
    }
    for (let i = n; i >= 0; i--) c.lineTo(innerX[i], innerY[i]);
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }
  const textureSize = 128,
    noiseMap = new Uint8Array(textureSize * textureSize),
    washMap = new Float32Array(textureSize * textureSize),
    fiberMap = new Float32Array(textureSize * textureSize);
  {
    const rand = random(314536);
    for (let i = 0; i < noiseMap.length; i++) noiseMap[i] = Math.floor(rand() * 256);
    function at(x, y) {
      return noiseMap[(x & 127) + ((y & 127) << 7)] / 255;
    }
    function smooth(x, y) {
      const ix = Math.floor(x),
        iy = Math.floor(y);
      let u = x - ix,
        v = y - iy;
      u = u * u * (3 - 2 * u);
      v = v * v * (3 - 2 * v);
      return (
        (at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) +
        (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v
      );
    }
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++) {
        const i = x + y * 128,
          q = smooth(x / 8, y / 8) * 2.8,
          r = smooth(x / 16 + 4, y / 16 + 7) * 4;
        washMap[i] =
          smooth(x / 4 + q, y / 4 + r) * 0.51 + smooth(x / 16 + q, y / 16 + r) * 0.37 + at(x, y) * 0.12;
        fiberMap[i] = smooth(x / 8 + y * 0.18, y + q * 0.22) * 0.75 + at(x, y) * 0.25;
      }
  }
  function setWorld(w, h, quality) {
    const resized = W !== w || H !== h;
    W = w;
    H = h;
    tier = quality;
    scale = quality === 2 ? 0.51 : quality === 1 ? 0.62 : 0.73;
    sw = Math.ceil(W * scale);
    sh = Math.ceil(H * scale);
    const factor = scale / 0.83;
    density = createInkDensity(sw, sh, scale, Math.ceil(8 * factor), (d2) => {
      const d = d2 / (factor * factor);
      const mass = 168 * Math.exp(-d / 6.9) + 23 * Math.exp(-d / 17);
      return mass >= 1.5 ? mass : 0;
    });
    ({ field: fields, stride, pad } = density);
    if (resized) {
      trail.width = Math.ceil(W * 0.5);
      trail.height = Math.ceil(H * 0.5);
      trailColumns = Math.ceil(W / trailTile);
      trailRows = Math.ceil(H / trailTile);
      trailExpiry = new Float32Array(trailColumns * trailRows);
      lastTrailUpdate = -1;
    }
  }
  function sheetTexture(c, w, h) {
    const tile = board();
    tile.width = 128;
    tile.height = 128;
    const tc = tile.getContext('2d'),
      d = tc.createImageData(128, 128);
    for (let i = 0; i < noiseMap.length; i++) {
      const p = i * 4,
        n = noiseMap[i],
        dark = n < 126;
      const v = dark ? 65 : 255;
      d.data[p] = v;
      d.data[p + 1] = dark ? 50 : 251;
      d.data[p + 2] = dark ? 31 : 225;
      d.data[p + 3] = Math.abs(n - 125) * 0.16;
    }
    tc.putImageData(d, 0, 0);
    const rand = random(5702);
    for (let i = 0; i < 110; i++) {
      const x = rand() * 128,
        y = rand() * 128,
        l = 0.8 + rand() * 2.8,
        a = rand() * Math.PI;
      line(
        tc,
        [
          [x, y],
          [x + Math.cos(a) * l, y + Math.sin(a) * l],
        ],
        i % 3 ? 'rgba(104,89,57,.07)' : 'rgba(255,252,229,.27)',
        0.55
      );
    }
    const grain = c.createPattern && c.createPattern(tile, 'repeat');
    if (grain) {
      c.fillStyle = grain;
      c.fillRect(0, 0, w, h);
    } else {
      for (let y = 0; y < h; y += 128)
        for (let x = 0; x < w; x += 128) c.drawImage(tile, x, y);
    }
  }
  function fallback(c, w, h, level) {
    const rand = random(190 + level);
    for (let side = 0; side < 2; side++) {
      c.save();
      if (side) {
        c.translate(w, h);
        c.rotate(Math.PI);
      }
      for (let layer = 0; layer < 3; layer++) {
        const base = h * (0.16 + layer * 0.075),
          reach = w * (0.8 - layer * 0.11);
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(reach, 0);
        for (let i = 16; i >= 0; i--) {
          const x = (reach * i) / 16,
            am = 1 - i / 17,
            y = base * (0.52 + 0.12 * Math.sin(i * 1.4 + layer) + rand() * 0.35) * am;
          c.lineTo(x, y);
        }
        c.closePath();
        c.fillStyle = ['rgba(120,138,128,.10)', 'rgba(89,111,102,.14)', 'rgba(66,87,79,.14)'][layer];
        c.fill();
      }
      c.restore();
    }
    for (let i = 0; i < 42; i++) {
      const x = rand() * w,
        y = rand() * h,
        len = 3 + rand() * 17;
      c.beginPath();
      c.moveTo(x, y);
      c.bezierCurveTo(x + len * 0.3, y - 0.6, x + len * 0.7, y + 1, x + len, y);
      c.strokeStyle = 'rgba(129,132,107,.15)';
      c.lineWidth = 0.55;
      c.stroke();
    }
  }
  function drawPaper(level, hasPainting) {
    const c = sheet.getContext('2d');
    c.setTransform(sheet.width / W, 0, 0, sheet.height / H, 0, 0);
    c.fillStyle = paper;
    c.fillRect(0, 0, W, H);
    c.save();
    let aw = W,
      ah = H;
    if (turned) {
      c.translate(W / 2, H / 2);
      c.rotate(-Math.PI / 2);
      aw = H;
      ah = W;
      c.translate(-aw / 2, -ah / 2);
    }
    if (hasPainting) {
      const iw = landscapeImage.naturalWidth || landscapeImage.width,
        ih = landscapeImage.naturalHeight || landscapeImage.height;
      // Preserve the painted mountains on both shores. Portraits may be much taller than the painting.
      const ratio = aw / ah;
      let sx = 0,
        sy = 0,
        sourceW = iw,
        sourceH = ih;
      if (turned) {
        sourceH = Math.min(ih, iw / ratio);
        sy = (ih - sourceH) * (0.44 + (level % 3) * 0.05);
      } else if (ratio > iw / ih) {
        sourceH = Math.min(ih, iw / ratio);
        sy = (ih - sourceH) * (0.42 + (level % 4) * 0.035);
      } else {
        // Reframe with a small horizontal crop and keep the flanking brushwork visible.
        sourceW = Math.max(iw * 0.82, ih * ratio);
        sourceW = Math.min(iw, sourceW);
        sx = (iw - sourceW) * (0.3 + (level % 5) * 0.09);
      }
      c.drawImage(landscapeImage, sx, sy, sourceW, sourceH, 0, 0, aw, ah);
    } else fallback(c, aw, ah, level);
    c.restore();
    sheetTexture(c, W, H);
  }
  function rock(c, r, serial, level) {
    const { x, y, w, h } = r;
    if (w < 2 || h < 2) return;
    const rand = random((serial + 3) * 251 + level * 31),
      cut = Math.max(1, Math.min(8, w * 0.17, h * 0.24));
    const exterior = [
      [x + cut * 0.85, y + 1.2],
      [x + w * 0.18, y + 0.2],
      [x + w * 0.34, y + 1.65],
      [x + w * 0.53, y + 0.1],
      [x + w * 0.68, y + 1.55],
      [x + w - cut * 0.8, y + 0.45],
      [x + w, y + cut],
      [x + w - 1.1, y + h * 0.63],
      [x + w, y + h - cut],
      [x + w - cut, y + h - 0.65],
      [x + w * 0.56, y + h],
      [x + w * 0.36, y + h - 0.72],
      [x + cut * 0.6, y + h],
      [x + 0.5, y + h - cut],
      [x, y + cut],
    ];
    c.save();
    c.translate(1.4, 2);
    poly(c, exterior, 'rgba(60,63,48,.18)');
    c.restore();
    const stone = c.createLinearGradient(x, y, x + w * 0.18, y + h);
    stone.addColorStop(0, '#c3c0a8');
    stone.addColorStop(0.32, '#9b9e89');
    stone.addColorStop(0.78, '#788174');
    stone.addColorStop(1, '#57665d');
    poly(c, exterior, stone, 'rgba(53,66,55,.65)', 0.8);
    c.save();
    c.clip();
    if (landscapeImage && landscapeImage.complete !== false && (landscapeImage.naturalWidth || landscapeImage.width)) {
      const iw = landscapeImage.naturalWidth || landscapeImage.width,
        ih = landscapeImage.naturalHeight || landscapeImage.height;
      const sx = iw * (0.018 + rand() * 0.036),
        sy = ih * (0.1 + rand() * 0.17);
      const sh = ih * (0.045 + rand() * 0.045),
        sw = Math.min(iw * 0.24, (sh * w) / h);
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.globalAlpha = 0.59;
      c.drawImage(landscapeImage, sx, sy, sw, sh, x, y, w, h);
      c.restore();
    }
    const runs = Math.max(4, Math.round(w / 10));
    let shoulder = [];
    for (let i = 0; i <= runs; i++) {
      const xx = x + (i * w) / runs,
        yy = y + h * (0.23 + 0.26 * rand());
      shoulder.push([xx, yy]);
    }
    poly(c, [[x, y - 2], [x + w, y - 2], ...shoulder.slice().reverse()], 'rgba(231,222,192,.32)');
    line(c, shoulder, 'rgba(61,72,59,.44)', 0.63);
    for (let i = 1; i < shoulder.length; i++) {
      const [px, py] = shoulder[i];
      const dx = (rand() - 0.64) * Math.min(13, w * 0.31);
      const ledge = [
        [px, py],
        [px + dx * 0.43, py + (y + h - py) * 0.44],
        [px + dx, py + (y + h - py) * 0.7],
        [px + dx - 2, y + h],
      ];
      line(c, ledge, 'rgba(55,68,56,.71)', 1.05);
      line(
        c,
        ledge.map(([a, b]) => [a + 1.2, b]),
        'rgba(236,226,196,.47)',
        0.72
      );
    }
    const marks = Math.ceil((w * h) / 16);
    for (let i = 0; i < marks; i++) {
      const px = x + rand() * w,
        py = y + rand() * h,
        len = 0.6 + rand() * Math.min(h * 0.27, 8);
      const dx = len * (0.2 + rand() * 0.63),
        dy = len * (0.53 + rand() * 0.36);
      line(
        c,
        [
          [px, py],
          [px + dx * 0.38, py + dy * 0.64],
          [px + dx, py + dy],
        ],
        i % 3 ? 'rgba(49,68,58,.34)' : 'rgba(235,226,196,.51)',
        0.32 + rand() * 0.34
      );
    }
    for (let i = 0; i < w * 0.14; i++) {
      const xx = x + rand() * w,
        yy = y + 1 + rand() * Math.min(3.8, h * 0.25);
      circle(c, xx, yy, 0.34 + rand() * 0.8, 'rgba(68,82,55,.52)');
    }
    c.restore();
    // A few reed strokes growing along the foot tie the terrain to the landscape.
    if (w > 28 && h > 12) {
      const root = x + w * (0.2 + 0.58 * rand());
      for (let i = 0; i < 5; i++) {
        const xx = root + (rand() - 0.5) * 4,
          yy = y + h + 1,
          dx = (rand() - 0.4) * 6,
          l = 2 + rand() * 4;
        c.beginPath();
        c.moveTo(xx, yy);
        c.quadraticCurveTo(xx + dx * 0.23, yy - l * 0.73, xx + dx, yy - l);
        c.strokeStyle = 'rgba(59,77,58,.70)';
        c.lineWidth = 0.65;
        c.stroke();
      }
    }
  }
  function sluice(c, gate) {
    const { x, y, w, h, open } = gate;
    c.save();
    c.translate(x + w / 2, y + h / 2);
    if (h > w) c.rotate(Math.PI / 2);
    const l = Math.max(w, h) / 2,
      q = Math.min(w, h) / 2;
    if (open) {
      for (let i = -1; i <= 1; i++) {
        c.beginPath();
        c.moveTo(-l + 4, i * 3.1);
        c.bezierCurveTo(-l / 3, i * 3.1 - 1.6, l / 3, i * 3.1 + 1.3, l - 4, i * 3.1);
        c.strokeStyle = 'rgba(62,109,108,.39)';
        c.lineWidth = 0.6;
        c.stroke();
      }
      for (const s of [-1, 1]) {
        c.fillStyle = '#77674c';
        c.fillRect(s * l - 1.4, -q, 2.8, 2 * q);
        circle(c, s * l, 0, 1.3, '#b39966');
      }
    } else {
      c.fillStyle = 'rgba(59,46,30,.25)';
      c.fillRect(-l, -q + 2, l * 2, q * 2);
      const count = Math.max(3, Math.round((l * 2) / 7)),
        bw = (2 * l) / count;
      for (let i = 0; i < count; i++) {
        const px = -l + i * bw;
        poly(
          c,
          [
            [px + 0.3, -q + (i % 2) * 0.6],
            [px + bw - 0.6, -q + 0.5],
            [px + bw - 0.3, q - 0.5],
            [px + 0.3, q],
          ],
          i % 2 ? '#927555' : '#a98b62',
          '#594f3e',
          0.6
        );
        line(
          c,
          [
            [px + bw * 0.58, -q + 1.5],
            [px + bw * 0.42, -q * 0.25],
            [px + bw * 0.69, q - 1.6],
          ],
          'rgba(77,62,43,.64)',
          0.54
        );
      }
      for (const yy of [-q * 0.54, q * 0.55]) {
        line(
          c,
          [
            [-l - 0.2, yy],
            [l + 0.2, yy + 0.4],
          ],
          '#4c473c',
          1.6
        );
        for (const xx of [-l * 0.75, l * 0.75]) circle(c, xx, yy, 0.95, '#d6b578');
      }
    }
    c.restore();
  }
  function drawStoneLayer(battle, level) {
    terrainSlices = terrainInkRects(battle, W, H);
    const c = stones.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, stones.width, stones.height);
    c.setTransform(stones.width / W, 0, 0, stones.height / H, 0, 0);
    const gates = battle.gates || [];
    (battle.obstacles || []).forEach((o, i) => {
      if (!o.gate && !gates.includes(o)) rock(c, o, i, level);
    });
    for (const s of gates) sluice(c, s);
  }
  function paperTrail(battle, time) {
    const elapsed = time - lastTrailUpdate;
    if (elapsed < (tier === 2 ? 0.065 : 0.033) && elapsed >= 0) return;
    const dt = Math.max(0, elapsed);
    lastTrailUpdate = time;
    tc.setTransform(trail.width / W, 0, 0, trail.height / H, 0, 0);
    tc.globalCompositeOperation = 'destination-out';
    tc.fillStyle = 'rgba(0,0,0,' + (1 - Math.exp(-dt * 3.2)) + ')';
    tc.fillRect(0, 0, W, H);
    tc.globalCompositeOperation = 'source-over';
    tc.lineCap = 'round';
    const particles = battle.particles;
    for (let t = 0; t < 2; t++) {
      tc.beginPath();
      for (let i = 0; i < particles.length; i += 11) {
        const p = particles[i];
        if (p.team !== t || Math.abs(p.vx) + Math.abs(p.vy) < 22) continue;
        const x = density.xys.x[i],
          y = density.xys.y[i];
        const dx = p.vx * 0.065,
          dy = p.vy * 0.065;
        // Remember only tiles which still hold visible ink. The rest of the
        // full-screen transparent trail texture never needs to be composited.
        const col0 = Math.max(0, Math.floor((Math.min(x, x - dx) - 3) / trailTile));
        const col1 = Math.min(trailColumns - 1, Math.floor((Math.max(x, x - dx) + 3) / trailTile));
        const row0 = Math.max(0, Math.floor((Math.min(y, y - dy) - 3) / trailTile));
        const row1 = Math.min(trailRows - 1, Math.floor((Math.max(y, y - dy) + 3) / trailTile));
        for (let row = row0; row <= row1; row++)
          for (let col = col0; col <= col1; col++) trailExpiry[row * trailColumns + col] = time + 1.5;
        tc.moveTo(x - dx, y - dy);
        tc.quadraticCurveTo(x - dx * 0.5 + dy * 0.1, y - dy * 0.5 - dx * 0.1, x, y);
      }
      tc.strokeStyle = t ? 'rgba(150,57,34,.075)' : 'rgba(41,66,69,.075)';
      tc.lineWidth = 2.4;
      tc.stroke();
    }
  }
  function drawTrail(time) {
    let n = 0;
    for (let row = 0; row < trailRows; row++) {
      const off = row * trailColumns;
      for (let col = 0; col < trailColumns; ) {
        if (trailExpiry[off + col] <= time) {
          col++;
          continue;
        }
        const left = col++;
        while (col < trailColumns && trailExpiry[off + col] > time) col++;
        const slice = trailSlices[n] || (trailSlices[n] = {});
        slice.left = left * trailTile;
        slice.right = Math.min(W, col * trailTile);
        slice.top = row * trailTile;
        slice.bottom = Math.min(H, (row + 1) * trailTile);
        n++;
      }
    }
    trailSlices.length = n;
    drawInkSlices(g, trail, trailSlices, W, H);
  }
  function dyes(battle, time) {
    const [blue, red] = fields;
    const freeze = clamp((battle.freezeRemaining || 0) * 3, 0, 1),
      phase = time * 1.1;
    const centers = density.centers;
    density.raster(g, ({ left: x0, right: x1, top: y0, bottom: y1 }, image) => {
      const pixels = image.data;
      for (let y = y0; y < y1; y++) {
        let j = (y + pad) * stride + pad + x0,
          p = (y - y0) * image.width * 4;
        for (let x = x0; x < x1; x++, j++, p += 4) {
          const a = blue[j],
            b = red[j],
            mass = Math.max(a, b);
          if (mass < 5) {
            pixels[p + 3] = 0;
            continue;
          }
          const team = b > a ? 1 : 0,
            m = fields[team],
            other = team ? a : b;
          const pIx = (x & 127) + ((y & 127) << 7),
            fiber = fiberMap[pIx],
            grain = noiseMap[pIx] / 255;
          const u = (x - centers[team].x * scale) | 0,
            v = (y - centers[team].y * scale) | 0;
          const shifted =
            ((u + 21 + team * 23 + ((phase * 0.3) | 0)) & 127) +
            (((v + 32 + ((phase * 0.16) | 0)) & 127) << 7);
          const pigment = washMap[shifted],
            rag = washMap[pIx],
            ratio = mass < uptakeByMass.length ? uptakeByMass[mass] : mass / (mass + 133);
          const dilute = 1 - ratio;
          const edgeBody = edgeByMass[mass] || 0;
          const tideLine = edgeBody * (0.26 + 0.25 * rag);
          const ridge = (m[j + 1] - m[j - 1]) * 0.54 + (m[j + stride] - m[j - stride]) * 0.35;
          const slope = clamp(ridge / (100 + mass), -0.4, 0.4);
          // The thirsty paper feathers the edge. Heavy pigment granulates and pools in darker tide lines.
          const deposited = clamp(
            0.2 + 0.82 * ratio + 0.67 * (pigment - 0.5) + tideLine + 0.17 * slope,
            0,
            1
          );
          const dryVein = Math.max(0, 1 - Math.abs(pigment - 0.6) * 23);
          const dry = clamp((fiber - 0.64) * 2.5 + dryVein * 0.5, 0, 0.72) * (0.2 + ratio * 0.8);
          let rr, gg, bb;
          if (team === 0) {
            rr = 113 - 105 * deposited;
            gg = 132 - 109 * deposited;
            bb = 139 - 106 * deposited;
            rr += dry * 57;
            gg += dry * 61;
            bb += dry * 52;
          } else {
            rr = 220 - 55 * deposited;
            gg = 133 - 99 * deposited;
            bb = 90 - 67 * deposited;
            rr += dry * 37;
            gg += dry * 59;
            bb += dry * 51;
          }
          let alpha =
            clamp((mass - 4) * (1.1 + rag * 1.85), 0, 255) *
            (0.78 + 0.22 * ratio) *
            (0.92 + 0.08 * grain);
          alpha *= 1 - clamp(dilute * 0.53 * (0.74 - rag) + dry * 0.15, 0, 0.44);
          if (freeze && team) {
            const crack = Math.min(
              Math.abs(((u * 5 + v * 3 + 6000) % 75) - 37),
              Math.abs(((u * 3 - v * 4 + 6000) % 103) - 51)
            );
            const frost = freeze * clamp(0.22 + dilute * 0.67 + (crack < 2 ? 0.45 : 0), 0, 0.93);
            rr += (164 - rr) * frost;
            gg += (204 - gg) * frost;
            bb += (204 - bb) * frost;
          }
          if (other > 36) {
            const seam = clamp((other / (mass + 6) - 0.38) * 1.68, 0, 0.99) * Math.min(1, other / 105);
            rr += (205 - rr) * seam;
            gg += (156 - gg) * seam;
            bb += (66 - bb) * seam;
            alpha = Math.min(255, alpha + seam * 70);
          }
          pixels[p] = rr;
          pixels[p + 1] = gg;
          pixels[p + 2] = bb;
          pixels[p + 3] = alpha;
        }
      }
    });
    // A brush pulled from wet paper leaves a few fine ink spatters outside its dark rim.
    for (let t = 0; t < 2; t++) {
      const center = centers[t],
        ox = (center.x * scale) | 0,
        oy = (center.y * scale) | 0,
        f = fields[t];
      if (f[(oy + pad) * stride + ox + pad] < 145) continue;
      let breadth = 0,
        edges = 0;
      for (let j = 0; j < 11; j++) {
        const a = 2.39996 * j + 1.23 * t,
          dx = Math.cos(a),
          dy = Math.sin(a);
        let r = 9;
        for (; r < 52; r += 1.55) {
          const xx = (ox + dx * r) | 0,
            yy = (oy + dy * r) | 0;
          if (xx < 1 || yy < 1 || xx >= sw - 1 || yy >= sh - 1 || f[(yy + pad) * stride + xx + pad] < 38)
            break;
        }
        if (r < 13 || r >= 52) continue;
        breadth += r;
        edges++;
        const gap = 1.4 + (j % 4) * 0.59,
          px = (ox + dx * (r + gap)) / scale,
          py = (oy + dy * (r + gap)) / scale;
        g.save();
        g.translate(px, py);
        g.rotate(a);
        g.globalAlpha = 0.48 + (j % 3) * 0.09;
        g.beginPath();
        g.ellipse(0, 0, 1.25 + (j % 3) * 0.31, 0.55 + (j % 4) * 0.28, 0, 0, TAU);
        g.fillStyle = t ? cinnabar : indigo;
        g.fill();
        if (j % 3 === 0) circle(g, 3.35 + (j % 2) * 0.3, 0.5, 0.74, g.fillStyle);
        g.restore();
      }
      if (edges >= 5) {
        const span = breadth / edges,
          drift = 0.06 * Math.sin(time * 0.8 + t);
        for (let row = 0; row < 4; row++) {
          const points = [],
            n = row % 2 ? 13 : 18;
          for (let k = 0; k <= n; k++) {
            const s = k / 18,
              angle = -2.61 + 1.9 * s + drift + row * 0.014 + t * 0.58;
            const rad = span * (0.79 - 0.44 * s + 0.04 * Math.sin(s * 4.5)) + 0.83 * row;
            const xx = ox + Math.cos(angle) * rad,
              yy = oy + Math.sin(angle) * rad;
            const inside = f[((yy | 0) + pad) * stride + (xx | 0) + pad] > 170;
            if (inside) points.push([xx / scale, yy / scale]);
            else if (points.length) break;
          }
          if (points.length > 3)
            line(
              g,
              points,
              t ? 'rgba(249,193,148,.30)' : 'rgba(191,205,186,.29)',
              row === 1 ? 0.94 : 0.52
            );
        }
      }
    }
    // Short dry-brush fibres share a droplet's local velocity. The paper shows between them.
    for (let t = 0; t < 2; t++) {
      g.beginPath();
      for (let i = 0; i < battle.particles.length; i += 10) {
        const p = battle.particles[i];
        if (p.team !== t) continue;
        const x = density.xys.x[i],
          y = density.xys.y[i];
        const q = fields[t][(((y * scale) | 0) + pad) * stride + ((x * scale) | 0) + pad];
        if (q < 185) continue;
        const dx = clamp((p.vx || 0) * 0.058 + 0.8, -4, 4),
          dy = clamp((p.vy || 0) * 0.058 - 0.28, -4, 4);
        g.moveTo(x - dx, y - dy);
        g.quadraticCurveTo(x + 0.26 * dy, y - 0.26 * dx, x + dx * 0.48, y + dy * 0.48);
      }
      g.strokeStyle = t ? 'rgba(243,205,156,.58)' : 'rgba(211,215,190,.51)';
      g.lineWidth = 0.55;
      g.stroke();
    }
  }
  function seal(p, index, time, kind, top) {
    const x = p.x,
      y = p.y,
      r = p.r || 25;
    const hue = p.hue || (p.owner === 0 ? indigo : p.owner === 1 ? cinnabar : '#666b56');
    if (!top) {
      g.save();
      g.globalAlpha = p.active ? 0.18 : 0.12;
      circle(g, x, y, r, p.active ? '#b68b3a' : hue);
      g.restore();
      brushArc(g, x, y, r - 0.4, -1.4, 4.62, 1.06, hue, index * 0.74);
      brushArc(g, x, y, r - 2.8, 0.37, 2.58, 0.63, 'rgba(110,101,73,.57)', index + 0.5);
      return;
    }
    if (p.active) {
      const a = Math.sin(time * 2.2) * 0.045;
      for (let j = 0; j < 3; j++) {
        const t = -Math.PI / 2 + (j * TAU) / 3 + a;
        brushArc(g, x, y, r + 2, t, t + 1.1, 2.0, gold, 0.64 + index);
        const q = t + 0.5,
          dx = Math.cos(q),
          dy = Math.sin(q);
        poly(
          g,
          [
            [x + dx * (r + 4), y + dy * (r + 4)],
            [x + dx * (r + 7) - dy * 1.85, y + dy * (r + 7) + dx * 1.85],
            [x + dx * (r + 7) + dy * 1.85, y + dy * (r + 7) - dx * 1.85],
          ],
          '#956a24'
        );
      }
    }
    if (Math.abs(p.capture || 0) > 0.015)
      brushArc(
        g,
        x,
        y,
        r + 0.5,
        -Math.PI / 2,
        -Math.PI / 2 + Math.abs(p.capture) * TAU,
        2.35,
        p.captureColor || (p.capture > 0 ? indigo : cinnabar),
        0.43
      );
    // An inked square seal sits above the water even when a basin is full.
    g.save();
    g.translate(x, y);
    g.rotate((turned ? -Math.PI / 2 : 0) + (index % 2 ? -0.065 : 0.035));
    const q = p.active || p.done ? 10.1 : 8.2,
      inkColor = p.done ? indigo : p.active ? '#906725' : hue;
    const stamp = [
      [-q + 0.8, -q],
      [-q * 0.2, -q + 0.36],
      [q - 0.4, -q - 0.2],
      [q, q * 0.11],
      [q - 0.4, q],
      [0, q - 0.15],
      [-q, q + 0.25],
      [-q + 0.27, -q * 0.46],
    ];
    poly(g, stamp, p.done || p.active ? inkColor : '#e9dfc3', inkColor, 1.1);
    line(
      g,
      [
        [-q + 1.8, q - 1.8],
        [-q + 1.8, -q + 1.7],
        [q - 1.8, -q + 1.7],
        [q - 1.8, q - 1.8],
      ],
      p.active || p.done ? '#dfcba0' : inkColor,
      0.5
    );
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = 'bold ' + (p.done ? 10 : 11) + 'px "Songti SC","STSong",serif';
    g.fillStyle = p.done || p.active ? '#fff1d2' : inkColor;
    const rank = ['壹', '贰', '叁', '肆'];
    g.fillText(p.done ? '成' : kind === 'relay' ? rank[index] || String(index + 1) : '泉', 0, 0.8);
    g.restore();
  }
  function jade(item, time, freeze) {
    if (!item) return;
    const { x, y, taken } = item;
    if (taken) {
      const age = 3 - freeze;
      if (freeze <= 0 || age < 0 || age > 0.66) return;
      g.save();
      g.globalAlpha = (1 - age / 0.66) * 0.78;
      brushArc(g, x, y, 9 + age * 46, -1.1, 4.95, 1.4, '#598b88', 0.3);
      brushArc(g, x, y, 6 + age * 38, 0.4, 4.4, 0.8, '#6faba1', 1.1);
      g.restore();
      return;
    }
    const off = Math.sin(time * 2.8) * 0.85;
    g.save();
    g.translate(x, y + off);
    if (turned) g.rotate(-Math.PI / 2);
    brushArc(g, 0, 1, 12.6, -0.8, 0.87, 0.6, 'rgba(75,120,111,.60)', 0.43);
    brushArc(g, 0, 1, 12.6, 2.1, 3.87, 0.6, 'rgba(75,120,111,.64)', 0.43);
    line(
      g,
      [
        [0, -8],
        [1.2, -10],
        [1.2, -12.1],
        [-0.1, -13.2],
        [-1.4, -12],
        [-1, -10],
        [0, -8],
      ],
      '#784c3b',
      0.8
    );
    poly(
      g,
      [
        [0, -8.5],
        [5.6, -4.5],
        [6.2, 1.5],
        [0, 9],
        [-6.2, 1.5],
        [-5.45, -4.5],
      ],
      '#82b3aa',
      '#3b6e6b',
      1
    );
    poly(
      g,
      [
        [0, -8],
        [0, -1],
        [-2.4, 1.4],
        [-5, -4.2],
      ],
      '#dce7ca'
    );
    poly(
      g,
      [
        [0.4, -1.4],
        [5.1, -4],
        [5.6, 1.1],
        [0, 8.5],
      ],
      '#69a09e'
    );
    poly(
      g,
      [
        [0.3, -1],
        [-2.1, 1.6],
        [0, 8.5],
      ],
      '#aacbbe'
    );
    circle(g, 0, -4.3, 0.95, '#4c7870');
    line(
      g,
      [
        [0, 8],
        [0.7, 10],
        [-0.75, 12],
      ],
      '#a2543d',
      0.75
    );
    g.font = '600 8px "Songti SC","STSong",serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(242,230,202,.92)';
    g.lineWidth = 2.7;
    g.strokeText('凝潮', 0, 17.4);
    g.fillStyle = '#365e58';
    g.fillText('凝潮', 0, 17.4);
    g.restore();
  }
  function iceMarks(battle) {
    if (!battle.freezeRemaining) return;
    g.save();
    g.globalAlpha = Math.min(1, battle.freezeRemaining * 3) * 0.9;
    let count = 0;
    g.beginPath();
    for (let i = 0; i < battle.particles.length; i++) {
      const p = battle.particles[i];
      if (p.team !== 1 || count++ % 62 !== 14) continue;
      const x = density.xys.x[i],
        y = density.xys.y[i];
      for (let j = 0; j < 3; j++) {
        const a = (j * Math.PI) / 3 + (count % 9) * 0.11,
          c = Math.cos(a) * 2.9,
          s = Math.sin(a) * 2.9;
        g.moveTo(x - c, y - s);
        g.lineTo(x + c, y + s);
      }
    }
    g.lineWidth = 0.78;
    g.strokeStyle = '#d3e6d9';
    g.stroke();
    g.restore();
  }
  function calligraphyAim(pnts, battle, frame, dt) {
    if (!frame.hasTarget || !pnts.length) return;
    const p = pnts[0];
    if ((frame.pulling && !lastTouch) || Math.hypot(p.x - aimX, p.y - aimY) > 24) rippleAge = 0;
    else rippleAge += dt;
    aimX = p.x;
    aimY = p.y;
    for (let i = 0; i < pnts.length; i++) {
      const t = pnts[i],
        over = (battle.pumps || []).some((s) => Math.hypot(s.x - t.x, s.y - t.y) < 13);
      const size = (frame.pulling ? 10.4 : 8.2) + (over ? 5 : 0);
      g.save();
      if (rippleAge < 0.54 && !frame.reducedMotion) {
        g.globalAlpha = 0.5 * (1 - rippleAge / 0.54);
        brushArc(g, t.x, t.y, size + 3 + rippleAge * 31, 0.3, 6.22, 1.1, indigo, 0.7);
      }
      g.globalAlpha = frame.pulling ? 0.95 : 0.81;
      for (const [a, b] of [
        [-0.92, 1.65],
        [2.0, 4.54],
      ]) {
        brushArc(g, t.x, t.y, size, a, b, 2.8, 'rgba(245,238,216,.79)', 0.28 + i);
        brushArc(g, t.x, t.y, size, a, b, 1.38, indigo, 0.28 + i);
      }
      if (!over) {
        circle(g, t.x, t.y, 1.85, '#eee6d0');
        circle(g, t.x, t.y, 1.05, indigo);
      }
      g.restore();
    }
  }
  function reinforcement(w, time) {
    if (!w?.active) return;
    g.save();
    for (let i = 0; i < 2; i++) {
      const k = (time * 0.56 + i / 2) % 1;
      g.globalAlpha = 0.75 * (1 - k);
      brushArc(g, w.x, w.y, 8 + 25 * k, -0.68, 5.4, 1.5, cinnabar, i);
    }
    g.restore();
  }
  function render(battle, frame = {}) {
    const size = battle.world || defaultWorld,
      level = frame.levelIndex || 0,
      rot = !!frame.rotated;
    const cw = frame.width || canvas.clientWidth || size.width,
      ch = frame.height || canvas.clientHeight || size.height;
    const quality = frame.quality || 0,
      dpr = inkOutputRatio(cw, ch, quality);
    const cacheRatio = inkOutputRatio(cw, ch, 0);
    const cacheWidth = Math.round(cw * cacheRatio),
      cacheHeight = Math.round(ch * cacheRatio);
    const width = Math.max(1, Math.round(cw * dpr)),
      height = Math.max(1, Math.round(ch * dpr));
    const hasImage = !!(
      landscapeImage?.complete &&
      landscapeImage.naturalWidth &&
      landscapeImage.naturalHeight
    );
    const sizeChanged = W !== size.width || H !== size.height;
    if (sizeChanged || tier !== quality) setWorld(size.width, size.height, quality);
    const changed = oldBattle !== battle || oldLevel !== level;
    const refresh =
      changed ||
      sizeChanged ||
      cacheWidth !== sheet.width ||
      cacheHeight !== sheet.height ||
      rot !== turned ||
      hasImage !== oldImage;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    turned = rot;
    const key = (battle.gates || []).map((s) => (s.open ? '1' : '0')).join('');
    if (refresh) {
      sheet.width = cacheWidth;
      sheet.height = cacheHeight;
      stones.width = cacheWidth;
      stones.height = cacheHeight;
      drawPaper(level, hasImage);
      drawStoneLayer(battle, level);
      if (changed) {
        tc.setTransform(1, 0, 0, 1, 0, 0);
        tc.clearRect(0, 0, trail.width, trail.height);
        trailExpiry.fill(0);
        lastTrailUpdate = -1;
        lastTouch = false;
        rippleAge = 2;
      }
    } else if (key !== oldKey) drawStoneLayer(battle, level);
    oldImage = hasImage;
    oldBattle = battle;
    oldLevel = level;
    oldKey = key;
    const time = Number(frame.time) || 0,
      dt = changed ? 0 : clamp(time - lastTime, 0, 0.1),
      art = frame.reducedMotion ? 0 : time,
      pumps = battle.pumps || [];
    density.update(battle.particles, frame.alpha);
    g.setTransform(width / W, 0, 0, height / H, 0, 0);
    g.drawImage(sheet, 0, 0, W, H);
    if (!frame.reducedMotion) {
      paperTrail(battle, time);
      drawTrail(time);
    }
    pumps.forEach((p, i) => seal(p, i, art, battle.level?.kind, false));
    reinforcement(battle.reinforcement, art);
    dyes(battle, art);
    iceMarks(battle);
    drawInkSlices(g, stones, terrainSlices, W, H);
    jade(battle.crystal, art, battle.freezeRemaining || 0);
    pumps.forEach((p, i) => seal(p, i, art, battle.level?.kind, true));
    drawTrialOverlay(g, battle, frame, true);
    calligraphyAim(battle.targets || [battle.target].filter(Boolean), battle, frame, dt);
    lastTime = time;
    lastTouch = !!frame.pulling;
  }
  return { render };
}
