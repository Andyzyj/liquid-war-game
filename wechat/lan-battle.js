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
