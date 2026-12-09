'use strict';

// Wet pigment drawn in world-aligned tiles. A camera pan never shifts the grain,
// and spreading branches only upload the small rectangles that actually contain dye.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LanLiquid = api;
})(typeof window === 'undefined' ? null : window, function () {
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const TAU = 2 * Math.PI,
    TILE = 24,
    SCALE = 0.82,
    DIM = Math.ceil(800 * SCALE);
  const SIDE = Math.ceil(DIM / TILE),
    W = SIDE * TILE,
    SIZE = W * W;
  const themes = {
    tech: {
      base: [
        [8, 171, 154],
        [238, 105, 61],
        [226, 162, 47],
        [147, 118, 221]
      ],
      rim: [
        [129, 253, 221],
        [255, 202, 141],
        [255, 235, 148],
        [227, 212, 255]
      ],
      main: ['#63ecd4', '#ff9d70', '#f8cb65', '#ccb0ff'],
      gleam: ['#dbffed', '#fff1cb', '#fff9d9', '#f4edff']
    },
    ink: {
      base: [
        [15, 42, 50],
        [145, 43, 29],
        [122, 81, 23],
        [91, 58, 108]
      ],
      rim: [
        [137, 159, 157],
        [219, 151, 110],
        [210, 175, 98],
        [178, 151, 180]
      ],
      main: ['#294951', '#a23e29', '#8d651c', '#70517c'],
      gleam: ['#c3c9b4', '#efc19a', '#e7d29d', '#d1bfd1']
    }
  };
  const sine = new Float32Array(512);
  for (let i = 0; i < 512; i++) sine[i] = Math.sin((i * TAU) / 512);
  const pigment = new Float32Array(128 * 128),
    fiber = new Float32Array(128 * 128),
    grain = new Float32Array(128 * 128);
  function hash(x, y) {
    let h = Math.imul(x + 3079, 374761393) + Math.imul(y + 4999, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function noise(x, y) {
    const a = Math.floor(x),
      b = Math.floor(y);
    let nx = x - a,
      ny = y - b;
    nx *= nx * (3 - 2 * nx);
    ny *= ny * (3 - 2 * ny);
    const t = hash(a, b),
      u = hash(a + 1, b),
      v = hash(a, b + 1),
      w = hash(a + 1, b + 1);
    return (t + (u - t) * nx) * (1 - ny) + (v + (w - v) * nx) * ny;
  }
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const q = noise(x * 0.054, y * 0.054),
        r = noise(5 + y * 0.043, 12 + x * 0.045),
        i = x + y * 128;
      pigment[i] =
        0.65 * noise(x * 0.084 + r * 4.8, y * 0.084 + q * 4.2) +
        0.35 * noise(x * 0.18 + q * 3.2, y * 0.18 + r * 4.1);
      fiber[i] = noise(x * 0.17 + y * 0.32, y * 0.7 - x * 0.21);
      grain[i] = hash(x, y);
    }
  const ramps = themes.tech.base.map((core, team) => {
    const out = new Uint8ClampedArray(128 * 64 * 3),
      rim = themes.tech.rim[team];
    for (let mass = 0; mass < 128; mass++)
      for (let normal = 0; normal < 64; normal++) {
        const edge = Math.exp(-mass * 0.044),
          n = (normal - 25) / 37,
          flank = Math.max(0, 1 - n * n * 1.4);
        const gloss = Math.max(0, n) ** 3.2 * (0.43 + edge * 0.57),
          deep = Math.min(1, mass / 94);
        for (let c = 0; c < 3; c++) {
          const base =
            (core[c] + (rim[c] - core[c]) * (edge * 0.72 + gloss * 0.49)) *
            (0.82 + 0.13 * flank + 0.1 * n + (1 - deep) * 0.035);
          const reflected = gloss * (c === 2 ? 0.55 : 0.68) + Math.max(0, n - 0.4) * edge * 0.18;
          out[(mass * 64 + normal) * 3 + c] = base + (255 - base) * reflected;
        }
      }
    return out;
  });
  const DIV = 3,
    stamps = [];
  for (let sy = 0; sy < DIV; sy++)
    for (let sx = 0; sx < DIV; sx++) {
      const offsets = [],
        weights = [];
      for (let y = -7; y <= 7; y++)
        for (let x = -7; x <= 7; x++) {
          const d2 = (x - sx / DIV) ** 2 + (y - sy / DIV) ** 2;
          const weight = Math.round(164 * Math.max(0, 1 - d2 / 46) ** 2.6);
          if (weight) {
            offsets.push(y * W + x);
            weights.push(weight);
          }
        }
      stamps.push({ offset: Int16Array.from(offsets), weight: Uint8Array.from(weights) });
    }
  function makeBuffer(factory, w, h) {
    let canvas;
    if (factory) canvas = factory(w, h);
    else if (typeof document !== 'undefined') canvas = document.createElement('canvas');
    else if (typeof wx !== 'undefined') canvas = wx.createCanvas();
    if (!canvas) return null;
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }

  function createLiquid(options) {
    const factory = options && options.makeCanvas;
    let skin = options && options.skin === 'ink' ? 'ink' : 'tech';
    let pool = null,
      unavailable = false;
    const ds = Array.from({ length: 4 }, () => new Uint16Array(SIZE));
    const frost = new Uint16Array(SIZE),
      used = new Uint8Array(SIZE);
    const cellList = new Int32Array(SIZE),
      tiles = new Uint8Array(SIDE * SIDE);
    let count = 0,
      xFirst = SIDE,
      xLast = -1,
      yFirst = SIDE,
      yLast = -1;
    const trail = [],
      glintAngles = new Float32Array(48),
      glintX = new Float32Array(48),
      glintY = new Float32Array(48);
    let trailTime = -1;
    for (let i = 0; i < 48; i++) {
      glintX[i] = Math.cos((TAU * i) / 48);
      glintY[i] = Math.sin((TAU * i) / 48);
    }
    function buffer() {
      if (pool || unavailable) return pool;
      try {
        const canvas = makeBuffer(factory, W, W);
        if (canvas) {
          const ctx = canvas.getContext('2d');
          pool = { canvas, ctx, image: ctx.createImageData(TILE, TILE) };
        } else unavailable = true;
      } catch (_) {
        unavailable = true;
      }
      return pool;
    }
    function clear() {
      for (let j = 0; j < count; j++) {
        const i = cellList[j];
        ds[0][i] = ds[1][i] = ds[2][i] = ds[3][i] = frost[i] = used[i] = 0;
      }
      count = 0;
      tiles.fill(0);
      xFirst = SIDE;
      xLast = -1;
      yFirst = SIDE;
      yLast = -1;
    }
    // Seven cells of padding inside the backing store allow stamps near the border
    // to be clipped without wrapping a row onto the opposite side of the map.
    const PAD = 7;
    function at(x, y) {
      return (Math.floor(y * SCALE) + PAD) * W + Math.floor(x * SCALE) + PAD;
    }
    function stamp(points, tr) {
      clear();
      const l = tr.left - 10,
        t = tr.top - 10,
        r = tr.left + tr.w + 10,
        b = tr.top + tr.h + 10;
      for (const p of points) {
        if (p.px < l || p.py < t || p.px > r || p.py > b) continue;
        const x = p.px * SCALE + PAD,
          y = p.py * SCALE + PAD,
          ix = x | 0,
          iy = y | 0,
          base = iy * W + ix;
        const s = stamps[Math.min(2, ((y - iy) * DIV) | 0) * DIV + Math.min(2, ((x - ix) * DIV) | 0)];
        const own = ds[p.team];
        // A narrow wake follows quick droplets and connects the thin advancing front.
        const speed = Math.hypot(p.vx, p.vy);
        const k = !p.frozen && speed > 27 ? Math.min(0.038, 3.6 / speed) : 0;
        const tailX = Math.floor(clamp(p.px - p.vx * k, 1, 798) * SCALE + PAD);
        const tailY = Math.floor(clamp(p.py - p.vy * k, 1, 798) * SCALE + PAD);
        const shift = k ? (tailY - iy) * W + tailX - ix : 0;
        for (let k = 0; k < s.offset.length; k++) {
          const i = base + s.offset[k];
          if (!used[i]) {
            used[i] = 1;
            cellList[count++] = i;
          }
          own[i] += s.weight[k];
          if (shift && s.weight[k] > 5) {
            const j = i + shift;
            if (!used[j]) {
              used[j] = 1;
              cellList[count++] = j;
            }
            own[j] += s.weight[k] >> 2;
          }
          if (p.frozen) frost[i] += s.weight[k];
        }
        const a = Math.max(0, ((Math.min(ix, tailX) - 7) / TILE) | 0),
          z = Math.min(SIDE - 1, ((Math.max(ix, tailX) + 7) / TILE) | 0);
        const u = Math.max(0, ((Math.min(iy, tailY) - 7) / TILE) | 0),
          v = Math.min(SIDE - 1, ((Math.max(iy, tailY) + 7) / TILE) | 0);
        xFirst = Math.min(xFirst, a);
        xLast = Math.max(xLast, z);
        yFirst = Math.min(yFirst, u);
        yLast = Math.max(yLast, v);
        for (let yy = u; yy <= v; yy++) for (let xx = a; xx <= z; xx++) tiles[yy * SIDE + xx] = 1;
      }
    }
    function updateTrail(points, time) {
      if (trailTime < 0 || time < trailTime) {
        trail.length = 0;
        trailTime = time - 0.06;
      }
      if (time - trailTime < 0.052) return;
      trailTime = time;
      const oldest = time - (skin === 'ink' ? 0.68 : 0.36);
      let expired = 0;
      while (expired < trail.length && trail[expired].t < oldest) expired++;
      if (expired) trail.splice(0, expired);
      for (let i = 0; i < points.length; i += 9) {
        const p = points[i],
          speed = Math.hypot(p.vx, p.vy);
        if (speed < 20 || p.frozen) continue;
        const k = Math.min(0.085, 7.5 / speed);
        trail.push({ x: p.px, y: p.py, dx: p.vx * k, dy: p.vy * k, t: time, team: p.team });
      }
    }
    function drawTrail(ctx, points, time, tr) {
      updateTrail(points, time);
      const palette = themes[skin];
      ctx.save();
      ctx.lineCap = 'round';
      // Age buckets allow the hundreds of hairlines to be drawn in very few strokes.
      for (let team = 0; team < 4; team++)
        for (let older = 0; older < 2; older++) {
          ctx.beginPath();
          for (const a of trail) {
            if (
              a.team !== team ||
              Number(time - a.t > 0.21) !== older ||
              a.x < tr.left - 10 ||
              a.x > tr.left + tr.w + 10 ||
              a.y < tr.top - 10 ||
              a.y > tr.top + tr.h + 10
            )
              continue;
            ctx.moveTo(a.x - a.dx * 1.8, a.y - a.dy * 1.8);
            ctx.quadraticCurveTo(a.x - a.dx * 0.75 + a.dy * 0.15, a.y - a.dy * 0.75 - a.dx * 0.15, a.x, a.y);
          }
          ctx.strokeStyle = palette.main[team];
          ctx.globalAlpha = (skin === 'ink' ? 0.15 : 0.14) * (older ? 0.46 : 1);
          ctx.lineWidth = skin === 'ink' ? (older ? 1.12 : 2.35) : older ? 0.66 : 1.65;
          ctx.stroke();
        }
      ctx.restore();
    }
    function shade(ctx, centers, time, tr) {
      const raster = buffer();
      if (!raster) return;
      const tile = raster.image,
        pixels = tile.data,
        ink = skin === 'ink',
        clock = (time * 17) | 0;
      // Texture coordinates follow the branch, paper texture stays fixed in the world.
      const origins = centers.map((group) => {
        const p = group[0].n ? group[0] : group[1];
        return {
          x: (p.x * SCALE + PAD) | 0,
          y: (p.y * SCALE + PAD) | 0,
          split: group[0].n > 0 && group[1].n > 0,
          bx: (group[1].x * SCALE + PAD) | 0,
          by: (group[1].y * SCALE + PAD) | 0
        };
      });
      for (let ty = yFirst; ty <= yLast; ty++) {
        for (let tx = xFirst; tx <= xLast; tx++) {
          if (!tiles[ty * SIDE + tx]) continue;
          let o = 0;
          for (let ly = 0; ly < TILE; ly++) {
            const y = ty * TILE + ly;
            let idx = y * W + tx * TILE;
            for (let lx = 0; lx < TILE; lx++, idx++, o += 4) {
              const x = tx * TILE + lx;
              let team = 0,
                mass = ds[0][idx],
                second = 0;
              for (let j = 1; j < centers.length; j++) {
                const val = ds[j][idx];
                if (val > mass) {
                  second = mass;
                  mass = val;
                  team = j;
                } else if (val > second) second = val;
              }
              if (mass < 6) {
                pixels[o + 3] = 0;
                continue;
              }
              const d = ds[team],
                dx = d[idx + 1] - d[idx - 1],
                dy = d[idx + W] - d[idx - W];
              const origin = origins[team];
              let u = x - origin.x,
                v = y - origin.y;
              if (origin.split) {
                const bx = x - origin.bx,
                  by = y - origin.by;
                if (bx * bx + by * by < u * u + v * v) {
                  u = bx;
                  v = by;
                }
              }
              const wx = (x & 127) + ((y & 127) << 7);
              const inner = mass / (mass + 130),
                phase = (u * 4 + v * 6 + clock) & 511,
                swirl = sine[phase] + 0.45 * sine[(u * 8 - v * 5 - clock) & 511];
              const sample =
                ((u + 51 + team * 19 + sine[(v * 7 + u * 2 + clock / 3) & 511] * 8) & 127) +
                (((v + 47 + sine[(u * 8 - v * 4 - clock / 4) & 511] * 9) & 127) << 7);
              const wash = pigment[sample],
                line = Math.max(0, 1 - Math.abs(wash - 0.55) * 16);
              const edge = Math.min(1, 90 / mass);
              let red, green, blue, alpha;
              if (ink) {
                const tideLine = Math.max(0, 1 - Math.abs(mass - 107) / 88) * (0.13 + 0.15 * pigment[wx]);
                const deposit = clamp(
                  0.12 +
                    1.0 * inner +
                    0.89 * (wash - 0.48) +
                    0.1 * edge +
                    tideLine +
                    clamp((dx * 0.54 + dy * 0.35) / (95 + mass), -0.4, 0.4) * 0.21,
                  0,
                  1
                );
                const dry = clamp((fiber[wx] - 0.57) * 2.25 + line * 0.49, 0, 0.88) * (0.24 + inner * 0.76);
                const base = themes.ink.base[team],
                  tint = themes.ink.rim[team];
                red = tint[0] + (base[0] - tint[0]) * deposit + dry * 50;
                green = tint[1] + (base[1] - tint[1]) * deposit + dry * 53;
                blue = tint[2] + (base[2] - tint[2]) * deposit + dry * 45;
                alpha =
                  Math.min(255, (mass - 6) * (1.55 + pigment[wx] * 2.45)) *
                  (0.8 + 0.2 * inner) *
                  (0.93 + 0.07 * grain[wx]) *
                  (1 - dry * 0.19);
              } else {
                const slope = clamp((dx * 0.64 + dy * 0.83) / (mass * 0.46 + 76), -1, 1);
                const n = clamp(25 + slope * (18 + 16 * edge) + swirl * 2.7, 0, 63) | 0;
                const lut = ramps[team],
                  at = (Math.min(127, mass >> 3) * 64 + n) * 3;
                const warp =
                  sine[
                    (u * 10 -
                      v * 6 +
                      64 * swirl +
                      75 * sine[(u * 7 + v * 13 + clock / 4) & 511] +
                      clock * 0.22) &
                      511
                  ];
                const filament = Math.max(0, 1 - Math.abs(warp - 0.34) * 6) * inner;
                const caustic = line * line * inner * (0.54 + 0.26 * sine[(u * 3 + v * 7 + clock / 2) & 511]);
                const shade = 1 - inner * (0.12 * Math.max(0, warp) + 0.29 * (1 - wash));
                red = lut[at] * shade + filament * 26 + caustic * 69;
                green = lut[at + 1] * shade + filament * 37 + caustic * 75;
                blue = lut[at + 2] * shade + filament * 30 + caustic * 59;
                alpha = Math.min(
                  185 + inner * 32 + wash * 28 + caustic * 10,
                  (mass - 6) * (mass < 33 ? 2.4 : 3.8)
                );
              }
              if (second > 24) {
                const seam = clamp((second / (mass + 8) - 0.35) * 1.55, 0, 0.9) * Math.min(1, second / 122);
                red += (ink ? 188 - red : 255 - red) * seam;
                green += (ink ? 145 - green : 237 - green) * seam;
                blue += (ink ? 66 - blue : 191 - blue) * seam;
              }
              if (frost[idx]) {
                const crack = Math.min(
                  Math.abs(((x * 5 + y * 3) % 75) - 37),
                  Math.abs(((x * 3 - y * 4 + 3800) % 103) - 51)
                );
                const icy = Math.min(1, frost[idx] / mass) * (0.17 + 0.42 * edge + (crack < 2 ? 0.42 : 0));
                red += ((ink ? 160 : 196) - red) * icy;
                green += ((ink ? 192 : 240) - green) * icy;
                blue += ((ink ? 199 : 252) - blue) * icy;
              }
              pixels[o] = red;
              pixels[o + 1] = green;
              pixels[o + 2] = blue;
              pixels[o + 3] = alpha;
            }
          }
          raster.ctx.putImageData(tile, tx * TILE, ty * TILE);
        }
      }
      // Combine adjacent tile spans vertically to avoid hairline seams at non-integer zoom.
      const sections = [];
      for (let ty = yFirst; ty <= yLast; ty++) {
        for (let tx = xFirst; tx <= xLast; ) {
          if (!tiles[ty * SIDE + tx]) {
            tx++;
            continue;
          }
          const start = tx++;
          while (tx <= xLast && tiles[ty * SIDE + tx]) tx++;
          let section = sections.find((z) => z.left === start && z.right === tx && z.bottom === ty);
          if (section) section.bottom++;
          else sections.push({ left: start, right: tx, top: ty, bottom: ty + 1 });
        }
      }
      for (const s of sections) {
        const x = s.left * TILE,
          y = s.top * TILE,
          w = (s.right - s.left) * TILE,
          h = (s.bottom - s.top) * TILE;
        ctx.drawImage(raster.canvas, x, y, w, h, (x - PAD) / SCALE, (y - PAD) / SCALE, w / SCALE, h / SCALE);
      }
    }
    function surface(ctx, points, centers, time) {
      const isInk = skin === 'ink',
        palette = themes[skin];
      ctx.save();
      ctx.lineCap = 'round';
      for (let team = 0; team < centers.length; team++) {
        const d = ds[team];
        ctx.strokeStyle = palette.gleam[team];
        ctx.globalAlpha = isInk ? 0.44 : 0.57;
        ctx.lineWidth = isInk ? 0.48 : 0.72;
        ctx.beginPath();
        for (let i = 0; i < points.length; i += isInk ? 10 : 9) {
          const p = points[i];
          if (p.team !== team || d[at(p.px, p.py)] < 95) continue;
          const speed = Math.hypot(p.vx, p.vy),
            k = Math.min(0.055, 3.3 / (speed || 1)),
            dx = p.vx * k || 1.1,
            dy = p.vy * k || -0.4;
          ctx.moveTo(p.px - dx * 0.65, p.py - dy * 0.65);
          ctx.quadraticCurveTo(p.px + dy * 0.24, p.py - dx * 0.24, p.px + dx * 0.46, p.py + dy * 0.46);
        }
        ctx.stroke();
        for (const c of centers[team]) {
          if (c.n < 22 || d[at(c.x, c.y)] < 145) continue;
          const ox = c.x * SCALE + PAD,
            oy = c.y * SCALE + PAD;
          for (let i = 0; i < 48; i++) {
            let radius = 1.3;
            for (; radius < 62; radius += 1.4) {
              const x = (ox + glintX[i] * radius) | 0,
                y = (oy + glintY[i] * radius) | 0;
              if (x < 1 || y < 1 || x >= W - 1 || y >= W - 1 || d[y * W + x] < 55) break;
            }
            glintAngles[i] = radius;
          }
          if (isInk) {
            ctx.fillStyle = palette.main[team];
            ctx.globalAlpha = 0.61;
            for (let i = (team * 3) % 5; i < 48; i += 5) {
              const r = glintAngles[i];
              if (r < 9 || r > 52) continue;
              const rx = c.x + (glintX[i] * (r + 1.9 + (i % 3))) / SCALE,
                ry = c.y + (glintY[i] * (r + 1.9 + (i % 3))) / SCALE;
              ctx.beginPath();
              ctx.ellipse(
                rx,
                ry,
                1.17 + (i % 3) * 0.12,
                0.54 + (i % 2) * 0.18,
                Math.atan2(glintY[i], glintX[i]),
                0,
                TAU
              );
              ctx.fill();
            }
          }
          const spans = isInk
            ? [
                [24, 34, 2, 0.8],
                [26, 32, 4, 0.49]
              ]
            : [
                [23, 30, 1.9, 1.38],
                [31, 35, 2.7, 0.93],
                [2, 8, 2.0, 0.87]
              ];
          for (const [lo, hi, off, width] of spans) {
            let last = 0;
            ctx.beginPath();
            let run = 0;
            for (let i = lo; i <= hi; i++) {
              const r =
                glintAngles[(i + 47) % 48] * 0.22 + glintAngles[i] * 0.56 + glintAngles[(i + 1) % 48] * 0.22;
              const x = c.x + ((r - off) * glintX[i]) / SCALE,
                y = c.y + ((r - off) * glintY[i]) / SCALE;
              if (r < 8 || r > 56 || (last && Math.abs(r - last) > 5)) {
                run = 0;
                last = r;
                continue;
              }
              if (!run++) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
              last = r;
            }
            ctx.globalAlpha = isInk ? 0.43 : 0.83;
            ctx.strokeStyle = palette.gleam[team];
            ctx.lineWidth = width;
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
    function draw(ctx, points, centers, tr, time) {
      drawTrail(ctx, points, time, tr);
      if (!buffer()) {
        const palette = themes[skin];
        for (let team = 0; team < centers.length; team++) {
          ctx.fillStyle = palette.main[team];
          ctx.beginPath();
          for (const p of points)
            if (p.team === team) {
              ctx.moveTo(p.px + 3.9, p.py);
              ctx.arc(p.px, p.py, 3.9, 0, TAU);
            }
          ctx.fill();
        }
        return;
      }
      stamp(points, tr);
      shade(ctx, centers, time, tr);
      surface(ctx, points, centers, time);
    }
    return {
      draw,
      setSkin(value) {
        skin = value === 'ink' ? 'ink' : 'tech';
        trail.length = 0;
      }
    };
  }
  return { createLiquid, themes };
});
