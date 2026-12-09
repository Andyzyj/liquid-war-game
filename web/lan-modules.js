(function(){const modules={"./lan-battle": function(module,exports,require){
'use strict';

// All positions and inputs use this fixed world, independent of the device's viewport.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LanBattle = api;
})(typeof window !== 'undefined' ? window : null, function () {
  const SIZE = 800, CELL = 8, GRID = SIZE / CELL, CELLS = GRID * GRID;
  const LIMIT = 1200, DURATION = 120, DT = 1 / 30;
  const PACK = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
  const rect = (x, y, w, h) => ({ x, y, w, h });
  const pos = (x, y) => ({ x, y });
  const inRect = (p, r) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.w && p.y < r.y + r.h;
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const between = (angle, radius) => pos(Math.round(400 + Math.cos(angle) * radius), Math.round(400 + Math.sin(angle) * radius));

  function layout(seats) {
    const map = {
      width: SIZE, height: SIZE,
      spawns: [pos(132, 132), pos(668, 668), pos(668, 132), pos(132, 668)].slice(0, seats),
      pumps: [pos(164, 400), pos(636, 400)],
      gates: [rect(376, 304, 48, 32), rect(376, 464, 48, 32)],
      crystal: pos(400, 400), current: rect(348, 246, 104, 308), walls: []
    };
    // The two crossings connect the outer coves to the central channel.
    map.walls.push(rect(304, 304, 72, 32), rect(424, 304, 72, 32),
      rect(304, 464, 72, 32), rect(424, 464, 72, 32));
    if (seats === 3) {
      const angles = [-Math.PI / 2, Math.PI / 6, Math.PI * 5 / 6];
      map.spawns = angles.map(a => between(a, 314));
      map.pumps = angles.map(a => between(a, 187));
      for (const a of angles) {
        for (const offset of [-0.30, 0.30]) {
          const reef = between(a + offset, 236);
          map.walls.push(rect(reef.x - 19, reef.y - 19, 38, 38));
        }
      }
    } else {
      for (const x of [208, 544]) for (const y of [200, 552]) map.walls.push(rect(x, y, 48, 48));
      map.walls.push(rect(88, 280, 80, 24), rect(632, 280, 80, 24),
        rect(88, 496, 80, 24), rect(632, 496, 80, 24));
    }
    return map;
  }

  // 24 bits per droplet: two ten-bit coordinates, team, branch, frozen.
  function encodePoint(p, tick) {
    const bits = p ? ((Math.round(p.x) << 14) | (Math.round(p.y) << 4) |
      (p.team << 2) | (p.branch << 1) | Number(p.iceUntil > tick)) : (1023 << 14);
    return PACK[(bits >>> 18) & 63] + PACK[(bits >>> 12) & 63] + PACK[(bits >>> 6) & 63] + PACK[bits & 63];
  }
  const unp = new Uint8Array(128);
  for (let i = 0; i < PACK.length; i++) unp[PACK.charCodeAt(i)] = i;
  function decodePoints(string) {
    const out = [];
    for (let i = 0; i + 3 < string.length; i += 4) {
      const bits = (unp[string.charCodeAt(i)] << 18) | (unp[string.charCodeAt(i + 1)] << 12) |
        (unp[string.charCodeAt(i + 2)] << 6) | unp[string.charCodeAt(i + 3)];
      const x = bits >>> 14;
      out.push(x === 1023 ? null : { x, y: (bits >>> 4) & 1023, team: (bits >>> 2) & 3, branch: (bits >>> 1) & 1, frozen: !!(bits & 1) });
    }
    return out;
  }

  function createBattle(playerIds, seed = 1) {
    if (!Array.isArray(playerIds) || playerIds.length < 2 || playerIds.length > 4 || new Set(playerIds).size !== playerIds.length) {
      throw new Error('局域网对抗需要 2 至 4 个独立席位');
    }
    const ids = playerIds.slice(), seats = ids.length, map = layout(seats);
    let state = (seed >>> 0) || 1;
    function random() {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      return (state >>> 0) / 4294967296;
    }

    const solids = new Uint8Array(SIZE * SIZE), grid = new Uint8Array(CELLS);
    const queue = new Int16Array(CELLS);
    const density = ids.map(() => new Uint16Array(CELLS));
    const left = new Int16Array(CELLS), right = new Int16Array(CELLS);
    const up = new Int16Array(CELLS), down = new Int16Array(CELLS);
    for (let c = 0; c < CELLS; c++) {
      left[c] = c % GRID ? c - 1 : c; right[c] = c % GRID + 1 < GRID ? c + 1 : c;
      up[c] = c >= GRID ? c - GRID : c; down[c] = c < CELLS - GRID ? c + GRID : c;
    }
    const neighbors = [left, right, up, down];
    const flows = ids.map(() => [0, 1].map(() => ({ goal: -1, costs: new Int16Array(CELLS) })));
    const targets = map.spawns.map(s => [pos(s.x, s.y)]);
    const cellsOf = (x, y) => (y >> 3) * GRID + (x >> 3);
    const solid = (x, y) => !!solids[(y | 0) * SIZE + (x | 0)];
    const points = [], counts = ids.map(() => 0), dc = ids.map(() => false);
    const converted = ids.map(() => 0), captures = ids.map(() => 0);
    const pumps = map.pumps.map(p => ({ x: p.x, y: p.y, owner: -1, color: -1, value: 0, supply: 0, counts: ids.map(() => 0) }));
    const near = ids.map(() => 0);
    let gate = 0, gateReady = 0, tick = 0, carry = 0, crystalOwner = -1;
    let highestFrozenTick = 0, pumpRotation = 0, finished = false, reason = '';

    function terrain() {
      solids.fill(0);
      for (const r of map.walls.concat([map.gates[1 - gate]])) {
        for (let y = r.y; y < r.y + r.h; y++) solids.fill(1, y * SIZE + r.x, y * SIZE + r.x + r.w);
      }
      for (let c = 0; c < CELLS; c++) grid[c] = solid((c % GRID) * CELL + 4, ((c / GRID) | 0) * CELL + 4);
      for (const team of flows) for (const f of team) f.goal = -1;
    }
    function validPoint(x, y) {
      x = clamp(x, 1, SIZE - 2); y = clamp(y, 1, SIZE - 2);
      const cell = cellsOf(x, y);
      if (!solid(x, y) && !grid[cell]) return pos(x, y);
      const cx = cell % GRID, cy = (cell / GRID) | 0;
      // Search expanding square rings, checking the nearest Euclidean candidate on a ring.
      for (let radius = 1; radius < GRID; radius++) {
        let best = null, bestDist = Infinity;
        for (let oy = -radius; oy <= radius; oy++) for (let ox = -radius; ox <= radius; ox++) {
          if (Math.abs(ox) !== radius && Math.abs(oy) !== radius) continue;
          const col = cx + ox, row = cy + oy;
          if (col < 0 || row < 0 || col >= GRID || row >= GRID || grid[row * GRID + col]) continue;
          const sx = col * CELL + 4, sy = row * CELL + 4, d = (sx - x) ** 2 + (sy - y) ** 2;
          if (d < bestDist) { bestDist = d; best = pos(sx, sy); }
        }
        if (best) return best;
      }
      return pos(400, 400);
    }
    function steer(flow, target) {
      const goal = cellsOf(target.x, target.y);
      if (flow.goal === goal) return;
      flow.goal = goal; flow.costs.fill(-1); flow.costs[goal] = 0;
      let head = 0, tail = 1; queue[0] = goal;
      while (head < tail) {
        const at = queue[head++], nextCost = flow.costs[at] + 1;
        for (let j = 0; j < 4; j++) {
          const c = neighbors[j][at];
          if (grid[c] || flow.costs[c] !== -1) continue;
          flow.costs[c] = nextCost; queue[tail++] = c;
        }
      }
    }
    function branchAt(team, p) {
      const goal = targets[team];
      return goal.length === 2 && dist2(p, goal[1]) < dist2(p, goal[0]) ? 1 : 0;
    }
    function addParticle(team, center, radius) {
      const phase = random() * Math.PI * 2, r = Math.sqrt(random()) * radius;
      const location = validPoint(center.x + r * Math.cos(phase), center.y + r * Math.sin(phase));
      const angle = random() * Math.PI * 2;
      points.push({ x: location.x, y: location.y, vx: 0, vy: 0, team, branch: branchAt(team, location),
        armor: 0.78 + random() * 0.55, speed: 0.8 + random() * 0.4, wobbleX: Math.cos(angle) * 12, wobbleY: Math.sin(angle) * 12, iceUntil: 0, cell: 0 });
      counts[team]++;
    }
    terrain();
    ids.forEach((id, i) => { for (let k = 0; k < 200; k++) addParticle(i, map.spawns[i], 24); });

    function group(team) {
      const own = points.filter(p => p && p.team === team);
      if (targets[team].length === 1) { for (const p of own) p.branch = 0; return; }
      const [a, b] = targets[team];
      for (const p of own) p.preference = dist2(p, a) - dist2(p, b);
      own.sort((a, b) => a.preference - b.preference);
      const middle = Math.ceil(own.length / 2);
      for (let i = 0; i < own.length; i++) own[i].branch = i < middle ? 0 : 1;
    }
    function toggle() {
      if (tick < gateReady) return false;
      gate = 1 - gate; gateReady = tick + 96;
      terrain();
      for (const p of points) if (p && solid(p.x, p.y)) {
        const moved = validPoint(p.x, p.y);
        p.x = moved.x; p.y = moved.y; p.vx *= 0.3; p.vy *= 0.3;
      }
      for (const teamTargets of targets) for (const p of teamTargets) Object.assign(p, validPoint(p.x, p.y));
      return true;
    }
    function input(id, command) {
      const seat = ids.indexOf(id);
      if (finished || seat < 0 || dc[seat] || counts[seat] === 0 || !command) return false;
      let accepted = false;
      if (Array.isArray(command.targets)) {
        const list = command.targets.filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y)).slice(0, 2);
        if (list.length) {
          const changed = targets[seat].length !== list.length;
          targets[seat] = list.map(p => validPoint(p.x, p.y));
          if (changed) group(seat);
          accepted = true;
        }
      }
      return command.gate ? toggle() || accepted : accepted;
    }
    function releasePump(p) {
      p.owner = -1; p.color = -1; p.value = 0; p.supply = 0;
    }
    function endCheck(leftRoom) {
      const active = counts.reduce((n, c, i) => n + Number(c > 0 && !dc[i]), 0);
      if (active <= 1 || tick >= DURATION * 30) {
        finished = true;
        reason = active <= 1 ? (leftRoom ? 'left' : 'last') : 'time';
      }
    }
    function disconnect(id) {
      const seat = ids.indexOf(id);
      if (seat < 0 || dc[seat] || finished) return;
      const hadInk = counts[seat] > 0;
      dc[seat] = true; counts[seat] = 0;
      for (let i = 0; i < points.length; i++) if (points[i] && points[i].team === seat) points[i] = null;
      for (const p of pumps) if (p.owner === seat || p.color === seat) releasePump(p);
      endCheck(hadInk);
    }
    function indexField() {
      density.forEach(d => d.fill(0));
      pumps.forEach(p => p.counts.fill(0)); near.fill(0);
      for (const p of points) if (p) {
        p.cell = cellsOf(p.x, p.y);
        density[p.team][p.cell]++;
        for (const pump of pumps) if (dist2(p, pump) <= 28 * 28) pump.counts[p.team]++;
        if (crystalOwner < 0 && dist2(p, map.crystal) <= 16 * 16) near[p.team]++;
      }
      if (crystalOwner < 0) {
        const peak = Math.max(...near), candidate = near.indexOf(peak);
        if (peak >= 6 && near.lastIndexOf(peak) === candidate) {
          crystalOwner = candidate; highestFrozenTick = tick + 90;
          for (const p of points) if (p && p.team !== candidate && dist2(p, map.crystal) <= 90 * 90) p.iceUntil = highestFrozenTick;
        }
      }
    }
    function move(p, spinX, spinY, ebb) {
      if (p.iceUntil > tick) { p.vx = 0; p.vy = 0; return; }
      const c = p.cell, team = p.team, own = density[team], target = targets[team][p.branch];
      const costs = flows[team][p.branch].costs, cost = costs[c];
      let dx = target.x - p.x, dy = target.y - p.y;
      if (cost > 0) {
        const nx = Number(costs[right[c]] === cost - 1) - Number(costs[left[c]] === cost - 1);
        const ny = Number(costs[down[c]] === cost - 1) - Number(costs[up[c]] === cost - 1);
        dx = nx ? nx * (nx * dx > 0 ? Math.max(5, Math.abs(dx)) : 14) : 0;
        dy = ny ? ny * (ny * dy > 0 ? Math.max(5, Math.abs(dy)) : 14) : 0;
      }
      const d = Math.sqrt(dx * dx + dy * dy), steer = Math.min(78, d * 3.5) * p.speed / Math.max(1, d);
      const crowd = Math.max(0, own[c] - 4);
      const spreadX = (own[left[c]] - own[right[c]]) * 4 + ((p.x % CELL) / CELL - 0.5) * crowd * 4;
      const spreadY = (own[up[c]] - own[down[c]]) * 4 + ((p.y % CELL) / CELL - 0.5) * crowd * 4;
      p.vx += (dx * steer + clamp(spreadX, -62, 62) + p.wobbleX * spinX - p.wobbleY * spinY - p.vx) * DT * 15;
      p.vy += (dy * steer + clamp(spreadY, -62, 62) + p.wobbleX * spinY + p.wobbleY * spinX - p.vy) * DT * 15;
      if (inRect(p, map.current)) { p.vx += (ebb ? 46 : -69) * DT * 15; p.vy += (ebb ? 125 : -116) * DT * 15; }
      const x = clamp(p.x + p.vx * DT, 1, SIZE - 2), y = clamp(p.y + p.vy * DT, 1, SIZE - 2);
      if (!solid(x, p.y)) p.x = x; else p.vx = 0;
      if (!solid(p.x, y)) p.y = y; else p.vy = 0;
    }
    function localStrength(d, c) {
      return d[c] * 1.5 + d[left[c]] + d[right[c]] + d[up[c]] + d[down[c]];
    }
    function fight(p) {
      const c = p.cell, own = localStrength(density[p.team], c);
      let challenger = -1, strongest = 0, tied = false;
      for (let i = 0; i < seats; i++) {
        if (i === p.team) continue;
        const opp = localStrength(density[i], c);
        if (opp > strongest) { strongest = opp; challenger = i; tied = false; }
        else if (opp === strongest && opp > 0) tied = true;
      }
      if (challenger === -1) { p.armor = Math.min(1.1, p.armor + DT * 0.21); return; }
      if (tied) return;
      const enemy = density[challenger];
      const flank = Number(enemy[left[c]] > 1 && enemy[right[c]] > 1) + Number(enemy[up[c]] > 1 && enemy[down[c]] > 1);
      const pressure = (strongest - own) / (strongest + own + 5);
      if (pressure < -0.2 && flank === 0) { p.armor = Math.min(1.1, p.armor + DT * 0.12); return; }
      p.armor -= (0.12 + Math.max(0, pressure) * 1.6 + flank * 0.26) * Math.min(1, strongest / 7) * DT;
      if (p.armor > 0) return;
      counts[p.team]--; counts[challenger]++; converted[challenger]++;
      p.team = challenger; p.armor = 0.76 + random() * 0.38; p.branch = branchAt(challenger, p);
    }
    function servicePumps() {
      let total = counts.reduce((a, b) => a + b, 0);
      for (let j = 0; j < pumps.length; j++) {
        const p = pumps[(j + pumpRotation) % pumps.length];
        if (p.color >= 0 && counts[p.color] === 0) releasePump(p);
        let first = -1, max = 0, second = 0;
        for (let i = 0; i < seats; i++) {
          const value = counts[i] > 0 ? p.counts[i] : 0;
          if (value > max) { second = max; max = value; first = i; }
          else if (value > second) second = value;
        }
        if (first >= 0 && max > second) {
          const rate = Math.min(1, (max - second) / 50) * DT * 0.66;
          if (p.color < 0) p.color = first;
          if (first === p.color) {
            p.value = Math.min(1, p.value + rate);
            if (p.value >= 1 && p.owner !== first) { p.owner = first; captures[first]++; }
          } else {
            p.value -= rate;
            if (p.value <= 0) { releasePump(p); p.color = first; }
          }
        }
        if (p.owner < 0 || total >= LIMIT) continue;
        p.supply += DT;
        if (p.supply >= 0.19) {
          addParticle(p.owner, p, 11); p.supply -= 0.19; total++;
          // Whenever the cap is reached the next free slot goes to the following pump.
          if (total === LIMIT) { pumpRotation = (pumps.indexOf(p) + 1) % pumps.length; break; }
        }
      }
    }
    function simulate() {
      tick++; indexField();
      ids.forEach((id, team) => {
        if (!dc[team] && counts[team]) targets[team].forEach((goal, branch) => steer(flows[team][branch], goal));
      });
      const phase = tick / 30, spinX = Math.cos(phase * 6), spinY = Math.sin(phase * 6), ebb = phase % 10.5 < 3.9;
      for (const p of points) if (p) { move(p, spinX, spinY, ebb); fight(p); }
      servicePumps(); endCheck(false);
    }
    function step(dt) {
      if (finished || !Number.isFinite(dt) || dt <= 0) return;
      carry += dt;
      while (carry + 1e-9 >= DT && !finished) { simulate(); carry -= DT; }
    }
    function ranks() {
      const order = ids.map((id, seat) => ({ id, seat, count: counts[seat], converted: converted[seat], captures: captures[seat], disconnected: dc[seat], rank: null }))
        .sort((a, b) => Number(a.disconnected) - Number(b.disconnected) || b.count - a.count || a.seat - b.seat);
      for (let i = 0; i < order.length; i++) {
        if (!order[i].disconnected) order[i].rank = i > 0 && order[i - 1].count === order[i].count ? order[i - 1].rank : i + 1;
      }
      return order;
    }
    function snapshot() {
      let data = '';
      for (const p of points) data += encodePoint(p, tick);
      return {
        v: 1, t: tick / 30, tick, remaining: DURATION - tick / 30, done: finished, reason,
        n: ids.slice(), c: counts.slice(), dc: dc.slice(), ranks: ranks(), data,
        g: gate, gateCooldown: Math.max(0, gateReady - tick) / 30, crystal: crystalOwner,
        ice: Math.max(0, highestFrozenTick - tick) / 30,
        pumps: pumps.map(p => [p.owner, p.color, Math.round(100 * p.value)]),
        targets: targets.map(ts => ts.map(p => [Math.round(p.x), Math.round(p.y)]))
      };
    }
    return { step, input, disconnect, snapshot, get finished() { return finished; } };
  }
  return { createBattle, layout, decodePoints, DURATION };
});

},
"./lan-art": function(module,exports,require){
'use strict';
// Generated by tools/sync-lan-art.cjs from arena.js, inkwash.js and trials/tide.js.
// The source functions are identical to the ones used in the single-player game.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.LanArt = api;
})(typeof window !== 'undefined' ? window : null, function () {
function chartArt(madeCanvas, teams) {
  const tau = Math.PI * 2, rotated = false;
  let ctx, width, height, motes = [];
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
  return {
    paint(canvas, w, h, level) {
      width = w; height = h; const c = canvas.getContext('2d');
      c.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      chart(c, level);
    },
    reef: island, gate: shutter,
    pump(c, p, index, t) { ctx = c; drawInlet(p, index, t, false); },
    crystal(c, item, t, ice) { ctx = c; drawCrystal(item, t, ice); },
    motes() { return motes; }
  };
}
function brushArt(board, landscapeImage) {
  const TAU = Math.PI * 2, turned = false;
  const paper = '#eee6d2', gold = '#a87926', indigo = '#284957', cinnabar = '#a13d2d';
  let g, W, H, sheet, innerX = new Float32Array(128), innerY = new Float32Array(128);
  const taper = new Map(), noiseMap = new Uint8Array(128 * 128);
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
  const grainRandom = random(314536);
  for (let i = 0; i < noiseMap.length; i++) noiseMap[i] = Math.floor(grainRandom() * 256);
  return {
    paint(canvas, w, h, level, imageReady) { sheet=canvas; W=w; H=h; drawPaper(level,imageReady); },
    reef: rock, gate: sluice,
    pump(c, p, index, t, top) { g=c; seal(p, index, t, 'classic', top); },
    crystal(c, item, t, ice) { g=c; jade(item,t,ice); }
  };
}
    function drawArrows(ctx, x, y, length, dx, dy) {
      const backX = x - length * dx, backY = y - length * dy;
      ctx.moveTo(backX, backY);
      ctx.lineTo(x, y);
      ctx.moveTo(x - 4 * dx + 3 * dy, y - 4 * dy - 3 * dx);
      ctx.lineTo(x, y);
      ctx.lineTo(x - 4 * dx - 3 * dy, y - 4 * dy + 3 * dx);
    }
return {chartArt, brushArt, drawArrows};
});

},
"./lan-scenery": function(module,exports,require){
'use strict';
(function (root, factory) {
  const common = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const api = factory(common ? require('./lan-art') : root.LanArt);
  if (common) module.exports = api;
  if (root) root.LanScenery = api;
})(typeof window !== 'undefined' ? window : null, function (artwork) {
  const tau = Math.PI * 2;
  const lamp = ['#9ff5de', '#ffd0a0', '#ffeb9d', '#e2ceff'];
  const pumpFill = ['rgba(16,189,167,.12)','rgba(241,120,72,.13)','rgba(230,174,51,.14)','rgba(165,139,235,.14)'];
  const dye = ['#263f47','#a44029','#966c1e','#70517c'];
  const level = 5;

  function nativeCanvas(width, height) {
    if (typeof wx !== 'undefined' && wx.createOffscreenCanvas) return wx.createOffscreenCanvas({type:'2d', width, height});
    if (typeof document !== 'undefined') return document.createElement('canvas');
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width,height);
    throw Error('无法创建战场离屏画布');
  }
  function visible(tr, x, y, w, h) {
    return x+w >= tr.left && y+h >= tr.top && x <= tr.left+tr.w && y <= tr.top+tr.h;
  }
  function inView(tr, pt, radius) { return visible(tr,pt.x-radius,pt.y-radius,radius*2,radius*2); }
  function createScenery(options={}) {
    const ink = options.skin==='ink' || options.skin==='inkwash';
    const image = options.image;
    const allocate = options.makeCanvas || nativeCanvas;
    const palette = ink ? dye : lamp;
    function canvas(w=1,h=1) {
      const el=allocate(w,h);
      if (!el) throw Error('无法创建战场离屏画布');
      if (el.width!==w) el.width=w;
      if (el.height!==h) el.height=h;
      return el;
    }
    const art = ink ? artwork.brushArt(canvas,image) : artwork.chartArt(canvas,lamp);
    let cachedMap=null, paintingReady=false, bed=null, reefs=[], gates=[];

    function sprite(r,paint) {
      const pad=8, density=1.65, x=Math.floor(r.x-pad), y=Math.floor(r.y-pad);
      const w=Math.ceil(r.x+r.w+pad-x), h=Math.ceil(r.y+r.h+pad-y);
      const el=canvas(Math.ceil(w*density),Math.ceil(h*density)), c=el.getContext('2d');
      const sx=el.width/w, sy=el.height/h;
      c.setTransform(sx,0,0,sy,-x*sx,-y*sy);
      paint(c);
      return {canvas:el,x,y,w,h};
    }
    // Caustic fringes trace each reef on the seabed. The solid silhouette
    // painted by the campaign remains aligned with the collision boundary.
    function paintShallows(c,r,serial) {
      const cx=r.x+r.w/2, cy=r.y+r.h/2;
      c.save();
      for (let k=3;k>0;k--) {
        c.beginPath();
        for (let i=0;i<=80;i++) {
          const a=i*tau/80, u=Math.cos(a), v=Math.sin(a);
          const displace=Math.sin(a*7+serial)*1.1+Math.sin(a*11-serial*.7)*.75;
          const x=cx+Math.sign(u)*Math.abs(u)**.43*(r.w/2+k*2.45+displace);
          const y=cy+Math.sign(v)*Math.abs(v)**.43*(r.h/2+k*1.95+displace);
          if (!i) c.moveTo(x,y); else c.lineTo(x,y);
        }
        c.closePath();
        c.fillStyle=ink?'rgba(94,117,103,.035)':'rgba(62,161,159,.058)'; c.fill();
        c.strokeStyle=ink?'rgba(82,105,91,.14)':'rgba(132,215,201,.14)'; c.lineWidth=k===1?.85:.52; c.stroke();
      }
      c.restore();
    }
    function channelOutline(c,r) {
      const x=r.x,y=r.y,w=r.w,h=r.h;
      c.beginPath();c.moveTo(x+w*.49,y);
      c.bezierCurveTo(x+w*.80,y+8,x+w*.96,y+19,x+w*.95,y+42);
      c.bezierCurveTo(x+w*.91,y+h*.37,x+w*.99,y+h*.62,x+w*.96,y+h-35);
      c.bezierCurveTo(x+w*.91,y+h-9,x+w*.66,y+h-2,x+w*.57,y+h);
      c.bezierCurveTo(x+w*.42,y+h-4,x+w*.08,y+h-12,x+w*.05,y+h-41);
      c.bezierCurveTo(x+w*.08,y+h*.62,x+w*.02,y+h*.40,x+w*.06,y+34);
      c.bezierCurveTo(x+w*.10,y+15,x+w*.36,y+4,x+w*.49,y);c.closePath();
    }
    function paintChannel(c,r) {
      c.save();channelOutline(c,r);c.clip();
      const wash=c.createLinearGradient(r.x,0,r.x+r.w,0);
      const rgb=ink?'69,122,117':'54,151,158';
      wash.addColorStop(0,'rgba('+rgb+',0)'); wash.addColorStop(.12,'rgba('+rgb+',.13)');
      wash.addColorStop(.5,'rgba('+rgb+',.17)'); wash.addColorStop(.88,'rgba('+rgb+',.13)'); wash.addColorStop(1,'rgba('+rgb+',0)');
      c.fillStyle=wash; c.fillRect(r.x,r.y,r.w,r.h);
      // Long engraved streamlines, visually continuous beneath the gates.
      for (let col=0;col<8;col++) {
        c.beginPath();
        for(let step=0;step<=50;step++){
          const t=step/50, y=r.y+r.h*t;
          const x=r.x+r.w*(col+.55)/8+Math.sin(t*9+col*.75)*2.4+Math.sin(t*16-col)*.8;
          if(!step)c.moveTo(x,y);else c.lineTo(x,y);
        }
        c.strokeStyle=ink?'rgba(64,105,93,.18)':'rgba(126,219,211,.18)';
        c.lineWidth=col%3?.43:.68; c.stroke();
      }
      c.restore();
    }
    // Sketch a broken crest over the original rock face. Each ledge remains
    // inside its rectangular solid; the shallow water fringe is traversable.
    function reefCrest(c,r,serial) {
      const vertical=r.h>r.w, long=vertical?r.h:r.w, deep=vertical?r.w:r.h;
      const count=Math.max(2,Math.round(long/24));
      c.save(); c.translate(r.x+r.w/2,r.y+r.h/2);
      if(vertical)c.rotate(Math.PI/2);
      const tint=ink?['#c9c9af','#949f89','#65796c','#52685c']:['#6c8382','#516c70','#395460','#2d4550'];
      function face(points,color) {
        c.beginPath();c.moveTo(points[0][0],points[0][1]);
        for(let i=1;i<points.length;i++)c.lineTo(points[i][0],points[i][1]);
        c.closePath();c.fillStyle=color;c.fill();
      }
      for(let k=0;k<count;k++){
        const tilt=Math.sin(serial*2.7+k*5.4), alt=Math.cos(serial+k*2.6);
        const unit=(long-7)/count, w=unit*(.76+.15*tilt);
        const x=-long/2+3+unit*k, y=-deep*.29+alt*deep*.10;
        const h=Math.min(deep*.38,5+Math.abs(tilt)*6);
        const a=[x,y+h*.34], b=[x+w*(.16+.10*alt),y-h*.17],
          d=[x+w*.68,y-h*.11], e=[x+w,y+h*.34],
          f=[x+w*.83,y+h*.71], g=[x+w*.24,y+h*.92];
        c.globalAlpha=ink?.48:.52;
        face([a,b,d,e,f,g],tint[1]);face([a,b,d,[x+w*.49,y+h*.34]],tint[0]);
        face([a,[x+w*.49,y+h*.34],g],tint[2]);face([[x+w*.49,y+h*.34],e,f,g],tint[3]);
        c.beginPath();c.moveTo(a[0],a[1]);c.lineTo(b[0],b[1]);c.lineTo(d[0],d[1]);
        c.strokeStyle=ink?'rgba(71,86,71,.59)':'rgba(160,196,182,.55)';c.lineWidth=.52;c.stroke();
      }
      c.restore();
    }
    function ensure(map) {
      const ready=!!(image && image.complete!==false && (image.naturalWidth||image.width)>0 && (image.naturalHeight||image.height)>0);
      if (bed && cachedMap===map && (!ink || ready===paintingReady)) return;
      cachedMap=map; paintingReady=ready;
      if (!bed || bed.width!==map.width || bed.height!==map.height) bed=canvas(map.width,map.height);
      art.paint(bed,map.width,map.height,level,ready);
      const c=bed.getContext('2d');
      c.save(); c.setTransform(bed.width/map.width,0,0,bed.height/map.height,0,0);
      paintChannel(c,map.current); map.walls.forEach((r,i)=>paintShallows(c,r,i)); c.restore();
      reefs=map.walls.map((r,i)=>sprite(r,ctx=>{
        art.reef(ctx,r,i,level);
        reefCrest(ctx,r,i);
      }));
      gates=map.gates.map(r=>[false,true].map(open=>sprite(r,ctx=>art.gate(ctx,{...r,open}))));
    }
    function drawCurrent(c,r,state,tr) {
      if (!visible(tr,r.x,r.y,r.w,r.h)) return;
      const t=state.t||0, phase=t%10.5, ebb=phase<3.9, left=(ebb?3.9:10.5)-phase;
      const dx=ebb?.346:-.511, dy=ebb?.938:-.86;
      const color=ink?(ebb?'129,72,43':'34,99,92'):(ebb?'246,161,93':'98,238,217');
      c.save(); channelOutline(c,r); c.clip();
      const stride=39, movement=(t*20)%stride;
      c.beginPath(); c.lineCap='round'; c.lineJoin='round'; c.lineWidth=left<1.5?1.42:1.04;
      c.strokeStyle='rgba('+color+','+(ink?.57:.70)+')';
      for (let col=0;col<4;col++) {
        for(let yy=r.y-stride;yy<r.y+r.h+stride;yy+=stride) {
          artwork.drawArrows(c,r.x+9+col*26+dx*movement,yy+(col%2)*16+dy*movement,8.5,dx,dy);
        }
      }
      c.stroke(); c.restore();
    }
    function pumpState(map,state,i) {
      const data=state.pumps[i]||[-1,-1,0], owner=data[0], progress=data[2]/100;
      return {...map.pumps[i],r:28,owner,hue:palette[owner],fillColor:pumpFill[owner],
        capture:progress>0 && progress<1?progress:0,captureColor:palette[data[1]]};
    }
    function drawBase(c,map,state,tr,time) {
      ensure(map);
      const x=Math.max(0,tr.left),y=Math.max(0,tr.top);
      const w=Math.min(map.width,tr.left+tr.w)-x,h=Math.min(map.height,tr.top+tr.h)-y;
      if(w<=0||h<=0) return;
      c.drawImage(bed,x,y,w,h,x,y,w,h);
      if (!ink) {
        c.save(); c.fillStyle='rgba(171,230,220,.47)'; c.beginPath();
        for (const p of art.motes()) {
          const px=(p.x+Math.sin(time*.14+p.phase)*2+map.width)%map.width;
          const py=(p.y-(time*p.speed)%map.height+map.height)%map.height;
          if (!visible(tr,px,py,2,2)) continue;
          c.moveTo(px+p.r,py);c.arc(px,py,p.r,0,tau);
        }
        c.fill(); c.restore();
      }
      drawCurrent(c,map.current,state,tr);
      for(let i=0;i<map.pumps.length;i++) if(inView(tr,map.pumps[i],42)) art.pump(c,pumpState(map,state,i),i,time,false);
    }
    function drawSprite(c,tr,item) {
      if (visible(tr,item.x,item.y,item.w,item.h)) c.drawImage(item.canvas,item.x,item.y,item.w,item.h);
    }
    function pumpTop(c,p,i,t) {
      if (ink) { art.pump(c,p,i,t,true); }
      else {
        c.save(); c.beginPath(); c.arc(p.x,p.y,12,0,tau);c.clip();
        art.pump(c,p,i,t,false);c.restore();
        if (p.capture>0) {
          c.save(); c.strokeStyle=p.captureColor;c.lineWidth=2.25;c.beginPath();
          c.arc(p.x,p.y,p.r+1.5,-Math.PI/2,-Math.PI/2+tau*p.capture); c.stroke();c.restore();
        }
      }
      if(p.owner<0) return;
      // Four different flag shapes remain distinguishable when pumps are occupied.
      const x=p.x, y=p.y-p.r-4, shape=p.owner;
      c.save(); c.translate(x,y); c.beginPath();
      if (shape===1) c.arc(0,0,3.45,0,tau);
      else if (shape===3) c.rect(-3,-3,6,6);
      else if (shape===2) {c.moveTo(0,-4);c.lineTo(3.8,3);c.lineTo(-3.8,3);c.closePath();}
      else {c.moveTo(0,-4);c.lineTo(3.65,0);c.lineTo(0,4);c.lineTo(-3.65,0);c.closePath();}
      c.fillStyle=palette[shape];c.fill();c.strokeStyle=ink?'#f1e3c9':'#0c2931';c.lineWidth=.85;c.stroke();c.restore();
    }
    function drawFront(c,map,state,tr,time) {
      ensure(map);
      for(const reef of reefs) drawSprite(c,tr,reef);
      for(let i=0;i<gates.length;i++) drawSprite(c,tr,gates[i][i===state.g?1:0]);
      if (inView(tr,map.crystal,42)) art.crystal(c,{...map.crystal,taken:state.crystal>=0},time,state.ice||0);
      for(let i=0;i<map.pumps.length;i++) if(inView(tr,map.pumps[i],42)) pumpTop(c,pumpState(map,state,i),i,time);
    }
    return {drawBase,drawFront};
  }
  return {createScenery};
});

},
"./lan-liquid": function(module,exports,require){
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

},
"./lan-field": function(module,exports,require){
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

},
"./lan-room": function(module,exports,require){
'use strict';

// Transport contract: bind(port) returns the bound port (or a promise); port 0
// requests an ephemeral port. onMessage(fn) delivers {address, port, data}.
// send(address, port, Uint8Array) preserves one datagram. A browser relay must
// forward 255.255.255.255 to every other endpoint bound to the destination port.
// close() releases the endpoint; the same transport can be bound again.
const LanRoom = (() => {
  const PORT = 39137;
  const BROADCAST = '255.255.255.255';
  const VERSION = 2;
  const DROP_AFTER = 1600;
  const GRACE = 5000;
  const LOAD_LIMIT = 12000;
  const COUNTDOWN = 2000;
  const SHARD = 1100;
  const GROUP = 6;
  const HEADER = 24;
  const MAX_FRAME = 128 * 1024;
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  const decoder = typeof TextDecoder === 'function' ? new TextDecoder() : null;

  function utf8(text) {
    if (encoder) return encoder.encode(text);
    const str = unescape(encodeURIComponent(text));
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
    return bytes;
  }
  function fromUtf8(bytes) {
    if (decoder) return decoder.decode(bytes);
    let str = '';
    for (let i = 0; i < bytes.length; i += 4096) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
    return decodeURIComponent(escape(str));
  }
  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return null;
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
  const label = (value, fallback) => String(value || fallback).slice(0, 22);
  const at = (a, b) => a && b && a.port === b.port && a.address === b.address;
  const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 50;

  // Short literal runs and backward references compress repeated JSON keys and
  // coordinates, without platform-specific zlib dependencies or shared history.
  function pack(src) {
    if (src.length < 100) return src;
    const index = new Int32Array(8192);
    const out = new Uint8Array(src.length + Math.ceil(src.length / 128) + 12);
    let write = 0, i = 0, literal = 0;
    function flush(end) {
      while (literal < end) {
        const count = Math.min(end - literal, 128);
        out[write++] = count - 1;
        out.set(src.subarray(literal, literal + count), write);
        write += count;
        literal += count;
      }
    }
    while (i + 4 <= src.length) {
      const hash = ((src[i] * 317 + src[i+1] * 263 + src[i+2] * 29) ^ src[i+3]) & 8191;
      const prev = index[hash] - 1;
      index[hash] = i + 1;
      let n = 0;
      if (prev >= 0 && i - prev <= 65535) {
        while (n < 130 && i + n < src.length && src[prev+n] === src[i+n]) n++;
      }
      if (n < 4) { i++; continue; }
      flush(i);
      const offset = i - prev;
      out[write++] = 128 + n - 3;
      out[write++] = offset >>> 8;
      out[write++] = offset & 255;
      i += n;
      literal = i;
    }
    flush(src.length);
    return write < src.length ? out.subarray(0, write) : src;
  }
  function unpack(src, rawSize) {
    const out = new Uint8Array(rawSize);
    let i = 0, j = 0;
    while (i < src.length) {
      const token = src[i++];
      if (token < 128) {
        const n = token + 1;
        if (i + n > src.length || j + n > rawSize) return null;
        out.set(src.subarray(i, i+n), j);
        i += n; j += n;
      } else {
        if (i + 2 > src.length) return null;
        const distance = src[i++] * 256 + src[i++];
        const n = token - 128 + 3;
        if (!distance || distance > j || j + n > rawSize) return null;
        for (let k = 0; k < n; k++, j++) out[j] = out[j-distance];
      }
    }
    return j === rawSize ? out : null;
  }
  function framePackets(frame, epoch, seq) {
    const json = JSON.stringify(frame);
    if (typeof json !== 'string' || json.length > MAX_FRAME) throw Error('战场快照超过上限或无法编码');
    const raw = utf8(json);
    if (raw.length > MAX_FRAME) throw Error('战场快照超过上限');
    const packed = pack(raw);
    const count = Math.ceil(packed.length / SHARD), packets = [];
    function packet(body, index, parity) {
      const data = new Uint8Array(HEADER + body.length);
      data[0] = 215; data[1] = VERSION; data[2] = packed !== raw ? 1 : 0; data[3] = parity ? 1 : 0;
      const h = new DataView(data.buffer);
      h.setUint32(4, epoch); h.setUint32(8, seq); h.setUint32(12, packed.length);
      h.setUint32(16, raw.length); h.setUint16(20, index);
      data.set(body, HEADER);
      packets.push(data);
    }
    for (let start = 0; start < count; start += GROUP) {
      const parity = new Uint8Array(Math.min(SHARD, packed.length));
      for (let i = start; i < Math.min(count, start + GROUP); i++) {
        const block = packed.subarray(i*SHARD, (i+1)*SHARD);
        packet(block, i, false);
        for (let j = 0; j < block.length; j++) parity[j] ^= block[j];
      }
      packet(parity, start / GROUP, true);
    }
    return packets;
  }
  function readShard(bytes, frames, epoch, lastSeq, now) {
    if (bytes.length <= HEADER || bytes.length > HEADER + SHARD || bytes[1] !== VERSION || bytes[2] > 1 || bytes[3] > 1) return;
    const h = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const seq = h.getUint32(8), size = h.getUint32(12), raw = h.getUint32(16), index = h.getUint16(20);
    if (h.getUint32(4) !== epoch || seq <= lastSeq || !size || size > MAX_FRAME || raw < size || raw > MAX_FRAME) return;
    const count = Math.ceil(size / SHARD), groups = Math.ceil(count / GROUP);
    const parity = Boolean(bytes[3]), part = bytes.subarray(HEADER);
    const expected = parity ? Math.min(size, SHARD) : Math.min(size-index*SHARD, SHARD);
    if (part.length !== expected || index >= (parity ? groups : count)) return;
    let f = frames.get(seq);
    if (!f) {
      for (const [key, old] of frames) if (now-old.born > 800 || seq-key > 3) frames.delete(key);
      if (frames.size >= 4) {
        const min = Math.min(...frames.keys());
        if (seq < min) return;
        frames.delete(min);
      }
      f = {size,raw,compressed:bytes[2],data:new Array(count),parity:new Map(),seen:0,born:now};
      frames.set(seq,f);
    }
    if (f.size !== size || f.raw !== raw || f.compressed !== bytes[2]) return;
    const group = parity ? index : Math.floor(index / GROUP);
    if (parity) f.parity.set(group,part);
    else if (!f.data[index]) { f.data[index] = part; f.seen++; }
    if (f.parity.has(group)) {
      let missing = -1, total = 0;
      const start = group*GROUP, end = Math.min(count,start+GROUP);
      for (let k=start;k<end;k++) if (!f.data[k]) { total++; missing=k; }
      if (total === 1) {
        const recovered = f.parity.get(group).slice();
        for (let k=start;k<end;k++) if (k !== missing) {
          const b = f.data[k];
          for (let j=0;j<b.length;j++) recovered[j] ^= b[j];
        }
        f.data[missing] = recovered.subarray(0, Math.min(SHARD, size-missing*SHARD));
        f.seen++;
      }
    }
    if (f.seen !== count) return;
    const data = new Uint8Array(size);
    for (let i=0;i<count;i++) data.set(f.data[i], i*SHARD);
    frames.delete(seq);
    const decoded = f.compressed ? unpack(data,raw) : (raw === size ? data : null);
    if (decoded) {
      const frame = JSON.parse(fromUtf8(decoded));
      for (const key of frames.keys()) if (key <= seq) frames.delete(key);
      return {seq,frame,time:now};
    }
  }

  function createWxTransport(api) {
    const wxApi = api || (typeof wx !== 'undefined' ? wx : null);
    let socket = null, listener = null, errorListener = null;
    return {
      bind(port) {
        if (!wxApi || typeof wxApi.createUDPSocket !== 'function') throw Error('当前微信版本未提供局域网 UDP，请更新微信后重试');
        if (socket) this.close();
        const sock = socket = wxApi.createUDPSocket();
        try {
          sock.onMessage(msg => {
            if (sock !== socket || !listener || !msg.remoteInfo) return;
            const data = asBytes(msg.message);
            if (data) listener({address: msg.remoteInfo.address, port: msg.remoteInfo.port, data});
          });
          sock.onError(err => { if (sock === socket && errorListener) errorListener(err); });
          return port ? sock.bind(port) : sock.bind();
        } catch (e) { this.close(); throw e; }
      },
      onMessage(fn) { listener = fn; },
      onError(fn) { errorListener = fn; },
      send(address, port, value) {
        if (!socket) return;
        const data = asBytes(value);
        const message = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
        socket.send({address, port, message, setBroadcast: address === BROADCAST});
      },
      close() {
        const active = socket;
        socket = null;
        if (active) { try { active.close(); } catch (_) {} }
      }
    };
  }

  function createLanRoom(options = {}) {
    const transport = options.transport || createWxTransport();
    const now = options.now || Date.now;
    const selfId = uid(), token = uid() + uid();
    const selfName = label(options.name,'玩家');
    const listeners = new Map(), rooms = new Map(), peers = new Map(), shards = new Map();
    let generation=0, bound=false, phase='idle', isHost=false, roomId='', roomName='', remote=null;
    let matchId='', epoch=0, config=null, result=null, lastCompleted=null, reportedMatch='', revision=0, lastRevision=-1;
    let lastHost=0, lastPulse=-Infinity, lastSearch=-Infinity, loadAt=0, localReady=false, joinedAt=0;
    let countdownId='', countdownEnd=null, startedAt=-Infinity;
    let frameSeq=0, lastFrameSeq=0, lastFrameAt=-Infinity, frames=[];
    let aimSeq=0, pendingAim=null;
    let nextInput=1, pending=[], lastInputAt=-Infinity, lastErrorAt=-Infinity;

    function on(type,fn) {
      if (!listeners.has(type)) listeners.set(type,new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type).delete(fn);
    }
    function emit(type,payload) {
      const group = listeners.get(type);
      if (group) for (const fn of [...group]) fn(payload);
    }
    function report(message) { emit('error',{message:String(message)}); }
    function sendData(dest,data) {
      if (!bound || !dest) return;
      try { transport.send(dest.address,dest.port,data); }
      catch (e) {
        if (now() - lastErrorAt > 1800) { lastErrorAt=now(); report(e.message || '局域网发包失败'); }
      }
    }
    function message(dest,type,body={}) {
      const data = utf8(JSON.stringify({v:VERSION,t:type,r:roomId,...body}));
      if (data.length <= 12000) sendData(dest,data);
    }
    function mySlot() { return peers.get(selfId)?.slot ?? -1; }
    function members() {
      return [...peers.values()].sort((a,b)=>a.slot-b.slot).map(p=>({
        id:p.id,name:p.name,slot:p.slot,connected:p.connected,ready:!!p.ready,forfeited:!!p.forfeited
      }));
    }
    function countdownMs() { return phase==='loading' && countdownEnd!==null ? Math.max(0,countdownEnd-now()) : null; }
    function getState() {
      return {phase,isHost,selfId,slot:mySlot(),roomId,roomName,
        rooms:[...rooms.values()].map(({last,...entry})=>({...entry})),
        players:members(),config,matchId,result,countdownMs:countdownMs()};
    }
    function state() { emit('state',getState()); }
    function getFrames() { return frames.slice(); }
    function clearRound() {
      countdownId=''; countdownEnd=null; startedAt=-Infinity;
      frameSeq=0; lastFrameSeq=0; lastFrameAt=-Infinity; shards.clear(); frames=[];
      aimSeq=0; pendingAim=null; nextInput=1; pending=[]; lastInputAt=-Infinity; localReady=false;
      for (const p of peers.values()) { p.inputSeq=0; p.aimSeq=0; p.waiting=new Map(); p.ready=false; p.countdownAck=''; }
    }
    function reset() {
      generation++; bound=false;
      try { transport.close(); } catch (_) {}
      clearRound(); rooms.clear(); peers.clear();
      phase='idle'; isHost=false; roomId=''; roomName=''; remote=null;
      matchId=''; epoch=0; config=null; result=null; lastCompleted=null; reportedMatch=''; revision=0; lastRevision=-1;
      lastPulse=-Infinity; lastSearch=-Infinity; lastErrorAt=-Infinity;
    }
    function closed(msg) {
      reset(); state(); emit('closed',{message:msg});
    }
    function hostState(dest) {
      message(dest,'state',{name:roomName,phase,revision,matchId,epoch,config,result,countdownId,countdownMs:countdownMs(),lastCompleted:phase==='results'?null:lastCompleted,players:members()});
    }
    function broadcastState() {
      lastPulse=now();
      for (const p of peers.values()) if (p.id !== selfId && !p.forfeited) hostState(p.endpoint);
    }
    function changed() { revision++; broadcastState(); state(); }
    function makePeer(id,name,slot,secret,endpoint) {
      return {id,name:label(name,'玩家'),slot,secret,endpoint,seen:now(),connected:true,ready:false,
        forfeited:false,inputSeq:0,aimSeq:0,waiting:new Map()};
    }
    async function setup(hosting,name) {
      leave();
      const attempt=++generation;
      try {
        const port=await transport.bind(hosting?PORT:0);
        if (attempt!==generation) return false;
        if (!Number.isInteger(port) || port<1 || port>65535) throw Error('无法绑定局域网通信端口');
        bound=true; isHost=hosting;
        if (hosting) {
          roomId=uid(); roomName=label(name,selfName+'的房间'); phase='lobby';
          peers.set(selfId,makePeer(selfId,selfName,0,token,null));
          changed();
        } else {
          phase='searching'; discover(); state();
        }
        return true;
      } catch (e) {
        if (attempt===generation) { reset(); state(); report(e.message || '房间网络初始化失败'); }
        return false;
      }
    }
    function host(name) { return setup(true,name); }
    function discover() { lastSearch=now(); message({address:BROADCAST,port:PORT},'find'); }
    function search() {
      if (phase==='searching') { discover(); return Promise.resolve(true); }
      return setup(false);
    }
    function requestJoin() { message(remote,'join',{id:selfId,k:token,name:selfName}); }
    function join(id) {
      const room=rooms.get(id);
      if (phase!=='searching' || !room || room.count>=4 || room.phase!=='lobby') return false;
      roomId=id; roomName=room.name; remote={address:room.address,port:room.port};
      phase='joining'; joinedAt=now(); lastHost=joinedAt; lastPulse=joinedAt;
      requestJoin(); state(); return true;
    }
    function cancelLoading() {
      phase='lobby'; matchId=''; epoch=0; config=null; clearRound(); changed();
    }
    function start(settings={}) {
      if (!isHost || phase!=='lobby') return false;
      refreshPresence();
      const online=members().filter(p=>p.connected);
      if (online.length<2 || online.length>4) return false;
      for (const p of [...peers.values()]) if (!p.connected) { message(p.endpoint,'denied',{reason:'房间已进入对局'}); peers.delete(p.id); }
      clearRound(); config=settings; result=null; matchId=uid();
      epoch=(Math.random()*4294967295 >>> 0) || 1; loadAt=now(); phase='loading'; changed();
      emit('loading',{config,matchId}); return true;
    }
    function attemptStart() {
      if (phase!=='loading') return;
      const ps=[...peers.values()];
      if (ps.length<2 || ps.some(p=>!p.connected || !p.ready)) return;
      const t=now();
      if (countdownEnd!==null && t<countdownEnd) return;
      if (countdownEnd===null || ps.some(p=>p.id!==selfId && p.countdownAck!==countdownId)) {
        // If a device never received the countdown, announce a fresh deadline
        // to everyone instead of letting the host enter a match by itself.
        countdownId=uid(); countdownEnd=t+COUNTDOWN; changed(); return;
      }
      startedAt=t; phase='playing'; changed(); emit('start',{config,matchId});
    }
    function ready() {
      if (phase!=='loading') return false;
      localReady=true;
      if (isHost) {
        const p=peers.get(selfId);
        if (!p.ready) { p.ready=true; changed(); }
        attemptStart();
      } else message(remote,'ready',{id:selfId,k:token,matchId});
      return true;
    }
    function sendPending() {
      if (!pending.length && !pendingAim) return;
      lastInputAt=now();
      // Do not cross the practical datagram MTU. Send separately for larger inputs.
      let batch=[], chars=0;
      for (const cmd of pending.slice(0,12)) {
        if (batch.length && chars+cmd.bytes>850) { sendBatch(); }
        batch.push([cmd.seq,cmd.input]); chars+=cmd.bytes;
      }
      if (batch.length || pendingAim) sendBatch();
      function sendBatch() {
        message(remote,'input',{id:selfId,k:token,matchId,commands:batch,aim:pendingAim});
        batch=[]; chars=0;
      }
    }
    function sendInput(input) {
      if (phase!=='playing') return false;
      if (isHost) { emit('input',{playerId:selfId,slot:mySlot(),input}); return true; }
      // Drag samples describe the desired position now. A lost move must never
      // delay a later turn or make a player replay old finger positions.
      if (input && Object.keys(input).length===1 && Array.isArray(input.targets)
          && input.targets.length>0 && input.targets.length<=2
          && input.targets.every(p=>p && Number.isFinite(p.x) && Number.isFinite(p.y))) {
        const first = !pendingAim;
        pendingAim={seq:++aimSeq,targets:input.targets.map(p=>({x:p.x,y:p.y}))};
        if (first || now()-lastInputAt>=24) sendPending();
        return true;
      }
      const serialized=JSON.stringify(input);
      if (typeof serialized!=='string' || serialized.length>1400 || pending.length>=128) return false;
      pending.push({seq:nextInput++,input,bytes:utf8(serialized).length+12});
      if (now()-lastInputAt>=25 || pending.length===1) sendPending();
      return true;
    }
    function publishFrame(frame) {
      if (!isHost || phase!=='playing' || now()-lastFrameAt<63) return false;
      lastFrameAt=now();
      let packets;
      try { packets=framePackets(frame,epoch,++frameSeq); } catch(e) { report(e.message); return false; }
      for (const p of peers.values()) if (p.connected && p.id!==selfId) for (const packet of packets) sendData(p.endpoint,packet);
      return true;
    }
    function finish(value) {
      if (!isHost || phase!=='playing') return false;
      result=value; lastCompleted={matchId,result}; phase='results'; changed(); emit('result',result); return true;
    }
    function returnToLobby() {
      if (!isHost || phase!=='results') return false;
      for (const [id,p] of peers) if (!p.connected || p.forfeited) peers.delete(id);
      phase='lobby'; config=null; result=null; matchId=''; epoch=0; clearRound(); changed(); return true;
    }
    function leave() {
      if (bound && isHost) for (const p of peers.values()) if (p.endpoint) {
        for (let n=0;n<2;n++) message(p.endpoint,'bye');
      }
      if (bound && !isHost && remote) for (let n=0;n<2;n++) message(remote,'leave',{id:selfId,k:token});
      const active=phase!=='idle';
      reset(); if (active) state();
    }
    function departed(p) {
      if (p.forfeited) return;
      p.connected=false; p.forfeited=true; p.ready=false;
      const note={playerId:p.id,id:p.id,slot:p.slot};
      if (phase==='lobby' || phase==='loading') peers.delete(p.id);
      if (phase==='loading') cancelLoading();
      else changed();
      emit('departed',note);
    }
    function acceptJoin(m,src) {
      if (!validId(m.id) || !validId(m.k) || m.id===selfId) return;
      const p=peers.get(m.id);
      if (p) {
        if (p.secret===m.k && !p.forfeited && now()-p.seen>=GRACE) departed(p);
        if (p.secret!==m.k || p.forfeited) { message(src,'denied',{reason:'原席位已失效'}); return; }
        p.endpoint=src; p.seen=now();
        if (!p.connected) { p.connected=true; changed(); } else hostState(src);
        return;
      }
      if (phase!=='lobby' || peers.size>=4) {
        message(src,'denied',{reason:phase==='lobby'?'房间已满':'对局已经开始'}); return;
      }
      const used=new Set(members().map(x=>x.slot)), slot=[1,2,3].find(x=>!used.has(x));
      if (slot===undefined) return;
      peers.set(m.id,makePeer(m.id,m.name,slot,m.k,src)); changed();
    }
    function hostReceive(m,src) {
      if (m.t==='find') {
        message(src,'offer',{name:roomName,count:peers.size,capacity:4,phase}); return;
      }
      if (m.r!==roomId) return;
      if (m.t==='join') { acceptJoin(m,src); return; }
      const p=peers.get(m.id);
      if (!p || p.id===selfId || p.secret!==m.k || p.forfeited || !at(p.endpoint,src)) return;
      if (now()-p.seen>=GRACE) { departed(p); message(src,'denied',{reason:'原席位已失效'}); return; }
      p.seen=now();
      if (m.t==='leave') { departed(p); return; }
      if (!p.connected) { p.connected=true; changed(); }
      if (m.t==='ping') { message(src,'pong',{revision}); return; }
      if (m.matchId!==matchId) return;
      if (m.t==='ready' && phase==='loading') {
        if (!p.ready) { p.ready=true; changed(); }
        attemptStart();
      } else if (m.t==='countAck' && phase==='loading' && countdownId && m.countdownId===countdownId) {
        p.countdownAck=countdownId;
      } else if (m.t==='input' && phase==='playing' && Array.isArray(m.commands)) {
        const aim=m.aim;
        if (aim && Number.isSafeInteger(aim.seq) && aim.seq>p.aimSeq && Array.isArray(aim.targets)
            && aim.targets.length>0 && aim.targets.length<=2 && aim.targets.every(point=>point && Number.isFinite(point.x) && Number.isFinite(point.y))) {
          p.aimSeq=aim.seq;
          emit('input',{playerId:p.id,slot:p.slot,input:{targets:aim.targets}});
        }
        for (const c of m.commands.slice(0,12)) {
          if (Array.isArray(c) && c.length===2 && Number.isInteger(c[0]) && c[0]>p.inputSeq && c[0]<=p.inputSeq+128) p.waiting.set(c[0],c[1]);
        }
        while (p.waiting.has(p.inputSeq+1)) {
          const seq=++p.inputSeq, input=p.waiting.get(seq);
          p.waiting.delete(seq); emit('input',{playerId:p.id,slot:p.slot,input});
        }
        message(src,'ack',{matchId,seq:p.inputSeq,aim:p.aimSeq});
      }
    }
    function backToSearch(reason) {
      roomId=''; roomName=''; remote=null; peers.clear(); matchId=''; epoch=0; config=null; result=null;
      clearRound(); phase='searching'; lastRevision=-1; discover(); state(); report(reason);
    }
    function receiveCountdown(m) {
      if (phase!=='loading' || m.matchId!==matchId || !validId(m.countdownId) ||
          !Number.isFinite(m.countdownMs) || m.countdownMs<0 || m.countdownMs>COUNTDOWN) return;
      // Relative bounds avoid comparing wall clocks across phones. A later,
      // slower duplicate cannot move the observed deadline further into the future.
      const estimate=now()+m.countdownMs;
      countdownEnd=countdownId===m.countdownId && countdownEnd!==null ? Math.min(countdownEnd,estimate) : estimate;
      countdownId=m.countdownId;
      message(remote,'countAck',{id:selfId,k:token,matchId,countdownId});
    }
    function applyState(m) {
      if (m.revision===lastRevision && phase==='loading') { receiveCountdown(m); return; }
      if (!Number.isInteger(m.revision) || m.revision<=lastRevision || !Array.isArray(m.players) ||
          m.players.length<1 || m.players.length>4 || !['lobby','loading','playing','results'].includes(m.phase)) return;
      const own=m.players.find(p=>p.id===selfId);
      if (!own) return;
      if (own.forfeited) { closed('重连时限已过，已离开本局'); return; }
      const previousPhase=phase, previousMatch=matchId;
      // A quick rematch can overtake a lost results announcement. The following
      // revision also carries the previous result for players of that match.
      if (m.lastCompleted && previousMatch && previousMatch===m.lastCompleted.matchId && reportedMatch!==previousMatch) {
        reportedMatch=previousMatch; emit('result',m.lastCompleted.result);
      }
      const departedPlayers=m.players.filter(p=>p.forfeited && !peers.get(p.id)?.forfeited);
      if (m.matchId!==matchId || m.phase==='lobby' && phase!=='lobby') clearRound();
      lastRevision=m.revision; phase=m.phase; matchId=m.matchId; epoch=m.epoch; roomName=m.name;
      config=m.config; result=m.result;
      peers.clear(); for (const p of m.players) peers.set(p.id,p);
      receiveCountdown(m); state();
      if (phase==='loading' && (previousPhase!=='loading' || previousMatch!==matchId)) emit('loading',{config,matchId});
      if (phase==='playing' && (previousPhase!=='playing' || previousMatch!==matchId)) emit('start',{config,matchId});
      if (phase==='results' && reportedMatch!==matchId) { reportedMatch=matchId; emit('result',result); }
      for (const p of departedPlayers) emit('departed',{playerId:p.id,id:p.id,slot:p.slot});
    }
    function remoteReceive(m,src) {
      if (m.t==='offer' && phase==='searching' && validId(m.r)) {
        const old=rooms.get(m.r);
        const entry={id:m.r,name:label(m.name,'房间'),count:m.count,capacity:4,address:src.address,port:src.port,phase:m.phase,last:now()};
        if (!Number.isInteger(m.count) || m.count<1 || m.count>4 || !['lobby','loading','playing','results'].includes(m.phase)) return;
        if (!old && rooms.size>=48) return;
        rooms.set(m.r,entry);
        if (!old || old.count!==entry.count || old.phase!==entry.phase || old.name!==entry.name) state();
        return;
      }
      if (!remote || !at(src,remote) || m.r!==roomId) return;
      lastHost=now();
      if (m.t==='bye') { closed('房主已关闭房间'); return; }
      if (m.t==='denied') {
        if (phase==='joining') backToSearch(m.reason||'无法加入房间');
        else closed(m.reason||'重连时限已过');
        return;
      }
      if (m.t==='state') applyState(m);
      if (m.t==='ack' && m.matchId===matchId && Number.isInteger(m.seq)) {
        pending=pending.filter(c=>c.seq>m.seq);
        if(pendingAim && m.aim===pendingAim.seq) pendingAim=null;
      }
    }
    transport.onMessage(({address,port,data})=>{
      const bytes=asBytes(data);
      if (!bound || !bytes?.length || typeof address!=='string' || !Number.isInteger(port)) return;
      const src={address,port};
      if (bytes[0]===215) {
        if (isHost || phase!=='playing' || !at(src,remote)) return;
        let item;
        try { item=readShard(bytes,shards,epoch,lastFrameSeq,now()); } catch (_) { return; }
        if (item) {
          lastHost=now(); lastFrameSeq=item.seq; frames.push(item); if (frames.length>2) frames.shift();
          emit('frame',item.frame);
        }
        return;
      }
      if (bytes[0]!==123 || bytes.length>12000) return;
      let m;
      try { m=JSON.parse(fromUtf8(bytes)); } catch (_) { return; }
      if (!m || m.v!==VERSION || typeof m.t!=='string') return;
      if (isHost) hostReceive(m,src); else remoteReceive(m,src);
    });
    if (transport.onError) transport.onError(e=>{
      if (bound && now()-lastErrorAt>1800) {
        lastErrorAt=now(); report((e && (e.errMsg||e.message)) || '局域网通信中断，请检查 Wi-Fi 与本地网络权限');
      }
    });
    function refreshPresence() {
      const t=now();
      for (const p of [...peers.values()]) {
        if (p.id===selfId || p.forfeited) continue;
        const age=t-p.seen;
        if (age>=GRACE) { departed(p); continue; }
        if (age>=DROP_AFTER && p.connected) {
          p.connected=false; p.ready=false;
          if (phase==='loading') cancelLoading();
          else changed();
        }
      }
    }
    function tick() {
      if (!bound) return;
      const t=now();
      if (phase==='searching') {
        let removed=false;
        for (const [id,room] of rooms) if (t-room.last>3800) { rooms.delete(id); removed=true; }
        if (removed) state();
        if (t-lastSearch>=700) discover();
        return;
      }
      if (isHost) {
        refreshPresence();
        if (phase==='loading') {
          if (t-loadAt>=LOAD_LIMIT) { cancelLoading(); report('有设备未完成开局同步，已返回房间'); }
          else attemptStart();
        }
        const pulse=phase==='playing' && t-startedAt<1500 ? 120 : phase==='loading' ? 280 : 750;
        if (t-lastPulse>=pulse) broadcastState();
        return;
      }
      if (!remote) return;
      if (phase==='joining' && t-joinedAt>4300) { backToSearch('房间未响应，请刷新后再试'); return; }
      if (t-lastHost>=GRACE+2000) { closed('与房主失去连接'); return; }
      if (t-lastPulse>=(phase==='joining' || phase==='loading'?275:550)) {
        lastPulse=t;
        if (phase==='joining' || t-lastHost>DROP_AFTER-300) requestJoin();
        else if (phase==='loading' && localReady) message(remote,'ready',{id:selfId,k:token,matchId});
        else message(remote,'ping',{id:selfId,k:token});
      }
      if (phase==='playing' && (pending.length || pendingAim) && t-lastInputAt>=55) sendPending();
    }
    return {host,search,join,start,ready,sendInput,publishFrame,finish,returnToLobby,leave,tick,getState,getFrames,on};
  }
  return {createLanRoom,createWxTransport,DISCOVERY_PORT:PORT};
})();
if (typeof module!=='undefined' && module.exports) module.exports=LanRoom;

},
"./game-view": function(module,exports,require){
'use strict';

const PAPER = '#eee9de';
const INK = '#292e2b';
const MUTED = '#565d54';
const TEAL = '#006f68';
const CORAL = '#b84331';
const TEAM = [TEAL, CORAL];
function rounded(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function box(ctx, x, y, w, h, r, color) {
  rounded(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

function label(ctx, value, x, y, size, color = INK, weight = 500, align = 'left') {
  ctx.font = weight + ' ' + size + 'px system-ui, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function dot(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function line(ctx, x1, y1, x2, y2, color, width = 1) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function createInkLayer(createCanvas, world) {
  if (!createCanvas) return null;
  try {
    const ratio = 0.35;
    const width = Math.round(world.width * ratio);
    const height = Math.round(world.height * ratio);
    const canvas = createCanvas();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(width, height);
    const density = [new Uint16Array(width * height), new Uint16Array(width * height)];
    const kernel = [];
    const radius = 3;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const distance = Math.hypot(dx, dy);
        if (distance <= radius) {
          kernel.push({ dx, dy, amount: Math.round(102 * (1 - distance / (radius + 0.25)) ** 2) });
        }
      }
    }
    return { canvas, ctx, image, density, width, height, ratio, kernel };
  } catch (error) {
    // The same game can render as individual droplets on older Canvas runtimes.
    return null;
  }
}

function drawInk(ctx, layer, world, particles) {
  if (layer) {
    const { width, height, ratio, density, kernel, image } = layer;
    density[0].fill(0);
    density[1].fill(0);
    for (const particle of particles) {
      const x = Math.round(particle.x * ratio);
      const y = Math.round(particle.y * ratio);
      const ink = density[particle.team];
      for (const sample of kernel) {
        const px = x + sample.dx;
        const py = y + sample.dy;
        if (px >= 0 && px < width && py >= 0 && py < height) {
          ink[py * width + px] += sample.amount;
        }
      }
    }

    const pixels = image.data;
    for (let i = 0, offset = 0; i < density[0].length; i++, offset += 4) {
      const teal = density[0][i];
      const coral = density[1][i];
      const amount = Math.max(teal, coral);
      if (amount < 25) {
        pixels[offset + 3] = 0;
        continue;
      }
      const edge = Math.min(1, Math.max(0, (116 - amount) / 75));
      const shade = Math.min(26, Math.max(0, (amount - 125) / 19));
      if (teal >= coral) {
        pixels[offset] = 10 + 40 * edge;
        pixels[offset + 1] = 142 + 30 * edge - shade;
        pixels[offset + 2] = 126 + 39 * edge - shade;
      } else {
        pixels[offset] = 229 + 10 * edge - shade;
        pixels[offset + 1] = 99 + 48 * edge - shade;
        pixels[offset + 2] = 69 + 55 * edge;
      }
      pixels[offset + 3] = Math.min(245, (amount - 25) * 4);
    }
    layer.ctx.putImageData(image, 0, 0);
    ctx.drawImage(layer.canvas, 0, 0, world.width, world.height);
  }

  for (let team = 0; team < TEAM.length; team++) {
    ctx.beginPath();
    const radius = layer ? 1.15 : 2.75;
    for (let i = 0; i < particles.length; i++) {
      const particle = particles[i];
      if (particle.team === team && (!layer || i % 8 === 0)) {
        ctx.moveTo(particle.x + radius, particle.y);
        ctx.arc(particle.x, particle.y, radius, 0, Math.PI * 2);
      }
    }
    ctx.fillStyle = layer ? ['#c6f2dbad', '#fff1ceab'][team] : TEAM[team];
    ctx.fill();
  }
}

function drawGate(ctx, gate) {
  if (!gate.open) return;
  line(ctx, gate.x + 2, gate.y + gate.h / 2, gate.x + gate.w - 2,
    gate.y + gate.h / 2, '#7aaa98', 1);
  for (let x = gate.x + 7; x < gate.x + gate.w; x += 8) {
    line(ctx, x, gate.y + 4, x, gate.y + 8, '#87ad9e');
    line(ctx, x, gate.y + gate.h - 8, x, gate.y + gate.h - 4, '#87ad9e');
  }
}

function drawObstacle(ctx, obstacle) {
  const { x, y, w, h, gate } = obstacle;
  box(ctx, x, y + 2, w, h, 3, '#332d2d38');
  box(ctx, x, y, w, h, 3, gate ? '#aa613f' : '#7c857c');
  box(ctx, x + 1, y + 1, w - 2, h - 4, 2, gate ? '#cf9570' : '#a4aca0');
  if (gate) {
    ctx.save();
    rounded(ctx, x + 2, y + 2, w - 4, h - 5, 2);
    ctx.clip();
    for (let at = x - h; at < x + w; at += 7) {
      line(ctx, at, y + h, at + h, y, '#a86747', 2);
    }
    ctx.restore();
  } else if (w >= 18 && h >= 11) {
    dot(ctx, x + 5, y + h / 2 - 1, 1.3, '#68756e');
    dot(ctx, x + w - 5, y + h / 2 - 1, 1.3, '#68756e');
  }
}

function drawPump(ctx, pump, elapsed, index) {
  const { x, y, r, owner, capture } = pump;
  const color = TEAM[owner] || '#64736b';
  const pulse = 0.5 + 0.5 * Math.sin(elapsed * 4 + index * Math.PI);
  dot(ctx, x, y, r + pulse * 2.5, owner === 0 ? '#c3e8d4' : owner === 1 ? '#f4d6c8' : '#e8e8dc');
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  if (Math.abs(capture) > 0.01) {
    ctx.beginPath();
    ctx.arc(x, y, r + 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.abs(capture));
    ctx.strokeStyle = capture > 0 ? TEAL : CORAL;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  dot(ctx, x, y, Math.min(11, r * 0.44), '#f8f6eb');
  line(ctx, x - 4, y, x + 4, y, color, 1.45);
  line(ctx, x, y - 4, x, y + 4, color, 1.45);
}

function drawTarget(ctx, target, pulling) {
  ctx.beginPath();
  ctx.arc(target.x, target.y, pulling ? 13 : 10, 0, Math.PI * 2);
  ctx.strokeStyle = '#f3fbec';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = TEAL;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  dot(ctx, target.x, target.y, 2.5, TEAL);
}

function drawArena(ctx, battle, world, layer, elapsed, mode, hasTarget, pulling) {
  const { width, height } = world;
  ctx.save();

  box(ctx, -1, -1, width + 2, height + 3, 16, '#a5aaa0');
  rounded(ctx, 0, 0, width, height, 15);
  ctx.clip();
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#f4e7d9');
  gradient.addColorStop(0.46, '#f5f2e7');
  gradient.addColorStop(1, '#e1eadd');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);

  ctx.beginPath();
  for (let x = 12; x < width; x += 16) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = 12; y < height; y += 16) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.lineWidth = 0.55;
  ctx.strokeStyle = '#64706829';
  ctx.stroke();


  for (const gate of battle.gates || []) drawGate(ctx, gate);
  battle.pumps.forEach((pump, index) => drawPump(ctx, pump, elapsed, index));
  drawInk(ctx, layer, world, battle.particles);
  for (const obstacle of battle.obstacles) drawObstacle(ctx, obstacle);
  if (battle.crystal && !battle.crystal.taken) {
    const {x,y}=battle.crystal;
    ctx.save();ctx.translate(x,y);ctx.rotate(Math.PI/4);
    ctx.fillStyle='#397f9a';ctx.fillRect(-8,-8,16,16);ctx.strokeStyle='#e9fdff';ctx.strokeRect(-5,-5,10,10);ctx.restore();
  }
  for (const pump of battle.pumps) {
    if (pump.active || pump.done) label(ctx, pump.done ? '✓' : '目标', pump.x, pump.y-pump.r-7, 10, '#864e26', 700, 'center');
  }
  if (battle.reinforcement?.active) label(ctx,'援军',battle.reinforcement.x,battle.reinforcement.y,12,CORAL,700,'center');
  if (battle.trial?.draw) {
    ctx.save();
    battle.trial.draw(ctx, {rotated:false,reducedMotion:false,time:elapsed,artTime:elapsed}, true, (x,y,value)=>{
      ctx.save();ctx.font='600 10px sans-serif';const w=ctx.measureText(value).width+8;
      ctx.fillStyle='rgba(248,246,235,.91)';ctx.fillRect(x-w/2,y-7,w,14);label(ctx,value,x,y,10,INK,600,'center');ctx.restore();
    });
    ctx.restore();
  }
  if (mode === 'play' && hasTarget) for (const target of battle.targets) drawTarget(ctx,target,pulling);
  ctx.restore();
}


module.exports = { createInkLayer, drawArena };

},
"./shell": function(module,exports,require){
'use strict';
const {createInkLayer,drawArena}=require('./game-view');
const LanBattle=require('./lan-battle');
const LanField=require('./lan-field');
const WIDTH=400, HEIGHT=735, STEP=1/30;
const palettes = {
  tech: {paper:'#090f14',card:'#111e25',quiet:'#17272c',ink:'#edf3ef',muted:'#9aaeb0',teal:'#86e9d3',line:'#304249',gold:'#efaa78',primaryInk:'#0b2724',disabled:'#19282c',hero:'#12323a',overlay:'#102025',teams:['#86e9d3','#ff977d','#e9c27c','#c6a9ed']},
  ink: {paper:'#ede7d7',card:'#f5efdf',quiet:'#e5decb',ink:'#29382e',muted:'#676655',teal:'#285954',line:'#b8af96',gold:'#9e4534',primaryInk:'#fff4dc',disabled:'#ded8c6',hero:'#d9d7bb',overlay:'#f6efdf',teams:['#246b62','#aa4a3c','#936c23','#796081']}
};
const arena={x:20,y:111,width:360,height:484};
const limit=(v,a,b)=>Math.max(a,Math.min(b,v));
const inside=(p,r)=>p.x>=r.x&&p.y>=r.y&&p.x<=r.x+r.width&&p.y<=r.y+r.height;
const serial=n=>String(n).padStart(2,'0');
function box(g,x,y,w,h,r,fill,stroke) {
  r=Math.min(r,w/2,h/2); g.beginPath(); g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);
  g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath();
  if(fill){g.fillStyle=fill;g.fill();} if(stroke){g.strokeStyle=stroke;g.lineWidth=1;g.stroke();}
}
function generateName(){return ['青汐','潮生','渡川','清浦','岚舟','雨泽'][Math.floor(Math.random()*6)]+' '+Math.floor(100+Math.random()*900);}
function createShell({canvas,single,makeCanvas,createNet,openWebCampaign,read,write,controls,networkHint,
  skin:initialSkin='tech',sound:initialSound=true,image,coverImage,onCue,onThemeChange,onSoundChange}) {
  const g=canvas.getContext('2d');
  let skin=initialSkin==='ink'?'ink':'tech',sound=initialSound!==false,color=palettes[skin],traditional=skin==='ink';
  let screen='home', buttons=[], presses=new Map(), touches=new Map(), display=true;
  let width=WIDTH,height=HEIGHT,dpr=1,scale=1,ox=0,oy=0,prev=0,dirty=true;
  let safeTop=0,safeBottom=0,viewW=WIDTH,viewH=HEIGHT;
  let lanView={x:0,y:50,width:WIDTH,height:HEIGHT-50};
  let feedback=null,localAt=0,captureBase=0,captureAt=0,lastTouchCue=0;
  const cue=(name,event)=>onCue?.(name,event);
  function setSkin(value) {
    const next=value==='ink'?'ink':'tech';
    if(next===skin)return;
    skin=next;traditional=skin==='ink';color=palettes[skin];
    field?.setSkin?.(skin);onThemeChange?.(skin);dirty=true;
  }
  function setSound(value) { const next=!!value;if(next!==sound){sound=next;onSoundChange?.(next);dirty=true;} }
function txt(g,s,x,y,size=15,c=color.ink,weight=500,align='left',max) {
  g.font=weight+' '+size+'px '+(traditional && weight>=600 ? '"Ink Tide Song","Songti SC",STSong,serif' : '"Instrument Sans","PingFang SC",sans-serif');
  g.textAlign=align;g.textBaseline='middle';g.fillStyle=c;
  if(max)g.fillText(String(s),x,y,max);else g.fillText(String(s),x,y);
}
function wrap(g,s,x,y,w,fs,leading=22,c=color.muted){
  g.font='500 '+fs+'px "PingFang SC", sans-serif';let line='';
  for(const ch of String(s)){if(ch==='\n'||g.measureText(line+ch).width>w){txt(g,line,x,y,fs,c);y+=leading;line='';if(ch==='\n')continue;}line+=ch;}
  if(line){txt(g,line,x,y,fs,c);y+=leading;}return y;
}
  let tab=0,stage=0,battle=null,soloMode='ready',ink=null,aimed=false,acc=0;
  let net=null,sim=null,field=null,latest=null,result=null,roomState=null,info='',infoUntil=0;
  let simAcc=0,sendAt=0,inputAt=0,clock=0,activeMatch='',playIds=[],confirmLeave=false;
  let searchPage=0, asPlayer='', hiddenAt=0;
  try {asPlayer=read?.('inktide.lan.name')||'';}catch{}
  if(!asPlayer){asPlayer=generateName();try{write?.('inktide.lan.name',asPlayer);}catch{}}
  let best=[];try{const old=read?.('inktide.solo.times');if(Array.isArray(old))best=old.slice();}catch{}
  function resize(w,h,ratio,top=0,bottom=0) {
    width=Math.max(1,w);height=Math.max(1,h);dpr=Math.max(1,Math.min(2,ratio||1));
    safeTop=limit(top,0,height*.30);safeBottom=limit(bottom,0,height*.25);
    if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr);
    if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr);
    resetTouches();dirty=true;
  }
  function resetTouches(){
    touches.clear();presses.clear();field?.touch([],lanView);
    if(screen==='solo'&&battle?.targets.length>1)battle.setTargets([]);
  }
  function go(next){resetTouches();screen=next;confirmLeave=false;dirty=true;buttons=[];}
  function notify(msg,ms=6000){info=String(msg||'');infoUntil=Date.now()+ms;dirty=true;}
  function transform() {
    const usable=Math.max(1,height-safeTop-safeBottom);
    if(screen==='solo'||screen==='atlas'){
      scale=Math.max(.05,Math.min(width/WIDTH,usable/HEIGHT));viewW=WIDTH;viewH=HEIGHT;
      ox=(width-WIDTH*scale)/2;oy=safeTop+(usable-HEIGHT*scale)/2;
    }else{
      scale=limit(Math.min(width/360,usable/315),.55,1.15);
      viewW=width/scale;viewH=usable/scale;ox=0;oy=safeTop;
    }
    const topBar=viewH<430?45:51;
    lanView={x:0,y:topBar,width:viewW,height:Math.max(1,viewH-topBar)};
  }
  function button(x,y,w,h,title,act,{style='light',enabled=true,detail='',left=false,icon='',cueName='nav'}={}) {
    const rect={x,y,width:w,height:h,title,act,enabled,cueName};buttons.push(rect);
    const primary=style==='primary'&&enabled,quiet=style==='quiet',rad=traditional?3:quiet?7:9;
    const fg=!enabled?color.muted:primary?color.primaryInk:color.ink;
    box(g,x,y,w,h,rad,!enabled?color.disabled:primary?color.teal:quiet?color.quiet:color.card,primary?null:color.line);
    const pad=detail?15:12, align=detail||left?'left':'center', iconSize=detail?28:18;
    const tx=align==='left'?x+pad+(icon?iconSize+9:0):x+w/2+(icon?10:0);
    if(icon)drawIcon(x+(align==='left'?pad+iconSize/2:Math.max(13,w/2-title.length*7-10)),y+h/2,iconSize,icon,primary?fg:color.teal);
    txt(g,title,tx,y+(detail?h*.36:h*.5),quiet?13:detail?19:15,fg,680,align,w-(align==='left'?pad*2+(icon?iconSize+14:0)+12:16));
    if(detail) {
      txt(g,detail,tx,y+h*.72,12,primary?(traditional?'#d1dfcd':'#294e48'):color.muted,480,'left',w-(tx-x)-34);
      txt(g,'›',x+w-18,y+h/2,23,primary?fg:color.teal,540,'center');
    }
  }
  function drawIcon(x,y,size,type,c) {
    g.save();g.translate(x,y);g.scale(size/24,size/24);g.strokeStyle=c;g.fillStyle=c;
    g.lineWidth=1.6;g.lineCap='round';g.lineJoin='round';g.beginPath();
    if(type==='wave'){ for(const off of [-4,0,4]){g.moveTo(-8,off+1);g.bezierCurveTo(-3,off+4,0,off-5,5,off-2);g.lineTo(8,off-3);} }
    else if(type==='network'){g.moveTo(-7,5);g.lineTo(0,-6);g.lineTo(7,5);g.closePath();g.stroke();for(const [a,b] of [[-7,5],[0,-6],[7,5]]){g.beginPath();g.arc(a,b,2.5,0,Math.PI*2);g.fill();} }
    else if(type==='play'){g.moveTo(-4,-7);g.lineTo(7,0);g.lineTo(-4,7);g.closePath();}
    else if(type==='gate'){g.moveTo(-8,-8);g.lineTo(-8,8);g.moveTo(8,-8);g.lineTo(8,8);g.moveTo(-5,-3);g.lineTo(4,-3);g.lineTo(1,-6);g.moveTo(5,3);g.lineTo(-4,3);g.lineTo(-1,6);}
    else if(type==='search'){g.arc(-2,-2,5.8,0,Math.PI*2);g.moveTo(2,2);g.lineTo(8,8);}
    else {g.moveTo(-6,0);g.lineTo(6,0);g.moveTo(0,-6);g.lineTo(0,6);}
    g.stroke();g.restore();
  }
  function brand(x,y) {
    box(g,x,y-14,28,28,traditional?3:14,traditional?'#963e32':'#193833',traditional?'#81372c':'#42736a');
    drawIcon(x+14,y,22,'wave',traditional?'#fff2d8':'#a0edd9');
  }
  function head(title,back){txt(g,title,20,24,23,color.ink,750);if(back)button(302,4,80,40,'返回',back,{style:'quiet'});}
  function toolbar(title,back,fight=false) {
    const margin=viewW<540?13:22, bh=fight?37:40,y=fight?3:7;
    let right=viewW-margin;
    const add=(title,fn,w)=>{right-=w;button(right,y,w,bh,title,fn,{style:'quiet'});right-=5;};
    if(back)add('返回',back,45);
    add(traditional?'科技':'水墨',()=>setSkin(traditional?'tech':'ink'),46);
    add(sound?'静音':'开声',()=>setSound(!sound),46);
    brand(margin,fight?21:27);
    txt(g,title,margin+36,fight?22:26,fight?16:19,color.ink,720,'left',right-margin-39);
    if(!fight){g.fillStyle=color.line;g.fillRect(margin,55,viewW-margin*2,1);}
  }
  function beginStage(i){stage=i;battle=single.createBattle(68111+(i+1)*6791,i<0?undefined:i);if(!ink)ink=createInkLayer(makeCanvas,battle.world);soloMode='ready';acc=0;aimed=false;go('solo');}
  function soloEnd(){soloMode='end';resetTouches();cue('stop');cue(battle.winner===0?'win':'lose');if(stage>=0&&battle.winner===0){const t=Math.max(.1,battle.elapsed);best[stage]=Math.min(best[stage]||Infinity,t);try{write?.('inktide.solo.times',best);}catch{}}}
  function steerSolo(){const pts=Array.from(touches.values()).map(p=>({x:Math.max(0,Math.min(359,p.x-arena.x)),y:Math.max(0,Math.min(483,p.y-arena.y))}));if(pts.length){battle.setTargets(pts);aimed=true;}else if(battle.targets.length>1)battle.setTargets([]);}
  function lobbyReset(){field?.touch([],lanView);sim=null;field=null;activeMatch='';latest=null;feedback=null;simAcc=0;playIds=[];resetTouches();cue('stop');}
  function dropNet(){
    const old=net;net=null;roomState=null;confirmLeave=false;
    if(old){try{old.leave();}catch{}}
    lobbyReset();result=null;
  }
  function netCall(fn){try{const out=fn();if(out&&typeof out.catch==='function')out.catch(e=>notify(e.message||e));return out;}catch(e){notify(e.message||e);}}
  function connect(role) {
    if(networkHint){notify(networkHint,12000);return;}
    dropNet();go('room');info='';searchPage=0;
    try {
      const channel=createNet(asPlayer);net=channel;roomState=channel.getState();
      const on=(type,fn)=>channel.on(type,v=>{if(net===channel){fn(v);dirty=true;}});
      on('state',s=>{roomState=s;if(s.phase==='lobby'&&activeMatch)lobbyReset();});
      on('error',v=>notify(v.message));
      on('closed',v=>{net=null;roomState=null;lobbyReset();go('network');notify(v.message||'房间已关闭');});
      on('loading',v=>{
        roomState=channel.getState();activeMatch=v.matchId;result=null;latest=null;resetTouches();
        playIds=roomState.players.slice().sort((a,b)=>a.slot-b.slot).map(p=>p.id);
        field=LanField.createField(roomState.selfId,{skin,makeCanvas,image});
        sim=roomState.isHost?LanBattle.createBattle(playIds,v.config?.seed||1):null;
        if(sim){latest=sim.snapshot();field.update(latest,Date.now());}
        channel.ready();
      });
      on('start',()=>{simAcc=0;sendAt=0;localAt=0;inputAt=0;prev=0;captureBase=0;captureAt=0;feedback=null;cue('start');});
      on('input',({playerId,input})=>{if(sim)sim.input(playerId,input);});
      on('departed',({playerId})=>{if(sim)sim.disconnect(playerId);});
      on('frame',v=>acceptFrame(v,Date.now()));
      on('result',v=>{result=v;resetTouches();confirmLeave=false;cue('stop');const me=v.ranks?.find(r=>r.id===roomState?.selfId);cue(me?.rank===1&&!me.disconnected?'win':'lose',me);});
      netCall(()=>role==='host'?channel.host(asPlayer+'的房间'):channel.search());
    }catch(e){dropNet();go('network');notify(e.message);}
  }
  function leaveRoom(){dropNet();go('network');info='';}
  function backFromRoom(){
    if(['playing','loading'].includes(roomState?.phase)){confirmLeave=true;resetTouches();dirty=true;}else leaveRoom();
  }
  function asset(source) {
    const media=typeof source==='function'?source(skin):source;
    if(media && !media.width && (media.tech||media.ink))return media[skin];
    return media;
  }
  function hero(x,y,w,h,title,subtitle) {
    const radius=traditional?3:8;
    g.save();box(g,x,y,w,h,radius,color.hero);g.clip();
    const pic=asset(coverImage), iw=pic&&(pic.naturalWidth||pic.width), ih=pic&&(pic.naturalHeight||pic.height);
    if(iw>0&&ih>0){
      const zoom=Math.max(w/iw,h/ih),sw=w/zoom,sh=h/zoom;
      g.drawImage(pic,(iw-sw)*.62,(ih-sh)*.48,sw,sh,x,y,w,h);
    }else{
      g.save();g.translate(x+w*.80,y+h*.60);
      for(let i=0;i<17;i++){
        g.beginPath();const r=12+i*13;
        for(let j=0;j<=84;j++){const a=j*Math.PI/42,k=r*(1+.13*Math.sin(a*3+.5)+.10*Math.cos(2*a+i*.13));
          const px=Math.cos(a)*k*1.30,py=Math.sin(a)*k*.72;if(!j)g.moveTo(px,py);else g.lineTo(px,py);}
        g.strokeStyle=traditional?(i%4?'#adb69d':'#789486'):(i%4?'#315454':'#588783');g.lineWidth=i%4?.8:1.3;g.stroke();
      }
      g.restore();
    }
    const fade=g.createLinearGradient(x,y,x+w,y);
    fade.addColorStop(0,traditional?'rgba(245,239,217,.98)':'rgba(4,20,27,.98)');
    fade.addColorStop(.44,traditional?'rgba(245,239,217,.74)':'rgba(5,25,30,.72)');
    fade.addColorStop(1,traditional?'rgba(245,239,217,0)':'rgba(4,21,25,.05)');g.fillStyle=fade;g.fillRect(x,y,w,h);
    if(!traditional && w>225 && h>90){
      const cx=x+w-34,cy=y+30;g.strokeStyle='rgba(178,237,220,.55)';g.lineWidth=.9;g.beginPath();g.arc(cx,cy,13,0,2*Math.PI);
      g.moveTo(cx-18,cy);g.lineTo(cx+18,cy);g.moveTo(cx,cy-18);g.lineTo(cx,cy+18);g.stroke();
    }
    g.restore();
    box(g,x+.5,y+.5,w-1,h-1,radius,null,color.line);
    const pad=w>500?33:20,headline=h>160?35:h>98?28:22;
    txt(g,title,x+pad,y+h*.48,headline,traditional?'#253d31':'#eff9f3',740,'left',w-pad*2);
    txt(g,subtitle,x+pad,y+h*.48+headline*.95,h>92?13:11,traditional?'#465c4c':'#a8d8cc',580,'left',w-pad*2);
  }
  function layout() {
    const margin=limit(viewW*.038,14,32), total=Math.min(1100,viewW-margin*2);
    const x=(viewW-total)/2, top=viewH<430?66:76, bottom=viewH-(viewH<430?12:24);
    const wide=total>=630||(total>=490&&viewW>viewH*1.45), gap=wide?limit(total*.034,17,34):12;
    const a=wide?Math.round(total*.425):total;
    return {x,top,w:total,h:Math.max(1,bottom-top),wide,gap,heroW:a,
      rx:wide?x+a+gap:x,rw:wide?total-a-gap:total};
  }
  function sceneIntro(title,sub,body,map) {
    const l=layout();
    if(l.wide){
      hero(l.x,l.top,l.heroW,l.h,title,sub);
      const bh=body?wrap(g,body,l.rx+2,l.top+12,l.rw-4,14,21,color.muted)-l.top+8:0;
      return {x:l.rx,y:l.top+bh,w:l.rw,h:l.h-bh};
    }
    const hh=map?limit(l.h*.34,106,252):limit(l.h*.20,74,156);
    hero(l.x,l.top,l.w,hh,title,sub);
    let y=l.top+hh+16;
    if(body)y=wrap(g,body,l.x+2,y+8,l.w-4,14,21,color.muted)+10;
    return {x:l.x,y,w:l.w,h:l.top+l.h-y};
  }
  function menuPage(home){
    toolbar(home?'墨潮实验室':'局域网联机',home?null:()=>go('home'));
    const a=sceneIntro(home?'液体战争':'双泵潮湾',home?'引流 · 分兵 · 夺泵':'2–4 人  /  自由混战  /  120 秒',
      home?'':'一人创建房间，其余玩家连接同一 Wi-Fi，搜索房间后加入。',true);
    const bh=limit((a.h-12)/2,52,92),y=a.y;
    if(home){
      button(a.x,y,a.w,bh,'单机游玩',()=>{if(openWebCampaign)openWebCampaign();else go('atlas');},{detail:'20 关战役  ·  经典双泵回廊',icon:'play'});
      button(a.x,y+bh+12,a.w,bh,'局域网联机',()=>{info='';go('network');},{style:'primary',detail:'2–4 人同网对抗  ·  双泵潮湾',icon:'network'});
    }else{
      button(a.x,y,a.w,bh,'创建房间',()=>connect('host'),{style:'primary',detail:'成为房主，至少两人时开始',icon:'create'});
      button(a.x,y+bh+12,a.w,bh,'搜索房间',()=>connect('search'),{detail:'加入同一局域网的等候室',icon:'search'});
    }
  }
  function roomsPage(){
    const s=roomState||net?.getState();if(!s)return;
    if(s.phase==='playing'&&!confirmLeave){drawFight(s);return;}
    if(confirmLeave){
      toolbar('离开对局');const a=sceneIntro('离开对局',s.isHost?'房主离场':'退出席位',
        s.isHost?'你是房主。离开后，所有人的本局对战将结束。':'离开后将退出本局，并释放你的席位。');
      button(a.x,a.y,a.w,48,'继续对战',()=>{confirmLeave=false;dirty=true;},{style:'primary'});
      button(a.x,a.y+58,a.w,46,'离开房间',leaveRoom);return;
    }
    if(s.phase==='results'){
      const res=result||s.result||latest||{},rows=res.ranks||[],me=rows.find(r=>r.id===s.selfId);
      toolbar('对战结算');const a=sceneIntro(me&&!me.disconnected?'第 '+me.rank+' 名':'对战结束',
        res.reason==='left'?'对手已离开':res.reason==='time'?'潮汐已退':'对局结束',
        me&&Number.isFinite(me.converted)?'本局同化 '+me.converted+' 滴  ·  占泵 '+me.captures+' 次':'');
      const rh=limit((a.h-107)/Math.max(1,rows.length)-4,28,61);
      rows.forEach((r,i)=>{
        const y=a.y+i*(rh+4),member=s.players.find(p=>p.id===r.id),nm=member?.name||r.name||('墨客 '+(r.seat+1));
        box(g,a.x,y,a.w,rh,traditional?2:6,r.id===s.selfId?color.quiet:color.card,r.id===s.selfId?color.teal:color.line);
        txt(g,r.disconnected?'—':'#'+r.rank,a.x+11,y+rh/2,18,color.teams[r.seat]||color.teal,700);
        txt(g,nm+(r.id===s.selfId?'（你）':''),a.x+55,y+rh/2,15,color.ink,600,'left',a.w-141);
        txt(g,r.disconnected?'已离开':r.count+' 滴',a.x+a.w-12,y+rh/2,14,color.muted,600,'right');
      });
      const y=a.y+rows.length*(rh+4)+10;
      const canReplay=s.isHost&&s.players.filter(p=>p.connected!==false&&!p.forfeited).length>=2;
      if(canReplay){
        button(a.x,y,a.w,43,'再来一局',()=>netCall(()=>{if(net.returnToLobby())net.start({seed:Math.floor(Math.random()*1e8)});}),{style:'primary'});
        const w=(a.w-8)/2;
        button(a.x,y+49,w,41,'返回房间',()=>netCall(()=>net.returnToLobby()));
        button(a.x+w+8,y+49,w,41,'离开房间',leaveRoom);
      }else{
        if(s.isHost)button(a.x,y,a.w,43,'返回房间',()=>netCall(()=>net.returnToLobby()),{style:'primary'});
        else txt(g,'等待房主返回房间',a.x+a.w/2,y+18,15,color.muted,550,'center');
        button(a.x,y+48,a.w,42,'离开房间',leaveRoom);
      }
      return;
    }
    if(s.phase==='searching'||s.phase==='joining'||s.phase==='idle'){
      toolbar('搜索房间',leaveRoom);const a=sceneIntro('同网房间','选择房间加入对战','');
      const rooms=s.rooms||[],pageSize=limit(Math.floor((a.h-52)/54),1,5);
      searchPage=Math.max(0,Math.min(searchPage,Math.ceil(rooms.length/pageSize)-1));
      const rh=limit((a.h-51)/pageSize-6,43,68);
      rooms.slice(searchPage*pageSize,searchPage*pageSize+pageSize).forEach((r,i)=>button(a.x,a.y+(rh+6)*i,a.w,rh,r.name||'墨潮房间',()=>netCall(()=>net.join(r.id)),{detail:(r.count||0)+'/4 人  ·  '+(r.phase==='lobby'?'等候中':'对局中')+'  ·  '+String(r.id).slice(-4).toUpperCase(),enabled:s.phase!=='joining'&&r.count<4&&r.phase==='lobby'}));
      if(!rooms.length){
        box(g,a.x,a.y,a.w,86,traditional?2:7,color.card,color.line);
        wrap(g,'暂未发现房间。请让一部手机创建房间，并确认所有设备连接到同一可互访的 Wi-Fi。',a.x+14,a.y+22,a.w-28,14,22);
      }
      const y=a.y+(rooms.length?Math.min(rooms.length,pageSize)*(rh+6):92)+6;
      if(rooms.length>pageSize)button(a.x,y,a.w*.39,43,'下一页',()=>{searchPage=(searchPage+1)%Math.ceil(rooms.length/pageSize);},{style:'quiet'});
      const x=rooms.length>pageSize?a.x+a.w*.42:a.x;
      button(x,y,a.x+a.w-x,43,s.phase==='joining'?'正在加入…':'刷新列表',()=>netCall(()=>net.search()),{enabled:s.phase!=='joining',style:'primary'});return;
    }
    toolbar('房间等候室',backFromRoom);
    const a=sceneIntro('房间 '+String(s.roomId||'').slice(-4).toUpperCase(),'双泵潮湾  /  自由混战  /  2 分钟','');
    const ps=s.players||[],active=ps.filter(p=>p.connected!==false).sort((a,b)=>a.slot-b.slot);
    const rowH=limit((a.h-91)/4-4,31,62);
    for(let i=0;i<4;i++){
      const member=ps.find(p=>p.slot===i),y=a.y+i*(rowH+4);
      const n=member?active.findIndex(p=>p.id===member.id):-1,tint=color.teams[n]||color.muted;
      box(g,a.x,y,a.w,rowH,traditional?2:6,member?color.card:color.paper,color.line);
      if(member){g.fillStyle=tint;g.fillRect(a.x+1,y+5,3,rowH-10);}
      txt(g,serial(i+1),a.x+13,y+rowH/2,14,member?tint:color.muted,650);
      txt(g,member?(member.name||'墨客')+(member.id===s.selfId?'（你）':''):'空席',a.x+49,y+rowH/2,16,member?color.ink:color.muted,610,'left',a.w-151);
      if(member)txt(g,member.connected===false?'离线':(i===0?'房主 · ':'')+(['青潮','朱潮','金潮','紫潮'][n]||''),a.x+a.w-12,y+rowH/2,12,tint,620,'right');
    }
    const count=active.length,loading=s.phase==='loading',y=a.y+4*(rowH+4)+8;
    const clockText=Number.isFinite(s.countdownMs)?'倒数 '+Math.max(1,Math.ceil(s.countdownMs/1000))+' 秒':'正在准备…';
    if(s.isHost)button(a.x,y,a.w,45,loading?clockText:count<2?'至少需要 2 人':'开始对战',()=>netCall(()=>net.start({seed:Math.floor(Math.random()*1e8)})),{style:'primary',enabled:count>=2&&!loading});
    else txt(g,loading?clockText:'等待房主开始',a.x+a.w/2,y+21,17,color.teal,650,'center');
    txt(g,count+'/4 人已加入',a.x+a.w/2,y+62,13,color.muted,550,'center');
  }
  function message(text,name,event,now){
    feedback={text,until:now+1900};cue(name,event);
  }
  function acceptFrame(v,now) {
    const old=latest,seat=v.n.indexOf(roomState?.selfId);latest=v;field?.update(v,now);
    if(!old||v.tick<=old.tick||seat<0)return;
    const team=i=>i===seat?'我方':(['青潮','朱潮','金潮','紫潮'][i]||'对手');
    if(v.g!==old.g)message((v.g?'南':'北')+'闸已打开','gate',{gate:v.g},now);
    for(let i=0;i<v.pumps.length;i++){
      const owner=v.pumps[i][0];
      if(owner>=0&&owner!==old.pumps[i][0])message(team(owner)+'占领'+(v.pumps.length===3?['北','东南','西南'][i]:(i?'东':'西'))+'泵','pump',{seat:owner,pump:i},now);
    }
    if(v.crystal>=0&&v.crystal!==old.crystal)message(team(v.crystal)+'触发凝潮晶','freeze',{seat:v.crystal},now);
    const converted=v.ranks.find(r=>r.seat===seat)?.converted;
    const previous=old.ranks.find(r=>r.seat===seat)?.converted;
    if(Number.isFinite(converted)&&Number.isFinite(previous))captureBase+=Math.max(0,converted-previous);
    if(captureBase>=8&&now-captureAt>1900){cue('convert',{seat,count:captureBase});captureAt=now;captureBase=0;}
    if(old.c[seat]>0&&!v.c[seat])message('我方墨滴耗尽，进入观战','lose',{seat},now);
  }
  function drawFight(s) {
    if(field&&latest){g.save();field.draw(g,lanView,clock);g.restore();}
    else txt(g,'正在同步战场…',viewW/2,viewH/2,17,color.muted,550,'center');
    toolbar('双泵潮湾',backFromRoom,true);
    const cd=Math.ceil(latest?.gateCooldown||0),me=latest?.n?.indexOf(s.selfId);
    const alive=me===undefined||me<0||latest.c[me]>0,w=viewW<400?110:122, x=viewW-w-12,y=viewH-55;
    button(x,y,w,44,cd?'闸门 '+cd+' 秒':'切换闸门',()=>net?.sendInput({gate:true}),{style:'primary',enabled:alive&&!cd,icon:'gate',cueName:null});
    const hint=alive?'单指引流  ·  双指分流':'观战中',hw=alive?146:75;
    box(g,10,viewH-42,hw,28,traditional?2:6,color.overlay,color.line);
    txt(g,hint,10+hw/2,viewH-28,12,color.muted,580,'center');
    if(feedback&&clock<feedback.until){
      const ew=limit(feedback.text.length*14+20,110,236);
      box(g,(viewW-ew)/2,viewH-93,ew,29,traditional?2:7,color.overlay,color.teal);
      txt(g,feedback.text,viewW/2,viewH-78,13,color.teal,650,'center');
    }
  }
  function sendAim(){
    if(!field||!net||roomState?.phase!=='playing')return;
    const packet=field.touch(Array.from(touches.values()),lanView);
    if(packet)net.sendInput(packet);
  }
  function paintSolo(){
    const classic=stage<0,b=battle,ready=soloMode==='ready',ending=soloMode==='end';
    head((classic?'经典':serial(stage+1))+'  '+b.level.name,()=>{if(soloMode==='play'){soloMode='pause';resetTouches();cue('stop');}else go('atlas');});
    txt(g,'青墨 '+b.counts[0],21,76,15,color.teal,680);txt(g,Math.ceil(b.remaining)+' 秒',200,76,16,color.ink,700,'center');txt(g,'橘墨 '+b.counts[1],378,76,15,color.teams[1],680,'right');
    g.save();g.translate(arena.x,arena.y);drawArena(g,b,b.world,ink,b.elapsed,soloMode,aimed,touches.size>0);g.restore();
    if(ready||ending||soloMode==='pause'){
      box(g,28,214,344,248,traditional?3:12,color.card,color.line);
      const title=ready?b.level.name:ending?(b.winner===0?'海域已突破':b.winner===-1?'势均力敌':b.trial?.failureTitle||'挑战结束'):'已暂停';
      txt(g,title,48,254,26,color.teal,750);
      wrap(g,ready?(b.level.brief||'引流夺取潮泵，限时结束时占据更多墨量。'):ending?(classic?'青墨 '+b.counts[0]+'  ·  橘墨 '+b.counts[1]:b.objectiveText):b.level.objective||'双泵回廊',48,300,302,14,23);
      button(45,384,310,53,ready?'开始引流':ending?(b.winner===0&&stage>=0&&stage<19?'下一关':'重新挑战'):'继续对局',()=>{
        if(ready||soloMode==='pause'){soloMode='play';acc=0;cue('start',{resume:!ready});return;}
        beginStage(b.winner===0&&stage>=0&&stage<19?stage+1:stage);},{style:'primary'});
    }
    wrap(g,classic?'占泵增殖，包夹同化敌墨。': b.objectiveText,22,625,355,14,21);
    if(soloMode==='play'){
      button(20,670,105,44,'暂停',()=>{soloMode='pause';resetTouches();cue('stop');},{style:'quiet'});
      if(b.gates.length||b.trial?.action){const cd=Math.ceil(b.gateCooldown);button(176,670,203,44,cd?'闸门 '+cd+' 秒':b.trial?.actionLabel||'切换闸门',()=>b.toggleGate(),{style:'primary',enabled:!cd&&!b.trial?.actionDisabled});}
    }else{button(20,670,145,44,'返回关卡',()=>go('atlas'),{style:'quiet'});if(soloMode==='pause'||ending)button(213,670,166,44,'重新开始',()=>beginStage(stage));}
  }
  function paintAtlas(){
    head('单机航线图',()=>go('home'));
    txt(g,['初识潮汐','战役深水区','机关试炼','潮路终章'][tab],23,88,29,color.ink,730);
    txt(g,'已通关 '+best.filter(Boolean).length+' / '+single.LEVELS.length,25,125,14,color.muted);
    single.LEVELS.slice(tab*5,tab*5+5).forEach((l,i)=>{const idx=tab*5+i;button(21,158+i*81,358,68,serial(idx+1)+'  '+l.name+(best[idx]?'  ✓':''),()=>beginStage(idx),{detail:l.objective});});
    for(let i=0;i<4;i++)button(21+i*91,589,84,42,serial(i*5+1)+'–'+serial(i*5+5),()=>{tab=i;},{style:i===tab?'primary':'quiet'});
    button(23,658,354,43,'经典模式 · 双泵回廊',()=>beginStage(-1),{style:'quiet'});
  }
  function render(){
    dirty=false;buttons=[];transform();
    g.setTransform(dpr,0,0,dpr,0,0);g.fillStyle=color.paper;g.fillRect(0,0,width,height);
    g.translate(ox,oy);g.scale(scale,scale);
    if(screen==='home'||screen==='network')menuPage(screen==='home');
    else if(screen==='atlas')paintAtlas();else if(screen==='solo')paintSolo();else if(screen==='room')roomsPage();
    if(info&&Date.now()<infoUntil){
      const w=Math.min(405,viewW-24),x=(viewW-w)/2,y=viewH-70;
      box(g,x,y,w,58,traditional?3:7,color.overlay,color.gold);
      wrap(g,info,x+12,y+19,w-24,13,19,color.ink);
    }else info='';
    if(controls)controls(buttons.map(b=>({...b,x:ox+b.x*scale,y:oy+b.y*scale,width:b.width*scale,height:b.height*scale})),screen);
  }
  function pointer(type,id,x,y){
    if(!display)return;
    if(dirty)render();
    const p={x:(x-ox)/scale,y:(y-oy)/scale};
    if(type==='down'){
      const b=buttons.findLast?buttons.findLast(v=>inside(p,v)):[...buttons].reverse().find(v=>inside(p,v));
      if(b){presses.set(id,b.enabled?b:null);return;}
      if(screen==='solo'&&soloMode==='play'&&inside(p,arena)||screen==='room'&&roomState?.phase==='playing'&&!confirmLeave&&inside(p,lanView)){
        touches.set(id,p);if(screen==='solo')steerSolo();else sendAim();
        if(touches.size===2||Date.now()-lastTouchCue>180){cue(touches.size>1?'split':'target');lastTouchCue=Date.now();}}
    }else if(type==='move'&&touches.has(id)){touches.set(id,p);if(screen==='solo')steerSolo();else sendAim();}
    else if(type==='up'||type==='cancel'){
      const action=presses.get(id);presses.delete(id);
      if(touches.has(id)){touches.delete(id);if(screen==='solo')steerSolo();else if(touches.size)sendAim();else field?.touch([],lanView);}
      if(type==='up'&&action&&inside(p,action)){
        const current=buttons.find(b=>b.title===action.title&&b.enabled&&inside(p,b));
        if(current){if(current.cueName)cue(current.cueName);current.act();dirty=true;}
      }
    }
  }
  function frame(now=Date.now()){
    if(!display)return;
    clock=now;const dt=prev?Math.max(0,Math.min(.18,(now-prev)/1000)):0;prev=now;
    if(net){net.tick();roomState=net?.getState()||null;if(roomState?.phase==='loading')dirty=true;}
    if(screen==='solo'&&soloMode==='play'){
      acc+=dt;while(acc>=STEP&&battle.winner===null){battle.step(STEP);acc-=STEP;}
      if(battle.winner!==null)soloEnd();dirty=true;
    }
    if(screen==='room'&&roomState?.phase==='playing'){
      if(!confirmLeave&&now-inputAt>=72){sendAim();inputAt=now;}
      if(sim){
        simAcc+=dt;while(simAcc>=STEP&&!sim.finished){sim.step(STEP);simAcc-=STEP;}
        const broadcast=now-sendAt>=66||!latest||sim.finished;
        if(broadcast||now-localAt>=33){
          acceptFrame(sim.snapshot(),now);localAt=now;
          if(broadcast){net.publishFrame(latest);sendAt=now;}
          if(sim.finished){const rows=latest.ranks.map(r=>({...r,name:roomState.players.find(p=>p.id===r.id)?.name}));net.finish({ranks:rows,reason:latest.reason});}
        }
      }
      dirty=true;
    }
    if(info&&now>=infoUntil)dirty=true;
    if(dirty)render();
  }
  function visibility(v){
    display=v;prev=0;resetTouches();
    if(!v){
      hiddenAt=Date.now();cue('stop');
      if(screen==='solo'&&soloMode==='play')soloMode='pause';
    }else if(hiddenAt){
      if(roomState?.isHost&&Date.now()-hiddenAt>=5000){
        dropNet();go('network');notify('房主长时间离开，房间已关闭。可重新建房。');
      }
      if(roomState?.phase==='playing')cue('start',{resume:true});
      hiddenAt=0;
    }
    dirty=true;
  }
  return {frame,resize,pointer,visibility,redraw:()=>{dirty=true;},getScreen:()=>screen,getSkin:()=>skin,setSkin,getSound:()=>sound,setSound};
}
module.exports={createShell};

}};const cache={};function load(name){if(!cache[name]){const m=cache[name]={exports:{}};modules[name](m,m.exports,load);}return cache[name].exports;}window.InkLanModules={shell:load("./shell"),room:load("./lan-room")};})();