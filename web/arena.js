// Trial map marks stay aligned with the liquid field in both orientations.
function drawTrialOverlay(ctx, battle, frame, ink) {
  if (!battle.trial?.draw) return;
  function label(x, y, value) {
    ctx.save();
    ctx.translate(x, y);
    if (frame.rotated) ctx.rotate(-Math.PI / 2);
    ctx.font = '600 10px "PingFang SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = ctx.measureText(value).width + 10;
    ctx.fillStyle = ink ? 'rgba(247,241,223,.94)' : 'rgba(6,27,35,.92)';
    ctx.fillRect(-w / 2, -7, w, 14);
    ctx.fillStyle = ink ? '#304641' : '#e1f2e6';
    ctx.fillText(value, 0, .5);
    ctx.restore();
  }
  ctx.save();
  battle.trial.draw(ctx, frame, ink, label);
  ctx.restore();
}
// Both palettes shade the same sparse density field. Upload small independent pools
// separately, merging their rectangles before shading wherever two fronts meet.
function mergeInkRects(rects) {
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length; ) {
      const b = rects[j];
      if (a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top) {
        j++;
        continue;
      }
      a.left = Math.min(a.left, b.left);
      a.right = Math.max(a.right, b.right);
      a.top = Math.min(a.top, b.top);
      a.bottom = Math.max(a.bottom, b.bottom);
      rects.splice(j, 1);
      // Expanding a previously separate rectangle can connect an earlier one too.
      i = -1;
      break;
    }
  }
  return rects;
}

function createInkDensity(w, h, scale, radius, weight) {
  const pad = radius + 1,
    stride = w + pad * 2;
  const field = [new Uint16Array(stride * (h + pad * 2)), new Uint16Array(stride * (h + pad * 2))];
  const stamps = [];
  for (let sy = 0; sy < 3; sy++)
    for (let sx = 0; sx < 3; sx++) {
      const offsets = [],
        weights = [];
      for (let dy = -radius; dy <= radius; dy++)
        for (let dx = -radius; dx <= radius; dx++) {
          const amount = Math.round(weight((dx - sx / 3) ** 2 + (dy - sy / 3) ** 2));
          if (amount > 0) {
            offsets.push(dy * stride + dx);
            weights.push(amount);
          }
        }
      stamps.push({ offsets: Int32Array.from(offsets), weights: Uint8Array.from(weights) });
    }
  // Five player branches plus the opposing tide. Each carries its own upload buffer.
  const bounds = Array.from({ length: 6 }, () => ({ left: w, top: h, right: -1, bottom: -1 }));
  const regions = [],
    buffers = [];
  const xys = { x: new Float32Array(0), y: new Float32Array(0) };
  const centers = [
    { x: 0, y: 0, n: 0 },
    { x: 0, y: 0, n: 0 },
  ];

  function update(particles, alpha) {
    const count = particles.length;
    if (xys.x.length < count) {
      xys.x = new Float32Array(count + 256);
      xys.y = new Float32Array(count + 256);
    }
    for (const f of field) f.fill(0);
    for (const c of centers) {
      c.x = 0;
      c.y = 0;
      c.n = 0;
    }
    for (const r of bounds) {
      r.left = w;
      r.top = h;
      r.right = -1;
      r.bottom = -1;
    }
    regions.length = 0;
    const back = alpha === undefined ? 0 : 1 - alpha;
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const x = p.x + ((p.prevX ?? p.x) - p.x) * back;
      const y = p.y + ((p.prevY ?? p.y) - p.y) * back;
      xys.x[i] = x;
      xys.y[i] = y;
      const center = centers[p.team];
      center.x += x;
      center.y += y;
      center.n++;
      const fx = Math.max(0, Math.min(w - 1, x * scale));
      const fy = Math.max(0, Math.min(h - 1, y * scale));
      const ix = fx | 0,
        iy = fy | 0;
      const r = bounds[p.team === 0 ? p.slot || 0 : 5];
      if (ix < r.left) r.left = ix;
      if (ix > r.right) r.right = ix;
      if (iy < r.top) r.top = iy;
      if (iy > r.bottom) r.bottom = iy;
      const stamp = stamps[(((fy - iy) * 3) | 0) * 3 + (((fx - ix) * 3) | 0)];
      const base = (iy + pad) * stride + ix + pad,
        dest = field[p.team];
      const offsets = stamp.offsets,
        weights = stamp.weights;
      for (let j = 0; j < offsets.length; j++) dest[base + offsets[j]] += weights[j];
    }
    for (const c of centers)
      if (c.n) {
        c.x /= c.n;
        c.y /= c.n;
      }
    for (const r of bounds)
      if (r.right >= r.left) {
        r.left = Math.max(0, r.left - pad);
        r.top = Math.max(0, r.top - pad);
        r.right = Math.min(w, r.right + pad + 1);
        r.bottom = Math.min(h, r.bottom + pad + 1);
        regions.push(r);
      }
    mergeInkRects(regions);
  }
  function raster(ctx, shade) {
    for (let i = 0; i < regions.length; i++) {
      const r = regions[i],
        rw = r.right - r.left,
        rh = r.bottom - r.top;
      let buffer = buffers[i];
      if (!buffer) {
        const canvas = document.createElement('canvas');
        buffer = buffers[i] = { canvas, ctx: canvas.getContext('2d'), image: null };
      }
      if (!buffer.image || rw > buffer.canvas.width || rh > buffer.canvas.height) {
        const bw = Math.min(w, Math.max(buffer.image?.width || 0, Math.ceil(rw / 32) * 32));
        const bh = Math.min(h, Math.max(buffer.image?.height || 0, Math.ceil(rh / 32) * 32));
        buffer.canvas.width = bw;
        buffer.canvas.height = bh;
        buffer.image = buffer.ctx.createImageData(bw, bh);
      }
      shade(r, buffer.image);
      buffer.ctx.putImageData(buffer.image, 0, 0, 0, 0, rw, rh);
      ctx.drawImage(buffer.canvas, 0, 0, rw, rh, r.left / scale, r.top / scale, rw / scale, rh / scale);
    }
  }
  return { update, raster, field, stride, pad, xys, centers };
}

function inkOutputRatio(w, h, quality) {
  const caps = quality === 2 ? 1.05 : quality === 1 ? 1.35 : 1.75;
  const budget = quality === 2 ? 520000 : quality === 1 ? 820000 : 1220000;
  return Math.min(window.devicePixelRatio || 1, caps, Math.sqrt(budget / Math.max(1, w * h)));
}

// Only these parts of the transparent foreground texture carry obstacle art.
function terrainInkRects(battle, w, h) {
  const rects = [...battle.obstacles, ...battle.gates.filter((gate) => gate.open)].map((r) => ({
    left: Math.max(0, r.x - 7),
    right: Math.min(w, r.x + r.w + 7),
    top: Math.max(0, r.y - 7),
    bottom: Math.min(h, r.y + r.h + 7),
  }));
  return mergeInkRects(rects);
}
function drawInkSlices(ctx, source, rects, w, h) {
  const sx = source.width / w,
    sy = source.height / h;
  for (const r of rects) {
    const rw = r.right - r.left,
      rh = r.bottom - r.top;
    ctx.drawImage(source, r.left * sx, r.top * sy, rw * sx, rh * sy, r.left, r.top, rw, rh);
  }
}

// The chart is baked once per basin. Only the liquid, instruments and drifting plankton animate.
function createArenaRenderer(canvas, world) {
  let surface, previousWidth, previousHeight;
  return {
    render(battle, frame) {
      const size = battle.world || world;
      if (!surface || previousWidth !== size.width || previousHeight !== size.height) {
        surface = createChartSurface(canvas, size);
        previousWidth = size.width;
        previousHeight = size.height;
      }
      surface.render(battle, frame);
    },
  };
}

function createChartSurface(canvas, world) {
  'use strict';
  const width = world.width,
    height = world.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  const tau = Math.PI * 2;
  const teams = ['#5ff3d7', '#ff986e'];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const madeCanvas = () => document.createElement('canvas');
  const bed = madeCanvas(),
    relief = madeCanvas();
  let fieldScale, fw, fh, pad, stride, field, density, tier;
  let terrainSlices = [];
  function configureDensity(quality) {
    tier = quality;
    fieldScale = quality === 2 ? 0.51 : quality === 1 ? 0.63 : 0.74;
    fw = Math.round(width * fieldScale);
    fh = Math.round(height * fieldScale);
    const factor = fieldScale / 0.82;
    density = createInkDensity(
      fw,
      fh,
      fieldScale,
      Math.ceil(6 * factor),
      (d2) => 168 * Math.max(0, 1 - d2 / (35 * factor * factor)) ** 3
    );
    ({ field, pad, stride } = density);
  }

  let oldLevel = -1,
    oldBattle,
    oldWidth,
    oldHeight;
  let inkX = 0,
    inkY = 0,
    touched = false,
    markerAge = 4,
    oldTime = 0;
  let gatesKey = '',
    motes = [],
    rotated = false;

  function randomStream(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }
  function path(g, points, fill, stroke, size = 1, close = true) {
    g.beginPath();
    g.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
    if (close) g.closePath();
    if (fill) {
      g.fillStyle = fill;
      g.fill();
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = size;
      g.stroke();
    }
  }
  function arc(g, x, y, r, from, to, color, size) {
    if (r <= 0) return;
    g.beginPath();
    g.arc(x, y, r, from, to);
    if (size) {
      g.lineWidth = size;
      g.strokeStyle = color;
      g.stroke();
    } else {
      g.fillStyle = color;
      g.fill();
    }
  }
  function light(g, x, y, radius, center, edge) {
    const grad = g.createRadialGradient(x, y, 0, x, y, radius);
    grad.addColorStop(0, center);
    grad.addColorStop(1, edge);
    g.fillStyle = grad;
    g.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }
  function depth(x, y, k) {
    const u = x * 0.013,
      v = y * 0.0105,
      t = k * 0.71;
    const p = u + 0.48 * Math.sin(v * 2.2 + t) + 0.18 * Math.cos(u * 3 + v * 1.8);
    const q = v + 0.44 * Math.sin(u * 1.7 - t * 0.7) + 0.15 * Math.cos(v * 3 - u * 1.1);
    return (
      Math.sin(p * 1.08 - q * 0.58 + t) * 0.47 +
      Math.cos(q * 1.44 + p * 0.86 + t * 0.31) * 0.39 +
      Math.sin(p * 2.22 - q * 1.5 + t * 0.56) * 0.13
    );
  }
  function chart(g, level) {
    const rand = randomStream(2071 + level * 7289);
    const water = [
      [8, 35, 47],
      [9, 36, 50],
      [14, 34, 50],
      [7, 35, 49],
      [13, 33, 46],
      [11, 38, 46],
      [14, 32, 49],
      [9, 33, 50],
      [10, 30, 46],
      [13, 30, 46],
    ][level % 10];
    const cell = 4,
      columns = Math.ceil(width / cell) + 1,
      rows = Math.ceil(height / cell) + 1;
    const values = new Float32Array(columns * rows);
    const painted = madeCanvas();
    painted.width = columns;
    painted.height = rows;
    const small = painted.getContext('2d'),
      tone = small.createImageData(columns, rows);
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < columns; x++) {
        const i = y * columns + x,
          n = depth(x * cell, y * cell, level);
        values[i] = n;
        const h = n * 0.52 + 0.42;
        const vignette = Math.hypot((x / columns - 0.51) * 1.25, (y / rows - 0.5) * 0.85);
        const top = Math.max(0, 1 - ((x / columns) * 0.5 + y / rows)) * 0.7;
        tone.data[i * 4] = water[0] + h * 5 - vignette * 5;
        tone.data[i * 4 + 1] = water[1] + h * 20 - vignette * 13 + top * 5;
        tone.data[i * 4 + 2] = water[2] + h * 19 - vignette * 12 + top * 7;
        tone.data[i * 4 + 3] = 255;
      }
    small.putImageData(tone, 0, 0);
    g.drawImage(painted, 0, 0, width, height);
    // March the same soundings that colour the sea floor. The lines describe a single continuous relief.
    const hits = new Float32Array(8);
    for (let iso = -16; iso <= 18; iso++) {
      const limit = iso / 17;
      g.beginPath();
      for (let y = 0; y < rows - 1; y++)
        for (let x = 0; x < columns - 1; x++) {
          const i = y * columns + x,
            a = values[i],
            b = values[i + 1],
            c = values[i + columns + 1],
            d = values[i + columns];
          let count = 0;
          if (a < limit !== b < limit) {
            hits[count++] = (x + (limit - a) / (b - a)) * cell;
            hits[count++] = y * cell;
          }
          if (b < limit !== c < limit) {
            hits[count++] = (x + 1) * cell;
            hits[count++] = (y + (limit - b) / (c - b)) * cell;
          }
          if (d < limit !== c < limit) {
            hits[count++] = (x + (limit - d) / (c - d)) * cell;
            hits[count++] = (y + 1) * cell;
          }
          if (a < limit !== d < limit) {
            hits[count++] = x * cell;
            hits[count++] = (y + (limit - a) / (d - a)) * cell;
          }
          for (let j = 0; j < count; j += 4) {
            g.moveTo(hits[j], hits[j + 1]);
            g.lineTo(hits[j + 2], hits[j + 3]);
          }
        }
      g.strokeStyle = iso % 5 ? 'rgba(97,175,174,.125)' : 'rgba(127,196,189,.25)';
      g.lineWidth = iso % 5 ? 0.45 : 0.68;
      g.stroke();
    }
    // Sparse paper grain, stone chips and flecks of marine snow embedded in the survey.
    for (let i = 0; i < 7800; i++) {
      const x = rand() * width,
        y = rand() * height,
        v = rand();
      g.fillStyle =
        v < 0.38 ? 'rgba(1,11,19,.16)' : v > 0.97 ? 'rgba(153,217,200,.25)' : 'rgba(138,196,188,.065)';
      g.fillRect(x, y, v > 0.98 ? 1 : 0.55, v > 0.98 ? 0.8 : 0.55);
    }
    for (let i = 0; i < 5; i++) {
      const x = (i % 2 ? width - 3 : 2) + (rand() - 0.5) * 25,
        y = 36 + (height - 60) * rand();
      drawFan(g, x, y, rand);
    }
    // Survey registration crosses and soundings follow the border of the playable sheet.
    g.beginPath();
    for (let x = 30; x < width; x += 60)
      for (let y = 28; y < height; y += 60) {
        g.moveTo(x - 2.1, y);
        g.lineTo(x + 2.1, y);
        g.moveTo(x, y - 2.1);
        g.lineTo(x, y + 2.1);
      }
    g.strokeStyle = 'rgba(150,206,204,.34)';
    g.lineWidth = 0.55;
    g.stroke();
    g.font = '6px ui-monospace,monospace';
    g.fillStyle = 'rgba(152,196,194,.46)';
    g.textBaseline = 'middle';
    for (let i = 0; i < 5; i++) {
      const x = 25 + rand() * (width - 72),
        y = 31 + i * ((height - 49) / 5) + rand() * 24;
      g.save();
      g.translate(x, y);
      if (rotated) g.rotate(-Math.PI / 2);
      g.fillText('· ' + (26 + level * 8 + Math.floor((depth(x, y, level) + 1.1) * 29)) + 'ᵐ', 0, 0);
      g.restore();
    }
    g.beginPath();
    for (let x = 8; x < width; x += 8) {
      const n = x % 40 === 0 ? 4 : 2;
      g.moveTo(x, 1);
      g.lineTo(x, n + 1);
      g.moveTo(x, height - 1);
      g.lineTo(x, height - 1 - n);
    }
    for (let y = 8; y < height; y += 8) {
      const n = y % 40 === 0 ? 4 : 2;
      g.moveTo(1, y);
      g.lineTo(n + 1, y);
      g.moveTo(width - 1, y);
      g.lineTo(width - 1 - n, y);
    }
    g.strokeStyle = 'rgba(151,208,210,.42)';
    g.lineWidth = 0.65;
    g.stroke();
    g.strokeStyle = 'rgba(133,193,196,.38)';
    g.lineWidth = 0.8;
    g.strokeRect(0.8, 0.8, width - 1.6, height - 1.6);
    // Corner fiducials keep their crisp line weight at different screen sizes.
    for (const [x, y, dx, dy] of [
      [5, 5, 1, 1],
      [width - 5, 5, -1, 1],
      [5, height - 5, 1, -1],
      [width - 5, height - 5, -1, -1],
    ]) {
      path(
        g,
        [
          [x + dx * 10, y],
          [x, y],
          [x, y + dy * 10],
        ],
        null,
        'rgba(164,226,216,.68)',
        0.9,
        false
      );
      g.fillStyle = '#abd8c9';
      g.fillRect(x - 0.6, y - 0.6, 1.2, 1.2);
    }
    motes = Array.from({ length: 20 }, () => ({
      x: rand() * width,
      y: rand() * height,
      r: 0.35 + rand() * 0.65,
      phase: rand() * tau,
      speed: 0.75 + rand() * 2.1,
    }));
  }
  function drawFan(g, x, y, rand) {
    // Low-contrast sea fans are part of the chart, like an etched naturalist's plate.
    g.beginPath();
    for (let i = -4; i <= 4; i++) {
      const angle = -1.3 + i * 0.22 + (x > width / 2 ? -0.54 : 0.22);
      const reach = (16 + rand() * 11) * (1 - Math.abs(i) * 0.045);
      const ex = x + Math.cos(angle) * reach,
        ey = y + Math.sin(angle) * reach;
      g.moveTo(x, y);
      g.quadraticCurveTo(x + (ex - x) * 0.35, y + (ey - y) * 0.6, ex, ey);
      for (let j = 2; j <= 5; j++) {
        const t = j / 6,
          bx = x + (ex - x) * t,
          by = y + (ey - y) * t;
        for (const side of [-1, 1]) {
          const a = angle + side * 0.6,
            len = 3.8 * (1.6 - t);
          g.moveTo(bx, by);
          g.lineTo(bx + Math.cos(a) * len, by + Math.sin(a) * len);
        }
      }
    }
    g.lineWidth = 0.65;
    g.strokeStyle = 'rgba(115,184,170,.24)';
    g.stroke();
  }
  function island(g, b, i, level) {
    const { x, y, w, h } = b,
      bevel = Math.min(6, w * 0.16, h * 0.19);
    const v = bevel,
      rand = randomStream((i + 1) * 1239 + level * 863 + 90);
    const rim = [
      [x + v, y],
      [x + w - v, y],
      [x + w, y + v],
      [x + w, y + h - v],
      [x + w - v, y + h],
      [x + v, y + h],
      [x, y + h - v],
      [x, y + v],
    ];
    g.save();
    g.translate(0, 3);
    path(g, rim, 'rgba(1,10,18,.53)');
    g.translate(0, -3);
    const grad = g.createLinearGradient(x, y, x + w * 0.32, y + h);
    grad.addColorStop(0, '#54767c');
    grad.addColorStop(0.14, '#486a72');
    grad.addColorStop(0.64, '#365262');
    grad.addColorStop(1, '#283f4e');
    path(g, rim, grad, '#122e3a', 1.8);
    g.clip();
    const top = rim.map(([px, py]) => [
      x + 2 + (px - x) * ((w - 4) / w),
      y + 1 + (py - y) * ((h - 5) / h),
    ]);
    path(g, top, null, 'rgba(167,204,194,.43)', 0.8);
    path(g, [rim[7], rim[0], rim[1], rim[2]], null, 'rgba(183,227,210,.72)', 1.5, false);
    path(g, [rim[3], rim[4], rim[5], rim[6]], null, '#172f41', 2.5, false);
    // Exposed basalt strata break up the silhouette without changing its collision footprint.
    for (let s = 0; s < Math.max(6, Math.ceil((w * h) / 48)); s++) {
      const px = x + rand() * w,
        py = y + rand() * h,
        len = 2.5 + rand() * 10;
      path(
        g,
        [
          [px, py],
          [px + len * 0.58, py - 0.3],
          [px + len, py - 1.5],
        ],
        null,
        rand() < 0.48 ? 'rgba(157,192,184,.24)' : 'rgba(11,30,42,.26)',
        0.5,
        false
      );
    }
    for (let xx = x + Math.min(17, w * 0.48); xx < x + w - 6; xx += 29 + rand() * 24) {
      const at = 0.36 + rand() * 0.35;
      const seam = [
        [xx, y + 1],
        [xx - 3, y + h * at * 0.5],
        [xx + 2.3, y + h * at],
        [xx + 0.5, y + h * at + 2],
        [xx + 4, y + h - 2],
      ];
      path(g, seam, null, 'rgba(13,35,47,.57)', 1, false);
      path(
        g,
        seam.map(([a, c]) => [a - 0.8, c]),
        null,
        'rgba(173,200,181,.22)',
        0.55,
        false
      );
    }
    g.restore();
  }
  function shutter(g, gate) {
    const { x, y, w, h, open } = gate;
    g.save();
    g.translate(x + w / 2, y + h / 2);
    if (h > w) g.rotate(Math.PI / 2);
    const length = Math.max(w, h),
      breadth = Math.min(w, h),
      l = length / 2,
      q = breadth / 2;
    if (open) {
      g.setLineDash([2, 3]);
      path(
        g,
        [
          [-l, 0],
          [l, 0],
        ],
        null,
        'rgba(131,237,209,.47)',
        0.85,
        false
      );
      g.setLineDash([]);
      for (const side of [-1, 1]) {
        const tx = side * (l - 3);
        path(
          g,
          [
            [tx, -q + 1],
            [tx + side * 3, -q + 1],
            [tx + side * 3, q - 1],
            [tx, q - 1],
          ],
          '#456c72',
          '#87b8ae',
          0.6
        );
        path(
          g,
          [
            [tx - side * 2, -q * 0.46],
            [tx - side * 4, 0],
            [tx - side * 2, q * 0.46],
          ],
          null,
          '#74cdb7',
          1,
          false
        );
      }
    } else {
      const stripe = g.createLinearGradient(0, -q, 0, q);
      stripe.addColorStop(0, '#97936e');
      stripe.addColorStop(0.22, '#797e70');
      stripe.addColorStop(0.62, '#626858');
      stripe.addColorStop(1, '#454b45');
      g.fillStyle = 'rgba(1,11,17,.6)';
      g.fillRect(-l, -q + 2, length, breadth + 1);
      g.fillStyle = stripe;
      g.fillRect(-l, -q, length, breadth);
      g.beginPath();
      g.rect(-l + 2, -q + 2, length - 4, breadth - 4);
      g.clip();
      g.strokeStyle = '#263e45';
      g.lineWidth = 2.8;
      g.beginPath();
      for (let xx = -l - breadth; xx < l; xx += 7) {
        g.moveTo(xx, q);
        g.lineTo(xx + breadth, -q);
      }
      g.stroke();
      path(
        g,
        [
          [-l, -q + 2],
          [l, -q + 2],
        ],
        null,
        '#d7c08b',
        1.3,
        false
      );
      g.fillStyle = '#d6be84';
      g.fillRect(-3, -1.4, 6, 2.8);
    }
    g.restore();
  }
  function proceduralRelief(battle, level) {
    relief.width = bed.width;
    relief.height = bed.height;
    const g = relief.getContext('2d');
    g.setTransform(relief.width / width, 0, 0, relief.height / height, 0, 0);
    terrainSlices = terrainInkRects(battle, width, height);
    const gates = battle.gates || [];
    (battle.obstacles || []).forEach((b, i) => {
      if (b.gate || gates.includes(b)) return;
      island(g, b, i, level);
    });
    for (const gate of gates) shutter(g, gate);
  }
  function rebuild(battle, level, cw, ch) {
    const scale = Math.min(
      1.95,
      Math.max(1, cw / width, ch / height) * Math.min(1.7, window.devicePixelRatio || 1)
    );
    bed.width = Math.ceil(width * scale);
    bed.height = Math.ceil(height * scale);
    const g = bed.getContext('2d');
    g.setTransform(bed.width / width, 0, 0, bed.height / height, 0, 0);
    chart(g, level);
    proceduralRelief(battle, level);
    gatesKey = (battle.gates || []).map((gate) => (gate.open ? 1 : 0)).join('');
  }

  function drawInlet(pump, index, time, active) {
    const { x, y, owner, capture } = pump,
      r = pump.r || 24;
    const color = teams[owner] || '#a5c9c0';
    const fillColor = pump.fillColor || (
      owner === 0
        ? 'rgba(59,213,182,.10)'
        : owner === 1
          ? 'rgba(249,133,88,.13)'
          : 'rgba(135,196,182,.055)');
    ctx.save();
    ctx.translate(x, y);
    if (active) {
      light(ctx, 0, 0, r * 1.65, 'rgba(220,193,117,.15)', 'rgba(203,194,127,0)');
      arc(ctx, 0, 0, r - 1, 0, tau, 'rgba(236,211,144,.48)', 0.9);
      for (let j = 0; j < 3; j++) {
        const a = -Math.PI / 2 + (j * tau) / 3;
        arc(ctx, 0, 0, r + 1.8, a + 0.04, a + 0.68, '#e7d495', 1.4);
      }
    }
    arc(ctx, 0, 0, r, 0, tau, fillColor);
    ctx.setLineDash([1.25, 3.6]);
    arc(ctx, 0, 0, r, 0, tau, owner < 0 ? 'rgba(193,216,196,.63)' : color, 0.85);
    ctx.setLineDash([]);
    const symbolR = Math.min(10.2, r * 0.41);
    if (active) {
      const k = (time * 0.48 + index * 0.34) % 1;
      ctx.globalAlpha = 0.28 * (1 - k);
      arc(ctx, 0, 0, r + 1 + k * 8, 0, tau, '#9dfcda', 1);
      ctx.globalAlpha = 1;
    }
    for (let j = 0; j < 4; j++) {
      const a = (j * Math.PI) / 2 + Math.PI / 4;
      arc(ctx, 0, 0, r - 0.4, a - 0.14, a + 0.14, color, 1.5);
    }
    if (Math.abs(capture || 0) > 0.01)
      arc(
        ctx,
        0,
        0,
        r + 1.5,
        -Math.PI / 2,
        -Math.PI / 2 + tau * Math.abs(capture),
        pump.captureColor || (capture > 0 ? teams[0] : teams[1]),
        2.25
      );
    // The turbine hub stays visible when a pump is submerged by a large ink body.
    light(ctx, 0, 0, symbolR * 2.4, 'rgba(119,207,183,.19)', 'rgba(53,170,158,0)');
    const oct = [];
    for (let i = 0; i < 8; i++)
      oct.push([Math.cos((tau * (i + 0.5)) / 8) * symbolR, Math.sin((tau * (i + 0.5)) / 8) * symbolR]);
    path(ctx, oct, '#19383e', color, 1.05);
    arc(ctx, 0, 0, symbolR * 0.72, 0, tau, '#0c2933');
    ctx.rotate(time * (owner < 0 ? 0.13 : 0.85) + index);
    for (let i = 0; i < 3; i++) {
      ctx.rotate(tau / 3);
      ctx.beginPath();
      ctx.moveTo(1.2, -0.5);
      ctx.quadraticCurveTo(6.2, -1.8, 4.25, -5);
      ctx.quadraticCurveTo(1.4, -5, -0.9, -1.6);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
    }
    arc(ctx, 0, 0, 1.45, 0, tau, '#e7f4d5');
    ctx.restore();
  }
  function pumpMark(p, index, time, kind) {
    const radius = p.r || 24;
    if (!p.active && !p.done && kind !== 'relay') return;
    const color = p.active ? '#ffe4a5' : p.done ? teams[0] : '#9db4b1';
    const x = p.x,
      y = p.y;
    if (p.active) {
      ctx.save();
      const ring = radius + 4.5;
      for (let j = 0; j < 4; j++) {
        const a = Math.PI / 4 + (j * Math.PI) / 2,
          c = Math.cos(a),
          s = Math.sin(a);
        const d = ring + 2 + 1.45 * Math.sin(time * 3);
        path(
          ctx,
          [
            [x + c * (d + 3) - s * 2, y + s * (d + 3) + c * 2],
            [x + c * d, y + s * d],
            [x + c * (d + 3) + s * 2, y + s * (d + 3) - c * 2],
          ],
          null,
          color,
          1.05,
          false
        );
      }
      ctx.restore();
    }
    if (kind === 'relay' || p.done) {
      const below = y - radius < 14;
      const ty = below ? y + radius + 9 : y - radius - 9;
      const tag = p.done ? '✓' : String(index + 1).padStart(2, '0');
      ctx.save();
      ctx.translate(x, ty);
      if (rotated) ctx.rotate(-Math.PI / 2);
      ctx.font = 'bold 9.2px ui-monospace,monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      const w = 20,
        h = 12;
      path(
        ctx,
        [
          [-w / 2 + 2, -h / 2],
          [w / 2 - 2, -h / 2],
          [w / 2, -h / 2 + 2],
          [w / 2, h / 2],
          [-w / 2, h / 2],
          [-w / 2, -h / 2 + 2],
        ],
        '#17333b',
        color,
        0.65
      );
      ctx.fillStyle = color;
      ctx.fillText(tag, 0, 0.35);
      ctx.restore();
    }
  }

  const spectral = [new Uint8Array(8192 * 3), new Uint8Array(8192 * 3)];
  // Colour ramps are indexed by density and local surface normal, once per liquid pixel.
  for (let t = 0; t < 2; t++) {
    const ramp = spectral[t],
      core = t ? [238, 94, 54] : [9, 177, 157],
      rim = t ? [255, 187, 124] : [106, 250, 216];
    for (let density = 0; density < 128; density++)
      for (let normal = 0; normal < 64; normal++) {
        const edge = Math.exp(-density * 0.044),
          n = (normal - 25) / 37;
        const flank = Math.max(0, 1 - n * n * 1.4);
        const gloss = Math.max(0, n) ** 3.2 * (0.43 + edge * 0.57);
        const deep = Math.min(1, density / 94);
        const i = (density * 64 + normal) * 3;
        for (let c = 0; c < 3; c++) {
          let base = core[c] + (rim[c] - core[c]) * (edge * 0.72 + gloss * 0.49);
          base *= 0.83 + 0.13 * flank + 0.1 * n + (1 - deep) * 0.035;
          const reflected = gloss * (c === 2 ? 0.54 : 0.67) + Math.max(0, n - 0.4) * edge * 0.18;
          ramp[i + c] = clamp(base + (255 - base) * reflected, 0, 255);
        }
      }
  }
  const wave = new Float32Array(512);
  for (let i = 0; i < 512; i++) wave[i] = Math.sin((tau * i) / 512);
  const dyeShade = new Uint8Array(128 * 128),
    dyeVeins = new Uint8Array(128 * 128);
  {
    const cells = new Float32Array(32 * 32),
      random = randomStream(8147);
    for (let i = 0; i < cells.length; i++) cells[i] = random();
    function noise(x, y) {
      const ix = Math.floor(x),
        iy = Math.floor(y);
      let u = x - ix,
        v = y - iy;
      u = u * u * (3 - 2 * u);
      v = v * v * (3 - 2 * v);
      const a = cells[(ix & 31) + ((iy & 31) << 5)],
        b = cells[((ix + 1) & 31) + ((iy & 31) << 5)];
      const c = cells[(ix & 31) + (((iy + 1) & 31) << 5)],
        d = cells[((ix + 1) & 31) + (((iy + 1) & 31) << 5)];
      return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
    }
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++) {
        const u = x * 0.25,
          v = y * 0.25;
        const q = noise(u * 0.5, v * 0.5),
          r = noise(u * 0.5 + 8, v * 0.5 + 5);
        const pigment = noise(u * 0.5 + q * 4.6, v * 0.5 + r * 4.8);
        const wisps = noise(u + q * 3.1, v + r * 3.9);
        const dye = 0.72 * pigment + 0.28 * wisps;
        const fil = (1 - Math.min(1, Math.abs(dye - 0.5) * 13)) ** 2;
        const hair = (1 - Math.min(1, Math.abs(dye - 0.59) * 23)) ** 2;
        dyeShade[x + y * 128] = clamp((dye - 0.12) * 326, 0, 255);
        dyeVeins[x + y * 128] = clamp((fil * 0.78 + hair * 0.43) * 255, 0, 255);
      }
  }
  const twistX = new Float32Array(4096),
    twistY = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) {
    const a = 2.15 * Math.exp(-i / 520);
    twistX[i] = Math.cos(a);
    twistY[i] = Math.sin(a);
  }
  const rimSamples = 48;
  const rimRadius = new Float32Array(rimSamples),
    rimCos = new Float32Array(rimSamples),
    rimSin = new Float32Array(rimSamples);
  for (let i = 0; i < rimSamples; i++) {
    rimCos[i] = Math.cos((i * tau) / rimSamples);
    rimSin[i] = Math.sin((i * tau) / rimSamples);
  }
  // Reflect the overhead light strip along the actual boundary of a dense pool.
  // Strands and split fronts keep only their density-field highlights.
  function surfaceGlints(f, ox, oy, t, frozen) {
    if (f[(oy + pad) * stride + ox + pad] < 150) return;
    const point = (i, r) => [(ox + rimCos[i] * r) / fieldScale, (oy + rimSin[i] * r) / fieldScale];
    for (let i = 0; i < rimSamples; i++) {
      let r = 1;
      for (; r < 63; r += 1.65) {
        const px = (ox + rimCos[i] * r) | 0,
          py = (oy + rimSin[i] * r) | 0;
        if (px < 1 || py < 1 || px > fw - 2 || py > fh - 2 || f[(py + pad) * stride + px + pad] < 67)
          break;
      }
      rimRadius[i] = r;
    }
    function glint(start, end, offset, size, color) {
      const outer = [],
        inner = [];
      let last = 0;
      for (let i = start; i <= end; i++) {
        const j = i % rimSamples,
          prev = (j + rimSamples - 1) % rimSamples,
          next = (j + 1) % rimSamples;
        const rad = rimRadius[prev] * 0.22 + rimRadius[j] * 0.56 + rimRadius[next] * 0.22;
        if (rad < 12 || rad > 58 || (last && Math.abs(rad - last) > 4.4)) return;
        const w = Math.sin((Math.PI * (i - start)) / (end - start)) * size;
        outer.push(point(j, rad - offset + w * 0.45));
        inner.push(point(j, rad - offset - w * 0.55));
        last = rad;
      }
      path(ctx, outer.concat(inner.reverse()), color);
    }
    const pearl = frozen
      ? 'rgba(238,253,255,.84)'
      : t
        ? 'rgba(255,237,183,.80)'
        : 'rgba(212,255,228,.86)';
    glint(23, 30, 2, 1.5, pearl);
    glint(31, 35, 2.6, 1.02, pearl);
    glint(23, 28, 4.8, 0.72, t ? 'rgba(255,188,123,.57)' : 'rgba(134,254,227,.62)');
    glint(1, 8, 2.1, 1.13, t ? 'rgba(255,175,100,.60)' : 'rgba(110,248,212,.66)');
  }
  function paintLiquid(battle, time) {
    const particles = battle.particles;
    const f0 = field[0],
      f1 = field[1],
      clock = (time * 17) | 0;
    const freeze = battle.freezeRemaining || 0,
      frost = Math.min(1, freeze * 3.5);
    const originX = [0, 0],
      originY = [0, 0];
    for (let i = 0; i < 2; i++) {
      const c = density.centers[i];
      if (c) {
        originX[i] = (c.x * fieldScale) | 0;
        originY[i] = (c.y * fieldScale) | 0;
      }
    }
    density.raster(ctx, ({ left, top, right, bottom }, image) => {
      const pixels = image.data;
      for (let y = top; y < bottom; y++) {
        let f = (y + pad) * stride + pad + left,
          o = (y - top) * image.width * 4;
        const wy = (y * 3 + clock) & 511;
        for (let x = left; x < right; x++, f++, o += 4) {
          const a = f0[f],
            b = f1[f],
            dom = Math.max(a, b);
          if (dom < 6) {
            pixels[o + 3] = 0;
            continue;
          }
          const t = a < b ? 1 : 0,
            d = t ? f1 : f0,
            other = t ? a : b;
          const nx = d[f + 1] - d[f - 1],
            ny = d[f + stride] - d[f - stride];
          const slope = clamp((nx * 0.64 + ny * 0.83) / (dom * 0.48 + 79), -1, 1);
          const phase = (x * 5 + wy + ((wave[(y * 7 + x * 3 - clock) & 511] * 17) | 0)) & 511;
          const bands = wave[phase] + wave[(x * 9 - y * 5 + clock) & 511] * 0.42;
          const shine = clamp(25 + slope * (17 + 17 * Math.min(1, 155 / dom)) + bands * 3, 0, 63) | 0,
            density = Math.min(127, dom >> 3);
          const si = (density * 64 + shine) * 3,
            ramp = spectral[t];
          // Two warped wave fields fold into filaments like currents in a real drop of ink.
          const u = x - originX[t],
            v = y - originY[t];
          const radius2 = Math.min(4095, u * u + v * v),
            rc = twistX[radius2],
            rs = twistY[radius2];
          const sampleX = ((u * rc - v * rs) * 0.85 + 64 + t * 14 + clock * 0.042) | 0;
          const sampleY = ((u * rs + v * rc) * 0.85 + 64 + clock * 0.049) | 0;
          const texel = (sampleX & 127) + ((sampleY & 127) << 7);
          const pigment = dyeShade[texel] / 255,
            edginess = dyeVeins[texel] / 255;
          const swirl = wave[(u * 5 + v * 4 + clock) & 511],
            eddy = wave[(v * 7 - u * 3 - clock) & 511];
          const fold = swirl * 70 + eddy * 41;
          const phase2 =
            (u * 10 - v * 6 + fold + 79 * wave[(u * 8 + v * 11 + clock / 4) & 511] + clock * 0.23) & 511;
          const k = wave[phase2];
          const vein = Math.max(0, 1 - Math.abs(k - 0.34) * 5.6),
            second = Math.max(0, 1 - Math.abs(k + 0.22) * 9);
          const envelope = 0.62 + 0.32 * wave[(v * 3 + u * 7 + clock / 2) & 511];
          const film = (vein + second * 0.31) * envelope * Math.min(1, dom / 170);
          const inner = Math.min(1, dom / 320);
          const shade = 1 - inner * (0.11 * Math.max(0, k) + 0.29 * (1 - pigment));
          // Foam marks the contested front. An isolated droplet keeps its own team colour.
          const match = other > 25 ? Math.min(1, other / (dom + 12)) : 0;
          const foam =
            match > 0.34 ? Math.min(0.94, (match - 0.34) * 1.57) * Math.min(1, other / 138) : 0;
          const caustic = inner * edginess * (0.47 + 0.45 * envelope);
          let red = ramp[si] * shade + (t ? 20 : 39) * film + (t ? 39 : 89) * caustic;
          let green = ramp[si + 1] * shade + (t ? 34 : 42) * film + (t ? 79 : 83) * caustic;
          let blue = ramp[si + 2] * shade + (t ? 24 : 32) * film + (t ? 46 : 65) * caustic;
          if (t && frost) {
            const edge = Math.max(0, 1 - dom / 370);
            const fracture = Math.min(
              Math.abs(((u * 5 + v * 4 + 2500) % 70) - 35),
              Math.abs(((u * 3 - v * 5 + 2500) % 102) - 51)
            );
            const ice = frost * (0.22 + 0.6 * edge + (fracture < 1.9 ? 0.4 : 0));
            red += (199 - red) * ice;
            green += (240 - green) * ice;
            blue += (255 - blue) * ice;
          }
          pixels[o] = red + (255 - red) * foam;
          pixels[o + 1] = green + (236 - green) * foam;
          pixels[o + 2] = blue + (185 - blue) * foam;
          // Dilute edges reveal the soundings below. Deep pigment remains locally translucent.
          const bodyAlpha = 179 + 28 * inner + 25 * pigment + 15 * caustic;
          pixels[o + 3] = Math.min(bodyAlpha, (dom - 6) * (dom < 33 ? 2.1 : 3.3));
        }
      }
    });
    // Each fleck travels with its droplet. Slim, curved glints reveal the local velocity.
    for (let t = 0; t < 2; t++) {
      ctx.beginPath();
      for (let i = 0; i < particles.length; i += 7) {
        const p = particles[i];
        if (p.team !== t) continue;
        const x = density.xys.x[i],
          y = density.xys.y[i];
        const j = (((y * fieldScale) | 0) + pad) * stride + ((x * fieldScale) | 0) + pad;
        if (field[t][j] < 60) continue;
        const speed = Math.abs(p.vx || 0) + Math.abs(p.vy || 0),
          fac = speed > 5 ? Math.min(0.055, 3.2 / speed) : 0;
        const dx = p.vx * fac || 1.25,
          dy = p.vy * fac || -0.45;
        ctx.moveTo(x - dx * 0.58, y - dy * 0.58);
        ctx.quadraticCurveTo(x + dy * 0.23, y - dx * 0.23, x + dx * 0.37, y + dy * 0.37);
      }
      ctx.strokeStyle = t ? 'rgba(255,225,169,.53)' : 'rgba(183,255,221,.55)';
      ctx.lineWidth = 0.8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    // Pinprick bubbles on the free surface give a dense, still pool a readable liquid silhouette.
    for (let t = 0; t < 2; t++) {
      const center = density.centers[t];
      if (!center || !battle.counts[t]) continue;
      const ox = originX[t],
        oy = originY[t],
        f = field[t];
      if (f[(oy + pad) * stride + ox + pad] < 110) continue;
      surfaceGlints(f, ox, oy, t, t === 1 && frost > 0);
      for (let j = 0; j < 9; j++) {
        const angle = j * 2.39996 + t * 1.8 + 0.06 * wave[(clock + j * 31) & 511],
          dx = Math.cos(angle),
          dy = Math.sin(angle);
        let radius = 8;
        for (; radius < 47; radius += 1.35) {
          const px = (ox + dx * radius) | 0,
            py = (oy + dy * radius) | 0;
          if (px < 1 || py < 1 || px > fw - 2 || py > fh - 2) break;
          if (f[(py + pad) * stride + px + pad] < 35) break;
        }
        if (radius < 12 || radius >= 47) continue;
        const gap = 2.25 + 1.2 * wave[(j * 81 + clock) & 511],
          rr = (j % 3 === 0 ? 1.72 : 1.04) + (j % 2) * 0.2;
        const x = (ox + dx * (radius + gap)) / fieldScale,
          y = (oy + dy * (radius + gap)) / fieldScale;
        arc(ctx, x, y, rr, 0, tau, t ? '#e88b61' : '#48c7b0');
        arc(ctx, x - rr * 0.31, y - rr * 0.38, rr * 0.36, 0, tau, t ? '#ffe4ad' : '#d3ffdd');
      }
    }
  }
  function renderTarget(point, age, pulling, primary, pump) {
    if (!point) return;
    const { x, y } = point,
      r = pulling ? 10.5 : 8.5;
    ctx.save();
    ctx.translate(x, y);
    const ringColor = primary ? '#baffdd' : '#abeee0';
    const under = pump ? 5.5 : 0;
    if (age < 0.6) {
      ctx.globalAlpha = (1 - age / 0.6) * 0.6;
      arc(ctx, 0, 0, 13 + under + age * 33, 0, tau, ringColor, 0.9);
    }
    ctx.globalAlpha = pulling ? 1 : 0.78;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI * 0.5 + 0.17;
      arc(ctx, 0, 0, r + under, a, a + 0.66, '#10393b', 2.8);
      arc(ctx, 0, 0, r + under, a, a + 0.66, ringColor, 1.2);
    }
    if (!pump) {
      arc(ctx, 0, 0, 2.5, 0, tau, 'rgba(9,54,54,.7)');
      arc(ctx, 0, 0, 1.4, 0, tau, '#e6ffe0');
    }
    ctx.restore();
  }
  function reinforcementRipples(wave, time) {
    const { x, y } = wave;
    ctx.save();
    light(ctx, x, y, 28, 'rgba(245,107,66,.20)', 'rgba(245,107,66,0)');
    for (let i = 0; i < 2; i++) {
      const p = (time * 0.7 + i * 0.5) % 1;
      ctx.globalAlpha = 0.8 * (1 - p);
      arc(ctx, x, y, 7 + p * 23, 0, tau, '#ff946d', 1.3);
    }
    ctx.globalAlpha = 0.95;
    for (let i = 0; i < 4; i++) {
      const a = (i * tau) / 4,
        c = Math.cos(a),
        s = Math.sin(a);
      path(
        ctx,
        [
          [x + c * 17 + s * 2, y + s * 17 - c * 2],
          [x + c * 20, y + s * 20],
          [x + c * 17 - s * 2, y + s * 17 + c * 2],
        ],
        null,
        '#ff9676',
        1.1,
        false
      );
    }
    ctx.restore();
  }
  function drawCrystal(crystal, time, freeze) {
    if (!crystal) return;
    const { x, y, taken } = crystal;
    ctx.save();
    ctx.translate(x, y);
    if (taken) {
      const age = 3 - freeze;
      if (freeze > 0 && age >= 0 && age < 0.66) {
        const k = age / 0.66;
        ctx.globalAlpha = (1 - k) * 0.85;
        arc(ctx, 0, 0, 8 + k * 35, 0, tau, '#b5edff', 1.4);
        for (let i = 0; i < 6; i++) {
          const a = (i * tau) / 6 + 0.26,
            c = Math.cos(a),
            s = Math.sin(a);
          path(
            ctx,
            [
              [c * (9 + k * 23), s * (9 + k * 23)],
              [c * (13 + k * 28), s * (13 + k * 28)],
            ],
            null,
            '#d9f9ff',
            1.5,
            false
          );
        }
      }
      ctx.restore();
      return;
    }
    const glow = 0.5 + 0.5 * Math.sin(time * 2.6),
      rise = -0.8 - glow * 1.15;
    light(ctx, 0, 0, 21, 'rgba(115,202,255,.22)', 'rgba(89,183,252,0)');
    ctx.save();
    ctx.scale(1, 0.36);
    arc(ctx, 0, 4, 10, 0, tau, 'rgba(9,29,48,.65)');
    arc(ctx, 0, 4, 10, 0, tau, 'rgba(137,218,246,.60)', 1.4);
    ctx.restore();
    ctx.translate(0, rise - 1.5);
    const silhouette = [
      [0, -10.5],
      [5.8, -3.6],
      [6.2, 3],
      [0, 10.4],
      [-5.6, 4],
      [-6, -2.6],
    ];
    path(ctx, silhouette, '#51abd2', '#d9f5ff', 0.95);
    path(
      ctx,
      [
        [0, -10],
        [0.85, -2.6],
        [-2.5, 2],
        [-5.6, -2.4],
      ],
      '#e2faff'
    );
    path(
      ctx,
      [
        [0, -10],
        [5.6, -3.6],
        [0.85, -2.6],
      ],
      '#a5ebff'
    );
    path(
      ctx,
      [
        [0.85, -2.6],
        [5.65, -3.5],
        [6.1, 2.9],
        [0, 10],
      ],
      '#67bbef'
    );
    path(
      ctx,
      [
        [-2.5, 2],
        [0.85, -2.6],
        [0, 10],
        [-5.3, 3.8],
      ],
      '#92dcf9'
    );
    path(
      ctx,
      [
        [-2.5, 2],
        [0, 10],
        [0.85, -2.6],
      ],
      '#347ca9'
    );
    ctx.globalAlpha = 0.55 + glow * 0.4;
    path(
      ctx,
      [
        [8, -8],
        [11, -8],
        [12, -11],
        [12.7, -8.2],
        [15.3, -7.3],
        [12.4, -6.6],
        [11.7, -4],
        [11, -6.8],
      ],
      '#e9faff'
    );
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 8px system-ui,sans-serif';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#103246';
    ctx.lineWidth = 2.8;
    const labelY = y > height - 26 ? -18 : 17;
    if (rotated) ctx.rotate(-Math.PI / 2);
    ctx.strokeText('凝潮', 0, labelY);
    ctx.fillStyle = '#c7edff';
    ctx.fillText('凝潮', 0, labelY);
    ctx.restore();
  }
  function frozenFlecks(battle, freeze) {
    if (!freeze) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, freeze * 3) * 0.83;
    ctx.beginPath();
    let serial = 0;
    for (let i = 0; i < battle.particles.length; i++) {
      const p = battle.particles[i];
      if (p.team !== 1) continue;
      if (serial++ % 69 !== 20) continue;
      const x = density.xys.x[i],
        y = density.xys.y[i];
      const r = 2.35 + (i % 3) * 0.32;
      for (let branch = 0; branch < 3; branch++) {
        const a = (branch * Math.PI) / 3 + 0.15 + (i % 7) * 0.1,
          c = Math.cos(a),
          s = Math.sin(a);
        ctx.moveTo(x - c * r, y - s * r);
        ctx.lineTo(x + c * r, y + s * r);
      }
    }
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = '#e1faff';
    ctx.stroke();
    ctx.restore();
  }
  function render(battle, frame = {}) {
    const cw = frame.width || canvas.clientWidth || width,
      ch = frame.height || canvas.clientHeight || height;
    const quality = frame.quality || 0;
    if (quality !== tier) configureDensity(quality);
    const dpr = inkOutputRatio(cw, ch, quality),
      pw = Math.max(1, Math.round(cw * dpr)),
      ph = Math.max(1, Math.round(ch * dpr));
    const level = frame.levelIndex || 0,
      time = Number.isFinite(frame.time) ? frame.time : 0;
    const altered = oldBattle !== battle || oldLevel !== level || rotated !== !!frame.rotated;
    rotated = !!frame.rotated;
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    if (cw !== oldWidth || ch !== oldHeight || altered) {
      rebuild(battle, level, cw, ch);
      if (altered) {
        touched = false;
        markerAge = 4;
        oldTime = time;
      }
      oldLevel = level;
      oldBattle = battle;
      oldWidth = cw;
      oldHeight = ch;
    }
    const nowKey = (battle.gates || []).map((gate) => (gate.open ? 1 : 0)).join('');
    if (nowKey !== gatesKey) {
      proceduralRelief(battle, level);
      gatesKey = nowKey;
    }
    density.update(battle.particles, frame.alpha);
    ctx.setTransform(pw / width, 0, 0, ph / height, 0, 0);
    ctx.drawImage(bed, 0, 0, width, height);
    const motTime = frame.reducedMotion ? 0 : time;
    for (const p of motes) {
      const mx = (p.x + Math.sin(motTime * 0.14 + p.phase) * 2 + width) % width;
      const my = (p.y - ((motTime * p.speed) % height) + height) % height;
      arc(ctx, mx, my, p.r, 0, tau, 'rgba(167,222,207,.45)');
    }
    // A dark penumbra under the two main bodies visually lifts the wet ink off the chart.
    if (battle.centers) {
      const total = battle.counts[0] + battle.counts[1] || 1;
      for (let i = 0; i < 2; i++) {
        if (!battle.counts[i]) continue;
        const c = density.centers[i],
          r = 25 + 32 * Math.sqrt(battle.counts[i] / total);
        light(ctx, c.x + 1, c.y + 4, r, 'rgba(2,13,21,.25)', 'rgba(2,13,21,0)');
      }
    }
    const pumps = battle.pumps || [],
      kind = battle.level?.kind;
    for (let i = 0; i < pumps.length; i++) drawInlet(pumps[i], i, motTime, pumps[i].active);
    if (battle.reinforcement?.active) reinforcementRipples(battle.reinforcement, motTime);
    paintLiquid(battle, motTime);
    frozenFlecks(battle, battle.freezeRemaining);
    drawInkSlices(ctx, relief, terrainSlices, width, height);
    drawCrystal(battle.crystal, motTime, battle.freezeRemaining || 0);
    for (let i = 0; i < pumps.length; i++) {
      const p = pumps[i];
      if (Math.abs(p.capture || 0) > 0.04) {
        ctx.save();
        ctx.globalAlpha = 0.9;
        const r = p.r || 24;
        arc(
          ctx,
          p.x,
          p.y,
          r + 1.5,
          -Math.PI / 2,
          -Math.PI / 2 + tau * Math.abs(p.capture),
          p.capture > 0 ? teams[0] : teams[1],
          2
        );
        ctx.restore();
      }
      if (p.active || p.done) {
        const hub = Math.min(10.4, (p.r || 24) * 0.41),
          x = p.x,
          y = p.y;
        arc(ctx, x, y, hub, 0, tau, 'rgba(19,46,46,.91)');
        arc(ctx, x, y, hub, 0, tau, p.active ? '#ffe4a5' : teams[0], 0.95);
        if (p.done)
          path(
            ctx,
            [
              [x - 3.4, y],
              [x - 0.9, y + 2.3],
              [x + 3.7, y - 2.5],
            ],
            null,
            teams[0],
            1.65,
            false
          );
        else {
          const color = '#ffe4a5';
          path(
            ctx,
            [
              [x, y - 3.9],
              [x + 3.5, y],
              [x, y + 3.9],
              [x - 3.5, y],
            ],
            null,
            color,
            1
          );
          arc(ctx, x, y, 1.05, 0, tau, color);
        }
      }
      pumpMark(p, i, motTime, kind);
    }
    drawTrialOverlay(ctx, battle, frame, false);
    if (frame.hasTarget && battle.target) {
      const target = battle.target,
        changed = Math.hypot(target.x - inkX, target.y - inkY) > 21;
      if ((frame.pulling && !touched) || changed) markerAge = 0;
      markerAge += Math.max(0, Math.min(0.1, time - oldTime));
      const points = battle.targets || [target];
      for (let i = 0; i < points.length; i++) {
        const p = points[i],
          onPump = pumps.some((pump) => Math.hypot(p.x - pump.x, p.y - pump.y) < 13);
        renderTarget(p, frame.reducedMotion ? 2 : markerAge, frame.pulling, i === 0, onPump);
      }
      inkX = target.x;
      inkY = target.y;
    }
    touched = !!frame.pulling;
    oldTime = time;
  }
  return { render };
}
