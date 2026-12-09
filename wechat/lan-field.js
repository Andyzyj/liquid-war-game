'use strict';

(function (root, factory) {
  const common = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const api = common
    ? factory(require('./lan-battle'), require('./lan-liquid'), require('./lan-scenery'))
    : factory(root.LanBattle, root.LanLiquid, root.LanScenery);
  if (common) module.exports = api;
  if (root) root.LanField = api;
})(typeof window === 'undefined' ? null : window, function (simulation, liquidArt, landscape) {
  const names = ['青潮', '朱潮', '金潮', '紫潮'];
  const colors = liquidArt.themes.tech.main;
  const TAU = Math.PI * 2;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const look = {
    tech: {
      panel: 'rgba(8,22,29,.91)',
      rule: '#567572',
      dim: '#a6bbb6',
      text: '#edf6e8',
      water: '#132a33',
      rock: '#485957',
      neutral: '#dabd7a',
      glow: '#c0ecd9',
      font: 'sans-serif'
    },
    ink: {
      panel: 'rgba(241,233,209,.94)',
      rule: '#887d66',
      dim: '#615e50',
      text: '#342d26',
      water: '#d7d7bc',
      rock: '#8d8d79',
      neutral: '#8e6b35',
      glow: '#3b6662',
      font: 'serif'
    }
  };
  function drawText(g, text, x, y, size, color, font = 'sans-serif', align = 'left', weight = 600) {
    g.textBaseline = 'middle';
    g.textAlign = align;
    g.font = weight + ' ' + size + 'px ' + font;
    g.fillStyle = color;
    g.fillText(text, x, y);
  }
  function circle(g, x, y, r) {
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.stroke();
  }
  function shape(g, team, x, y, r, fill) {
    g.beginPath();
    if (team === 1) g.arc(x, y, r, 0, TAU);
    else if (team === 0) {
      g.moveTo(x, y - r);
      g.lineTo(x + r, y);
      g.lineTo(x, y + r);
      g.lineTo(x - r, y);
      g.closePath();
    } else if (team === 2) {
      g.moveTo(x, y - r);
      g.lineTo(x + r, y + r * 0.82);
      g.lineTo(x - r, y + r * 0.82);
      g.closePath();
    } else g.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
    if (fill) g.fill();
    else g.stroke();
  }
  function panel(g, x, y, w, h, t, skin) {
    g.fillStyle = t.panel;
    g.strokeStyle = t.rule;
    g.lineWidth = 0.75;
    g.beginPath();
    if (skin === 'ink') {
      g.rect(x, y, w, h);
    } else {
      const k = 4;
      g.moveTo(x + k, y);
      g.lineTo(x + w, y);
      g.lineTo(x + w, y + h - k);
      g.lineTo(x + w - k, y + h);
      g.lineTo(x, y + h);
      g.lineTo(x, y + k);
      g.closePath();
    }
    g.fill();
    g.stroke();
  }
  function createField(localId, options = {}) {
    let skin = options.skin === 'ink' ? 'ink' : 'tech';
    const liquid = liquidArt.createLiquid({ ...options, skin }),
      sceneries = {};
    function scenery() {
      if (!sceneries[skin]) sceneries[skin] = landscape.createScenery({ ...options, skin });
      return sceneries[skin];
    }
    const history = [],
      markers = [],
      events = [],
      centers = [],
      points = [],
      pointPool = [];
    const predicted = [0, 0];
    let latest = null,
      map = null,
      cam = null,
      seat = -1,
      focus = -1,
      trans = null;
    let renderingTime = 0,
      lastDraw = null,
      delta = 1 / 60,
      cadence = 0.08,
      jitter = 0,
      firstPaint = true;
    let held = false,
      releasedAt = -10,
      pressAt = -10;
    const fxDuration = { convert: 0.5, pump: 0.85, gate: 0.48, crystal: 0.83 };

    function changes(before, after, sample) {
      if (!before) return;
      const a = before.snap,
        b = after.snap;
      function flash(type, x, y, team) {
        events.push({ type, x, y, team, t: b.t });
      }
      if (a.g !== b.g) for (const g of map.gates) flash('gate', g.x + g.w / 2, g.y + g.h / 2, -1);
      if (a.crystal < 0 && b.crystal >= 0) flash('crystal', map.crystal.x, map.crystal.y, b.crystal);
      b.pumps.forEach((p, i) => {
        if (p[0] >= 0 && p[0] !== a.pumps[i][0]) flash('pump', map.pumps[i].x, map.pumps[i].y, p[0]);
      });
      if (sample) {
        let added = 0;
        const zones = new Set();
        for (let i = 0; i < after.points.length && added < 8; i++) {
          const p = after.points[i],
            q = before.points[i];
          if (!p || !q || p.team === q.team) continue;
          const zone = (p.x >> 4) + (p.y >> 4) * 52 + p.team * 2704;
          if (!zones.has(zone)) {
            zones.add(zone);
            flash('convert', p.x, p.y, p.team);
            added++;
          }
        }
      }
      if (events.length > 58) events.splice(0, events.length - 58);
    }
    function update(snap, now) {
      if (!snap || snap.v !== 1 || !Array.isArray(snap.n) || typeof snap.data !== 'string') return;
      now = Number.isFinite(now) ? now : Date.now();
      const prev = history[history.length - 1];
      if (prev && snap.tick < prev.snap.tick) return;
      if (!map || map.spawns.length !== snap.n.length) map = simulation.layout(snap.n.length);
      const decoded = prev && prev.snap.data === snap.data ? prev.points : simulation.decodePoints(snap.data);
      const next = { snap, points: decoded, arrival: now };
      if (prev && snap.tick > prev.snap.tick) {
        const period = clamp(snap.t - prev.snap.t, 0.016, 0.25);
        cadence += 0.3 * (period - cadence);
        jitter += 0.2 * (Math.min(0.12, Math.abs((now - prev.arrival) / 1000 - period)) - jitter);
      }
      changes(prev, next, prev && prev.points !== decoded);
      if (prev && snap.tick === prev.snap.tick) history[history.length - 1] = next;
      else {
        history.push(next);
        if (history.length > 12) history.shift();
      }
      latest = snap;
      seat = snap.n.indexOf(localId);
      focus =
        seat >= 0 && !snap.dc[seat] && snap.c[seat] > 0
          ? seat
          : (snap.ranks.find((r) => !r.disconnected && r.count > 0) || { seat: 0 }).seat;
      if (!cam) {
        cam = { ...map.spawns[focus] };
        renderingTime = snap.t;
      }
    }
    function view(vp) {
      const scale = Math.max(
        Math.min(vp.width / 360, vp.height / 440),
        vp.width / 800,
        vp.height / 800,
        0.01
      );
      const w = vp.width / scale,
        h = vp.height / scale;
      cam.x = clamp(cam.x, w / 2, 800 - w / 2);
      cam.y = clamp(cam.y, h / 2, 800 - h / 2);
      return { x: vp.x || 0, y: vp.y || 0, scale, w, h, left: cam.x - w / 2, top: cam.y - h / 2 };
    }
    function touch(raw, vp) {
      if (
        !latest ||
        !vp ||
        !Array.isArray(raw) ||
        latest.done ||
        seat < 0 ||
        latest.dc[seat] ||
        latest.c[seat] === 0
      )
        return null;
      const tr = view(vp),
        cmd = [];
      for (const p of raw) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        cmd.push({
          x: clamp((p.x - tr.x) / tr.scale + tr.left, 1, 798),
          y: clamp((p.y - tr.y) / tr.scale + tr.top, 1, 798),
          sx: p.x,
          sy: p.y
        });
        if (cmd.length === 2) break;
      }
      if (!cmd.length) {
        if (held) releasedAt = renderingTime;
        held = false;
        return null;
      }
      if (!held || cmd.length !== markers.length) pressAt = renderingTime;
      held = true;
      markers.length = 0;
      markers.push(...cmd);
      return { targets: cmd.map((p) => ({ x: p.x, y: p.y })) };
    }
    function clock(now) {
      const head = history[history.length - 1],
        elapsed = Math.max(0, (now - head.arrival) / 1000);
      const wait = clamp(cadence * 1.04 + jitter * 0.85, 0.032, 0.16);
      const target = latest.done
        ? latest.t
        : clamp(latest.t + elapsed - wait, history[0].snap.t, latest.t + 0.045);
      const gap = lastDraw === null ? 0 : Math.max(0, (now - lastDraw) / 1000);
      delta = lastDraw === null ? 1 / 60 : Math.min(0.12, gap);
      if (lastDraw === null || gap > 0.35 || latest.done) renderingTime = target;
      else
        renderingTime = Math.max(
          renderingTime,
          Math.min(
            target,
            renderingTime + delta * (1 + clamp((target - renderingTime - delta) * 7, -0.4, 0.6))
          )
        );
      lastDraw = now;
    }
    function interpolate() {
      let i = 0;
      while (i < history.length - 1 && history[i + 1].snap.t <= renderingTime) i++;
      let a = history[i],
        b = history[Math.min(i + 1, history.length - 1)];
      if (a === b && i > 0) a = history[i - 1];
      const span = Math.max(1 / 30, b.snap.t - a.snap.t),
        f = clamp((renderingTime - a.snap.t) / span, 0, 1.6);
      const alpha = 1 - Math.exp(-delta * 18),
        destination = seat >= 0 && latest.targets[seat];
      for (let j = 0; j < 2; j++) {
        const target = held && markers[j],
          known = destination && destination[j];
        const pending = target && (!known || Math.hypot(known[0] - target.x, known[1] - target.y) > 5);
        predicted[j] += (Number(!!pending) - predicted[j]) * alpha;
      }
      while (centers.length < b.snap.n.length)
        centers.push([
          { x: 0, y: 0, n: 0 },
          { x: 0, y: 0, n: 0 }
        ]);
      for (const pair of centers)
        for (const c of pair) {
          c.x = 0;
          c.y = 0;
          c.n = 0;
          c.pinScore = Infinity;
        }
      points.length = 0;
      for (let j = 0; j < b.points.length; j++) {
        const q = b.points[j];
        if (!q) continue;
        const p = a.points[j] || q,
          dX = q.x - p.x,
          dY = q.y - p.y;
        const jump = dX * dX + dY * dY > 62 * 62,
          advance = q.frozen ? Math.min(f, 1) : f;
        const current = pointPool[j] || (pointPool[j] = {}),
          style = f < 0.67 ? p : q;
        current.team = style.team;
        current.branch = style.branch;
        current.frozen = style.frozen;
        current.vx = jump ? 0 : dX / span;
        current.vy = jump ? 0 : dY / span;
        current.px = jump ? q.x : p.x + dX * advance;
        current.py = jump ? q.y : p.y + dY * advance;
        if (current.team === seat && !current.frozen && held) {
          let branch = current.branch;
          if (markers.length === 2 && (destination || []).length !== 2) {
            const near = (m) => (m.x - current.px) ** 2 + (m.y - current.py) ** 2;
            branch = near(markers[0]) <= near(markers[1]) ? 0 : 1;
          }
          const m = markers[branch] || markers[0],
            gain = predicted[branch] * 2.8;
          if (m && gain > 0.02) {
            const vx = m.x - current.px,
              vy = m.y - current.py,
              k = gain / Math.max(20, Math.hypot(vx, vy));
            current.px += vx * k;
            current.py += vy * k;
          }
        }
        const c = centers[current.team][current.branch];
        c.x += current.px;
        c.y += current.py;
        c.n++;
        points.push(current);
      }
      for (const pair of centers)
        for (const c of pair)
          if (c.n) {
            c.x /= c.n;
            c.y /= c.n;
          }
      // A tide can wrap around a reef. Its average then lies on the rock; anchor
      // the pennant on the nearest real droplet, preserving its last side on ties.
      for (const p of points) {
        const c = centers[p.team][p.branch];
        if (c.n < 14) continue;
        const sticky = Number.isFinite(c.pinX)
          ? Math.min(280, (p.px - c.pinX) ** 2 + (p.py - c.pinY) ** 2) * 0.18
          : 0;
        const score = (p.px - c.x) ** 2 + (p.py - c.y) ** 2 + sticky;
        if (score < c.pinScore) {
          c.pinScore = score;
          c.anchorX = p.px;
          c.anchorY = p.py;
        }
      }
      for (const pair of centers)
        for (const c of pair)
          if (c.n >= 14) {
            c.pinX = c.anchorX;
            c.pinY = c.anchorY;
          }
    }
    function camera(vp) {
      let tr = view(vp);
      const pair = centers[focus],
        c = pair && (pair[0].n ? pair[0] : pair[1]);
      if (c && c.n) {
        if (firstPaint && latest.t > 0.5) {
          cam.x = c.x;
          cam.y = c.y;
        }
        const k = 1 - Math.exp(-delta * 9),
          dx = c.x - cam.x,
          dy = c.y - cam.y;
        cam.x += (dx - clamp(dx, -tr.w * 0.14, tr.w * 0.14)) * k;
        cam.y += (dy - clamp(dy, -tr.h * 0.14, tr.h * 0.14)) * k;
        tr = view(vp);
      }
      firstPaint = false;
      trans = tr;
      return tr;
    }
    function closestPump() {
      const cs = centers[focus],
        c = cs[0].n ? cs[0] : cs[1];
      if (!c.n) return -1;
      let best = -1,
        bestDist = Infinity;
      map.pumps.forEach((p, i) => {
        const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (latest.pumps[i][0] === focus ? 2e6 : 0);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      });
      return best;
    }
    function drawEffects(g, tr) {
      const pal = liquidArt.themes[skin],
        t = look[skin];
      for (let i = events.length - 1; i >= 0; i--) {
        const e = events[i],
          age = renderingTime - e.t,
          duration = fxDuration[e.type];
        if (age > duration) {
          events.splice(i, 1);
          continue;
        }
        if (age < 0) continue;
        const k = age / duration;
        const color = e.team < 0 ? t.neutral : pal.main[e.team];
        g.save();
        g.globalAlpha = (1 - k) * (skin === 'ink' ? 0.67 : 0.85);
        g.lineWidth = 1.4;
        if (e.type === 'convert') {
          // A small bright wash follows only the droplets that actually changed hands.
          g.strokeStyle = skin === 'ink' ? t.neutral : pal.gleam[e.team];
          g.beginPath();
          const start = (e.x * 0.13 + e.y * 0.05) % TAU;
          g.arc(e.x, e.y, 2 + k * 8, start, start + Math.PI * 1.35);
          g.stroke();
          g.fillStyle = color;
          shape(g, e.team, e.x, e.y, 1.1 + (1 - k) * 0.9, true);
        } else {
          g.strokeStyle = color;
          const r = e.type === 'crystal' ? 14 + 76 * k : e.type === 'pump' ? 24 + 21 * k : 15 + 15 * k;
          circle(g, e.x, e.y, r);
          if (e.type !== 'gate' && k < 0.72) {
            g.globalAlpha *= 0.5;
            circle(g, e.x, e.y, r + 4);
          }
        }
        g.restore();
      }
      // Only locally visible groups get identity pins; keep the liquid surface exposed.
      const occupied = [];
      for (let j = 0; j < centers.length; j++) {
        const team = (j + Math.max(0, focus)) % centers.length;
        for (const c of centers[team]) {
          if (
            c.n < 14 ||
            c.x < tr.left + 6 ||
            c.y < tr.top + 8 ||
            c.x > tr.left + tr.w - 6 ||
            c.y > tr.top + tr.h - 8
          )
            continue;
          const x = c.pinX,
            y = c.pinY - 2;
          if (occupied.some((p) => Math.abs(p.x - x) < 13 && Math.abs(p.y - y) < 11)) continue;
          occupied.push({ x, y });
          g.save();
          g.fillStyle = t.panel;
          g.strokeStyle = pal.main[team];
          g.lineWidth = 1.0;
          shape(g, team, x, y, 3.5, true);
          shape(g, team, x, y, 3.5, false);
          if (team === seat) {
            g.beginPath();
            g.moveTo(x - 2.3, y + 5);
            g.lineTo(x, y + 7);
            g.lineTo(x + 2.3, y + 5);
            g.stroke();
          }
          g.restore();
        }
      }
    }
    function fingers(g, tr) {
      if (seat < 0 || seat !== focus || !markers.length) return;
      const k = held ? 1 : clamp(1 - (renderingTime - releasedAt) / 0.58, 0, 1);
      if (k <= 0) return;
      const pal = liquidArt.themes[skin],
        t = look[skin];
      g.save();
      g.strokeStyle = pal.main[seat];
      g.lineWidth = 1.3;
      g.lineCap = 'round';
      for (let i = 0; i < markers.length; i++) {
        const m = markers[i],
          x = held ? m.sx : tr.x + (m.x - tr.left) * tr.scale,
          y = held ? m.sy : tr.y + (m.y - tr.top) * tr.scale;
        const ripple = clamp((renderingTime - pressAt) / 0.34, 0, 1),
          radius = (i ? 10 : 12) * k;
        g.globalAlpha = k * 0.9;
        g.beginPath();
        for (let j = 0; j < 3; j++) {
          const angle = (j * TAU) / 3 + renderingTime * 0.45;
          g.arc(x, y, radius, angle, angle + 1.3);
          g.moveTo(x + radius * Math.cos(angle + TAU / 3), y + radius * Math.sin(angle + TAU / 3));
        }
        g.stroke();
        g.fillStyle = t.text;
        g.globalAlpha = k * 0.8;
        shape(g, seat, x, y, 2, true);
        if (ripple < 1) {
          g.globalAlpha = (1 - ripple) * 0.6;
          circle(g, x, y, radius + 3 + 10 * ripple);
        }
      }
      g.restore();
    }
    function hud(g, vp, tr, objective) {
      const t = look[skin],
        pal = liquidArt.themes[skin];
      const margin = 9,
        x = tr.x + margin,
        y = tr.y + margin;
      const ranks = latest.ranks,
        boxW = 122,
        boxH = ranks.length > 2 ? 63 : 47;
      panel(g, x, y, boxW, boxH, t, skin);
      const sec = Math.max(0, Math.ceil(latest.remaining)),
        watch = seat < 0 || latest.dc[seat] || !latest.c[seat];
      g.strokeStyle = t.dim;
      g.lineWidth = 1;
      circle(g, x + 12, y + 12, 4.3);
      g.beginPath();
      g.moveTo(x + 12, y + 9.1);
      g.lineTo(x + 12, y + 12);
      g.lineTo(x + 14.4, y + 13.5);
      g.stroke();
      drawText(
        g,
        Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'),
        x + 22,
        y + 13,
        15,
        t.text,
        'sans-serif'
      );
      drawText(
        g,
        watch ? '观战' : names[seat] + ' · 我',
        x + boxW - 8,
        y + 13,
        9,
        watch ? t.dim : pal.main[seat],
        t.font,
        'right'
      );
      g.strokeStyle = t.rule;
      g.globalAlpha = 0.55;
      g.beginPath();
      g.moveTo(x + 7, y + 23);
      g.lineTo(x + boxW - 7, y + 23);
      g.stroke();
      g.globalAlpha = 1;
      ranks.forEach((r, i) => {
        const xx = x + 8 + (i % 2) * 55,
          yy = y + 34 + Math.floor(i / 2) * 15;
        drawText(g, r.rank === null ? '–' : String(r.rank), xx, yy, 8, t.dim);
        g.fillStyle = pal.main[r.seat];
        shape(g, r.seat, xx + 15, yy, 3.3, true);
        drawText(
          g,
          r.disconnected ? '离' : String(r.count),
          xx + 23,
          yy,
          10,
          r.seat === seat ? t.text : t.dim,
          'sans-serif'
        );
      });
      const side = clamp(Math.min(vp.width * 0.18, vp.height * 0.125), 57, 81),
        mx = tr.x + vp.width - side - margin,
        my = y;
      panel(g, mx, my, side, side, t, skin);
      const inset = 4,
        m = (side - 2 * inset) / 800,
        ox = mx + inset,
        oy = my + inset;
      g.fillStyle = t.water;
      g.fillRect(ox, oy, 800 * m, 800 * m);
      g.fillStyle = t.rock;
      for (const r of map.walls)
        g.fillRect(ox + r.x * m, oy + r.y * m, Math.max(1, r.w * m), Math.max(1, r.h * m));
      g.fillStyle = skin === 'ink' ? '#a3b7b0' : '#385c64';
      const cu = map.current;
      g.fillRect(ox + cu.x * m, oy + cu.y * m, cu.w * m, cu.h * m);
      map.gates.forEach((a, i) => {
        g.fillStyle = i === latest.g ? t.glow : t.neutral;
        g.fillRect(ox + a.x * m, oy + a.y * m, a.w * m, a.h * m);
      });
      if (objective >= 0 && !watch) {
        const main = centers[focus][0].n ? centers[focus][0] : centers[focus][1],
          pump = map.pumps[objective];
        g.save();
        g.strokeStyle = t.neutral;
        g.lineWidth = 0.8;
        g.globalAlpha = 0.75;
        if (g.setLineDash) g.setLineDash([1.4, 2.2]);
        g.beginPath();
        g.moveTo(ox + main.x * m, oy + main.y * m);
        g.lineTo(ox + pump.x * m, oy + pump.y * m);
        g.stroke();
        g.restore();
      }
      map.pumps.forEach((p, i) => {
        const owner = latest.pumps[i][0];
        g.strokeStyle = owner < 0 ? t.neutral : pal.main[owner];
        g.lineWidth = i === objective ? 1.5 : 0.9;
        circle(g, ox + p.x * m, oy + p.y * m, i === objective ? 2.7 : 2.15);
        if (i === objective && !watch) {
          g.save();
          g.globalAlpha = 0.55;
          g.lineWidth = 0.7;
          circle(g, ox + p.x * m, oy + p.y * m, 4 + 0.6 * Math.sin(renderingTime * 4));
          g.restore();
        }
      });
      if (latest.crystal < 0) {
        g.fillStyle = t.glow;
        shape(g, 0, ox + map.crystal.x * m, oy + map.crystal.y * m, 1.6, true);
      }
      if (centers[focus])
        for (const c of centers[focus])
          if (c.n) {
            g.fillStyle = pal.main[focus];
            shape(g, focus, ox + c.x * m, oy + c.y * m, 3.0, true);
          }
      g.strokeStyle = skin === 'ink' ? '#464d41' : '#c0d9ce';
      g.lineWidth = 0.9;
      g.strokeRect(ox + tr.left * m, oy + tr.top * m, tr.w * m, tr.h * m);
      if (objective < 0 || watch) return;
      const pump = map.pumps[objective],
        sx = (pump.x - tr.left) * tr.scale,
        sy = (pump.y - tr.top) * tr.scale;
      if (sx >= 20 && sx <= vp.width - 20 && sy >= 20 && sy <= vp.height - 20) return;
      const dx = sx - vp.width / 2,
        dy = sy - vp.height / 2;
      const k = Math.min(
        (vp.width / 2 - 22) / Math.max(0.01, Math.abs(dx)),
        (vp.height / 2 - 23) / Math.max(0.01, Math.abs(dy))
      );
      let ax = vp.width / 2 + dx * k,
        ay = vp.height / 2 + dy * k;
      if (ay < boxH + 24 && ax < boxW + 36) ay = boxH + 24;
      if (ay < side + 24 && ax > vp.width - side - 34) ay = side + 24;
      g.save();
      g.translate(tr.x + ax, tr.y + ay);
      g.rotate(Math.atan2(dy, dx));
      g.fillStyle = t.panel;
      g.strokeStyle = t.neutral;
      g.lineWidth = 1.15;
      g.beginPath();
      g.moveTo(8, 0);
      g.lineTo(-4, -4);
      g.lineTo(-2, 0);
      g.lineTo(-4, 4);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
      drawText(g, '潮泵', tr.x + ax, tr.y + ay + 10, 9, t.neutral, t.font, 'center');
    }
    function draw(g, vp, now) {
      if (!latest || !g || !vp || !(vp.width > 0 && vp.height > 0)) return;
      now = Number.isFinite(now) ? now : Date.now();
      clock(now);
      interpolate();
      const tr = camera(vp),
        art = scenery();
      g.save();
      g.beginPath();
      g.rect(tr.x, tr.y, vp.width, vp.height);
      g.clip();
      g.save();
      g.translate(tr.x, tr.y);
      g.scale(tr.scale, tr.scale);
      g.translate(-tr.left, -tr.top);
      art.drawBase(g, map, latest, tr, renderingTime);
      liquid.draw(g, points, centers, tr, renderingTime);
      art.drawFront(g, map, latest, tr, renderingTime);
      drawEffects(g, tr);
      g.restore();
      hud(g, vp, tr, closestPump());
      fingers(g, tr);
      g.restore();
    }
    return {
      update,
      draw,
      touch,
      setSkin(value) {
        const next = value === 'ink' ? 'ink' : 'tech';
        if (next !== skin) {
          skin = next;
          liquid.setSkin(skin);
        }
      },
      get viewport() {
        return trans;
      }
    };
  }
  return { createField, colors, names };
});
