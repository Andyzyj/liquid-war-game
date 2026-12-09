'use strict';

const assert = require('node:assert/strict');
const { createBattle, layout, decodePoints } = require('../wechat/lan-battle');
const { createField } = require('../wechat/lan-field');

function validate(snap) {
  const bits = decodePoints(snap.data);
  const counts = snap.c.map(() => 0);
  assert.equal(bits.length * 4, snap.data.length);
  for (const p of bits) if (p) {
    assert(p.x > 0 && p.x < 800 && p.y > 0 && p.y < 800);
    counts[p.team]++;
  }
  assert.deepEqual(counts, snap.c);
  assert(counts.reduce((a, b) => a + b, 0) <= 1200);
  return bits;
}
// Eight-unit navigation cells, eight-way distances, no corner cutting.
// Stop when the route reaches the physical capture ring, not the pump centre.
function shortestPump(map, spawn) {
  const grid = 100, step = 8, walls = map.walls.concat(map.gates[1]);
  const blocked = new Uint8Array(grid * grid);
  for (let i = 0; i < blocked.length; i++) {
    const x = (i % grid) * step + 4, y = Math.floor(i / grid) * step + 4;
    blocked[i] = Number(walls.some(r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h));
  }
  const first = (spawn.x >> 3) + (spawn.y >> 3) * grid;
  const distances = new Float64Array(blocked.length).fill(Infinity); distances[first] = 0;
  const open = [{ at: first, dist: 0 }];
  while (open.length) {
    open.sort((a, b) => b.dist - a.dist);
    const { at, dist } = open.pop();
    if (dist > distances[at]) continue;
    const cx = at % grid, cy = Math.floor(at / grid), x = cx * step + 4, y = cy * step + 4;
    const nearest = Math.min(...map.pumps.map(p => Math.hypot(x - p.x, y - p.y)));
    if (nearest <= 28) return dist;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (!(dx || dy) || cx + dx < 0 || cy + dy < 0 || cx + dx >= grid || cy + dy >= grid) continue;
      const next = at + dx + dy * grid;
      if (blocked[next] || (dx && dy && (blocked[at + dx] || blocked[at + dy * grid]))) continue;
      const cost = dist + Math.hypot(dx, dy) * step;
      if (cost >= distances[next]) continue;
      distances[next] = cost; open.push({ at: next, dist: cost });
    }
  }
  return Infinity;
}
assert.throws(() => createBattle(['a']));
assert.throws(() => createBattle(['a', 'a']));
for (const n of [2, 3, 4]) {
  const ids = Array.from({ length: n }, (_, i) => 'player-' + i);
  const m = layout(n), b = createBattle(ids, 71);
  const minimumPaths = m.spawns.map(spawn => shortestPump(m, spawn));
  assert(minimumPaths.every(Number.isFinite));
  assert(Math.max(...minimumPaths) / Math.min(...minimumPaths) <= 1.10, String(minimumPaths));
  console.log(n + '席最近泵圈最短可行路径（世界单位）', minimumPaths.map(d => d.toFixed(1)).join('/'));
  const initial = b.snapshot();
  assert.deepEqual(initial.c, ids.map(() => 200));
  assert.equal(m.width, 800); assert.equal(m.height, 800);
  assert.equal(m.pumps.length, n === 3 ? 3 : 2);
  const field = createField(ids[0]), view = { x: 12, y: 24, width: 360, height: 570 };
  field.update(initial, 10);
  const first = field.touch([{ x: 120, y: 180 }, { x: 240, y: 300 }], view);
  assert.equal(first.targets.length, 2);
  assert(b.input(ids[0], first));
  const split = validate(b.snapshot()).filter(p => p.team === 0 && p.branch === 1);
  assert.equal(split.length, 100);
  assert.equal(field.touch([], view), null);
  b.input(ids[0], field.touch([{ x: 120, y: 180 }], view));
  assert.equal(validate(b.snapshot()).filter(p => p.team === 0 && p.branch === 1).length, 0);
  const spectator = createField('visitor'); spectator.update(initial);
  assert.equal(spectator.touch([{ x: 12, y: 34 }], view), null);
  assert(b.input(ids[0], { gate: true }));
  assert(!b.input(ids[1], { gate: true }));
  assert.equal(b.snapshot().gateCooldown, 3.2);
  b.step(3.2); assert(b.input(ids[1], { gate: true }));
  assert.equal(b.snapshot().g, initial.g);
  // Walk to the nearest marker exactly as a user would from each starting cove.
  const fair = createBattle(ids, 17), arrivals = ids.map(() => null);
  ids.forEach((id, i) => {
    const s = m.spawns[i], p = m.pumps.reduce((a, b) => Math.hypot(a.x - s.x, a.y - s.y) < Math.hypot(b.x - s.x, b.y - s.y) ? a : b);
    fair.input(id, { targets: [p] });
  });
  for (let i = 0; i < 240 && arrivals.some(v => v === null); i++) {
    fair.step(1 / 30);
    const bits = decodePoints(fair.snapshot().data);
    for (let team = 0; team < n; team++) if (arrivals[team] === null) {
      const entered = bits.filter(p => p.team === team && m.pumps.some(f => (p.x - f.x) ** 2 + (p.y - f.y) ** 2 <= 28 ** 2));
      if (entered.length >= 10) arrivals[team] = i + 1;
    }
  }
  assert(arrivals.every(Number.isFinite));
  assert(Math.max(...arrivals) / Math.min(...arrivals) <= 1.10, String(arrivals));
  console.log(n + '席初始公平走时（10滴入圈，模拟帧）', arrivals.join('/'));
  const crystal = createBattle(ids, 71);
  ids.forEach(id => crystal.input(id, { targets: [m.crystal] }));
  let frozen = false;
  for (let i = 0; i < 300 && !frozen; i++) {
    crystal.step(1 / 30);
    const s = crystal.snapshot();
    if (s.ice > 0) {
      const ice = validate(s).filter(p => p && p.frozen);
      assert(ice.every(p => p.team !== s.crystal));
      frozen = ice.length > 0;
      if (frozen) { crystal.step(3); assert.equal(crystal.snapshot().ice, 0); }
    }
  }
  assert(frozen);
  const abandon = createBattle(ids);
  ids.slice(1).forEach(id => abandon.disconnect(id));
  const end = abandon.snapshot();
  validate(end); assert.equal(end.done, true); assert.equal(end.reason, 'left');
  assert(!abandon.input(ids[0], { gate: true }));
}
const duel = createBattle(['host', 'guest'], 21);
const map = layout(2);
duel.input('host', { targets: [map.pumps[0]] }); duel.input('guest', { targets: [map.pumps[1]] });
duel.step(15);
assert.deepEqual(duel.snapshot().pumps.map(p => p[0]), [0, 1]);
duel.step(105);
const end = duel.snapshot(); validate(end);
assert.equal(end.t, 120); assert.equal(end.reason, 'time'); assert.deepEqual(end.c, [600, 600]);
assert.deepEqual(end.ranks.map(x => x.rank), [1, 1]);
console.log('分流、合流、观战、切闸、冻结、占泵、断线、满时并列与墨量封顶通过。');
