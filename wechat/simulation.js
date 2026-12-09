'use strict';

const WORLD = Object.freeze({ width: 360, height: 484, duration: 75 });
const CELL = 8;
const PARTICLE_LIMIT = 1060;
const GATE_COOLDOWN = 3.2;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const point = (x, y) => ({ x, y });
const pump = (x, y, r = 28) => ({ x, y, r });
const wall = (x, y, w, h) => ({ x, y, w, h });
const gate = (x, y, w, h, open) => ({ x, y, w, h, gate: true, open });

// Coordinates are shared by the simulation, the playable stage and its miniature map.
const LEVELS = [
  {
    name: '初汐', english: 'First Tide', kind: 'relay', duration: 54, chargeRate: 0.28,
    objective: '依次点亮两座潮泵', brief: '按住战场，把青潮引向下方亮圈，再去上方。松手后青潮仍会前进。',
    walls: [wall(0, 240, 80, 16), wall(136, 240, 88, 16), wall(280, 240, 80, 16)],
    pumps: [pump(89, 319), pump(245, 142)], gates: [], spawns: [point(102, 417), point(290, 62)],
    forces: [310, 165], wake: 9, patrol: [point(302, 107), point(255, 75)]
  },
  {
    name: '合流', english: 'Confluence', kind: 'convert', duration: 63, quota: 65,
    objective: '同化 65 滴敌墨', brief: '两指按在岛的左右两侧分流，再拖到敌群两翼。两面包夹能加快同化。',
    walls: [wall(146, 200, 68, 80), wall(56, 132, 44, 16), wall(260, 336, 48, 16)],
    pumps: [], gates: [], spawns: [point(169, 409), point(194, 86)],
    forces: [325, 218], wake: 2, hunt: true
  },
  {
    name: '月牙湾', english: 'Crescent Bay', kind: 'hold', duration: 67, hold: 7,
    objective: '占住潮泵 7 秒', brief: '绕到半月湾内，在标记圈内留下墨滴。占住潮泵可增殖，受到争夺时要回防。',
    walls: [wall(96, 184, 144, 16), wall(224, 200, 16, 88), wall(136, 272, 88, 16), wall(40, 354, 70, 16)],
    pumps: [pump(177, 235)], gates: [], spawns: [point(64, 423), point(276, 88)],
    forces: [320, 245], wake: 5, patrol: [point(87, 201), point(177, 235), point(170, 130)]
  },
  {
    name: '双扉', english: 'Twin Gates', kind: 'relay', duration: 70,
    objective: '顺次启动两座潮泵', brief: '先占左侧潮泵，再切闸穿过右侧近路。每次切换都会同时开一扇门、关另一扇。',
    walls: [wall(0, 234, 64, 20), wall(128, 234, 104, 20), wall(296, 234, 64, 20), wall(186, 128, 18, 64), wall(160, 300, 16, 62)],
    gates: [gate(64, 234, 64, 20, true), gate(232, 234, 64, 20, false)],
    pumps: [pump(91, 295), pump(269, 182)], spawns: [point(91, 412), point(273, 66)],
    forces: [320, 255], wake: 3.5, patrol: [point(83, 177), point(267, 179)]
  },
  {
    name: '赤礁', english: 'Red Reef', kind: 'convert', duration: 68, quota: 125, crystal: point(283, 246),
    objective: '同化 125 滴敌墨', brief: '先夺左泵，再从两翼夹击。右路凝潮晶能定住敌潮 3 秒。',
    walls: [wall(116, 128, 48, 48), wall(220, 176, 40, 40), wall(90, 228, 40, 40), wall(164, 296, 40, 48)],
    pumps: [pump(63, 309)], gates: [], spawns: [point(227, 413), point(218, 81)],
    forces: [306, 288], wake: 3, patrol: [point(245, 112), point(142, 121), point(166, 233)]
  },
  {
    name: '折潮', english: 'Switchback', kind: 'relay', duration: 74,
    objective: '串联三座潮泵', brief: '沿 S 形水道点亮三座潮泵。抢到一站即可离开，灯环会保留。',
    walls: [wall(0, 319, 225, 18), wall(132, 193, 228, 18), wall(46, 101, 64, 16)],
    pumps: [pump(257, 367), pump(81, 253), pump(266, 136)], gates: [], spawns: [point(103, 420), point(258, 63)],
    forces: [325, 281], wake: 2, patrol: [point(241, 130), point(91, 246), point(278, 353)]
  },
  {
    name: '潮眼', english: 'Tide Eyes', kind: 'hold', duration: 78, hold: 10,
    objective: '让双泵同时运转 10 秒', brief: '用两指分守两座泵，或单指逐座夺取。两泵同时归我方时开始计时。',
    walls: [wall(104, 161, 24, 120), wall(232, 203, 24, 120), wall(146, 227, 68, 26)],
    pumps: [pump(62, 209), pump(302, 269)], gates: [], spawns: [point(176, 418), point(177, 70)],
    forces: [346, 196], wake: 5.5, patrol: [point(177, 146), point(63, 210), point(178, 339), point(301, 270)], patrolTime: 4.5
  },
  {
    name: '逆闸', english: 'Counterflow', kind: 'convert', duration: 84, quota: 75, requirePump: true, crystal: point(282, 310),
    reserve: { x: 309, y: 357, count: 195, rate: 7, pack: 58, quota: 114 },
    objective: '夺泵，迎击两波敌潮', brief: '切闸夺取左泵，再合围敌潮。右下侧路有凝潮晶，触晶可定住援军 3 秒。',
    walls: [wall(0, 224, 48, 22), wall(112, 224, 120, 22), wall(296, 224, 64, 22), wall(113, 91, 20, 85), wall(224, 298, 20, 79), wall(0, 323, 56, 20)],
    gates: [gate(48, 224, 64, 22, false), gate(232, 224, 64, 22, true)],
    pumps: [pump(78, 174)], spawns: [point(83, 412), point(255, 87)],
    forces: [310, 205], wake: 8, hunt: true
  },
  {
    name: '三叉汊', english: 'Trident', kind: 'relay', duration: 82, chargeRate: 0.31, fortified: 1,
    objective: '依次接通三座潮泵', brief: '从左岸出发，右岸的泵已被敌方占领。切闸夺回右泵，再折回上游。',
    walls: [wall(108, 74, 18, 136), wall(108, 278, 18, 121), wall(232, 74, 18, 136), wall(232, 278, 18, 121), wall(151, 334, 56, 17)],
    gates: [gate(108, 210, 18, 68, true), gate(232, 210, 18, 68, false)],
    pumps: [pump(64, 228), pump(294, 229), pump(181, 104)], spawns: [point(69, 415), point(293, 72)],
    forces: [320, 300], wake: 2, patrol: [point(291, 227), point(175, 108), point(67, 215)], patrolTime: 4.5
  },
  {
    name: '归海', english: 'Open Sea', kind: 'relay', duration: 90, finishHold: 12, chargeRate: 0.31, crystal: point(91, 156),
    reserve: { x: 71, y: 115, count: 236, rate: 16, pack: 94 },
    objective: '点亮三泵，再守主泵 12 秒', brief: '点亮主泵后，援军将从西北回攻。左侧凝潮晶可定住敌潮 3 秒，争取驻守时间。',
    walls: [wall(86, 302, 65, 20), wall(209, 302, 65, 20), wall(0, 203, 48, 20), wall(112, 203, 136, 20), wall(312, 203, 48, 20), wall(156, 109, 48, 19)],
    gates: [gate(48, 203, 64, 20, false), gate(248, 203, 64, 20, true)],
    pumps: [pump(69, 355), pump(289, 267), pump(181, 166)], spawns: [point(182, 421), point(182, 63)],
    forces: [345, 301], wake: 2, patrol: [point(279, 272), point(178, 158), point(77, 350)], patrolTime: 5
  }
];

const classic = {
  ...LEVELS[3], name: '双泵回廊', kind: 'classic', duration: 75, forces: [520, 520],
  spawns: [point(147, 404), point(213, 80)], pumps: [pump(86, 177, 26), pump(274, 307, 26)],
  walls: [wall(132, 120, 72, 20), wall(257, 146, 43, 28), wall(0, 232, 72, 20), wall(128, 232, 104, 20), wall(288, 232, 72, 20), wall(60, 310, 43, 28), wall(156, 344, 72, 20)],
  gates: [gate(72, 232, 56, 20, true), gate(232, 232, 56, 20, false)], hunt: true
};


const trialFactories = new Map();

function registerTrial(level, factory) {
  trialFactories.set(level, factory);
  LEVELS.push(level);
}

function verticalProjection(height, geometry) {
  const safeInset = n => Number.isFinite(n) ? clamp(n, 0, height * 0.23) : 0;
  const top = safeInset(geometry.insetTop);
  const span = height - top - safeInset(geometry.insetBottom);
  return y => Math.round(top + y * span / WORLD.height);
}

function fitLevel(source, yAt) {
  const move = p => ({ ...p, y: yAt(p.y) });
  // Map both ends to the same integer coordinate system so adjacent wall/gate
  // edges still meet exactly after a resize. Radii and movement stay isotropic.
  const fitRect = r => ({ ...r, y: yAt(r.y), h: Math.max(1, yAt(r.y + r.h) - yAt(r.y)) });
  return {
    ...source, walls: source.walls.map(fitRect), gates: source.gates.map(fitRect),
    pumps: source.pumps.map(move), spawns: source.spawns.map(move),
    patrol: source.patrol?.map(move), crystal: source.crystal && move(source.crystal),
    reserve: source.reserve && move(source.reserve)
  };
}

function createBattle(seed = 68111, levelIndex, geometry) {
  const source = levelIndex === undefined ? classic : LEVELS[clamp(Math.floor(levelIndex) || 0, 0, LEVELS.length - 1)];
  const height = Number.isFinite(geometry?.height) ? clamp(Math.round(geometry.height), 360, 1600) : WORLD.height;
  const world = { width: WORLD.width, height, duration: source.duration };
  const yAt = geometry ? verticalProjection(height, geometry) : y => y;
  const level = geometry ? fitLevel(source, yAt) : source;
  let trial = null;
  const trialVelocity = { x: 0, y: 0 };
  const COLS = Math.ceil(world.width / CELL);
  const ROWS = Math.ceil(world.height / CELL);
  const CELL_COUNT = COLS * ROWS;
  const indexAt = (x, y) => Math.floor(y / CELL) * COLS + Math.floor(x / CELL);
  let randomState = (seed >>> 0) || 1;
  function random() {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 4294967296;
  }


  const particles = [];
  const counts = level.forces.slice();
  const centers = level.spawns.map(p => ({ ...p }));
  const target = { ...centers[0] };
  const targets = [target];
  const cpuTarget = { ...centers[1] };
  const pumps = level.pumps.map((p, i) => ({
    ...p, owner: i === level.fortified ? 1 : -1, capture: i === level.fortified ? -1 : 0, supply: 0, done: false,
    active: !!level.requirePump || level.kind === 'hold' || (level.kind === 'relay' && i === 0)
  }));
  const gates = level.gates.map(g => ({ ...g }));
  const obstacles = level.walls.slice();
  const solid = new Uint8Array(world.width * world.height);
  // Boundary neighbours point back to the same cell, preserving edge pressure.
  // The movement and pathfinding passes both use this map for the whole battle.
  const neighbors = new Uint16Array(CELL_COUNT * 4);
  for (let cell = 0; cell < CELL_COUNT; cell++) {
    const column = cell % COLS;
    const offset = cell * 4;
    neighbors[offset] = column ? cell - 1 : cell;
    neighbors[offset + 1] = column < COLS - 1 ? cell + 1 : cell;
    neighbors[offset + 2] = cell >= COLS ? cell - COLS : cell;
    neighbors[offset + 3] = cell + COLS < CELL_COUNT ? cell + COLS : cell;
  }
  const unvisited = -1, wallCell = -2;
  const initialCost = new Int16Array(CELL_COUNT);
  const escape = new Int16Array(CELL_COUNT);
  const densities = [new Uint16Array(CELL_COUNT), new Uint16Array(CELL_COUNT)];
  const pumpPresence = pumps.map(() => new Uint16Array(2));
  // Stations do not move. Only test the exact circle for stations whose coarse
  // bounds touch this particle's cell, including overlapping station bounds.
  const nearbyPumps = new Array(CELL_COUNT).fill(null);
  pumps.forEach((pump, i) => {
    const xMin = Math.max(0, Math.floor((pump.x - pump.r) / CELL));
    const yMin = Math.max(0, Math.floor((pump.y - pump.r) / CELL));
    const xMax = Math.min(COLS - 1, Math.floor((pump.x + pump.r) / CELL));
    const yMax = Math.min(ROWS - 1, Math.floor((pump.y + pump.r) / CELL));
    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const cell = y * COLS + x;
        if (!nearbyPumps[cell]) nearbyPumps[cell] = [];
        nearbyPumps[cell].push(i);
      }
    }
  });
  const queue = new Int16Array(CELL_COUNT);
  // Slot 0 is the original player attraction field, slot 1 the enemy field.
  const flows = Array.from({ length: 6 }, () => ({
    goal: -1, x: 0, y: 0,
    cost: new Int16Array(CELL_COUNT),
    horizontal: new Int8Array(CELL_COUNT),
    vertical: new Int8Array(CELL_COUNT)
  }));
  let remaining = level.duration;
  let elapsed = 0;
  let winner = null;
  let gateCooldown = 0;
  let cpuThink = 0;
  let captured = 0;
  let held = 0;
  let converted = 0;
  let freezeRemaining = 0;
  const crystal = level.crystal ? { ...level.crystal, r: 16, taken: false } : null;
  let reservesConverted = 0;
  let pumpTaken = false;
  let reserveCredit = 0;
  const reinforcement = level.reserve ? {
    ...level.reserve, active: false, started: false, emitted: 0
  } : null;

  function pointIsBlocked(x, y) {
    return solid[(y | 0) * world.width + (x | 0)] !== 0;
  }

  function updateObstacles() {
    obstacles.length = level.walls.length;
    obstacles.push(...gates.filter(g => !g.open));
    solid.fill(0);
    for (const rect of obstacles) {
      const x2 = Math.min(world.width, Math.ceil(rect.x + rect.w));
      const y2 = Math.min(world.height, Math.ceil(rect.y + rect.h));
      for (let y = rect.y; y < y2; y++) {
        solid.fill(1, y * world.width + rect.x, y * world.width + x2);
      }
    }
    for (let index = 0; index < CELL_COUNT; index++) {
      const x = index % COLS * CELL + CELL / 2;
      const y = Math.min(world.height - 1, Math.floor(index / COLS) * CELL + CELL / 2);
      initialCost[index] = pointIsBlocked(x, y) ? wallCell : unvisited;
    }
    escape.fill(-1);
    for (const flow of flows) flow.goal = -1;
  }

  function createParticle(team, x, y) {
    if (pointIsBlocked(x, y)) {
      const index = nearestOpen(x, y);
      x = index % COLS * CELL + CELL / 2;
      y = Math.min(world.height - 1, Math.floor(index / COLS) * CELL + CELL / 2);
    }
    const phase = random() * Math.PI * 2;
    particles.push({
      x, y, prevX: x, prevY: y, team, vx: 0, vy: 0, slot: 0, credited: team === 0,
      integrity: 0.78 + random() * 0.55,
      speed: 0.8 + random() * 0.4,
      wobbleX: Math.cos(phase) * 12, wobbleY: Math.sin(phase) * 12,
      cell: indexAt(x, y)
    });
  }

  updateObstacles();
  for (let team = 0; team < counts.length; team++) {
    const center = centers[team];
    const phase = team * 1.21 + (levelIndex || 0) * 0.23;
    for (let index = 0; index < counts[team]; index++) {
      const angle = index * 2.39996;
      const contour = 1 + 0.11 * Math.sin(2 * angle + phase) + 0.08 * Math.cos(3 * angle - phase)
        + 0.04 * Math.sin(5 * angle + 0.7);
      const radius = Math.sqrt(index / counts[team]) * 33 * contour;
      createParticle(team, center.x + Math.cos(angle) * radius + (random() - 0.5) * 3,
        center.y + Math.sin(angle) * radius + (random() - 0.5) * 3);
    }
  }

  function nearestOpen(x, y) {
    const initial = indexAt(x, y);
    if (initialCost[initial] !== wallCell) return initial;
    if (escape[initial] >= 0) return escape[initial];
    const column = initial % COLS;
    const row = Math.floor(initial / COLS);
    let bestIndex = initial;
    // A finger can brush across many wall cells during one drag. Most have
    // open water within a tile or two. Stop once all unseen tiles are farther.
    for (let radius = 1; ; radius *= 2) {
      let bestDistance = Infinity;
      const xMax = Math.min(COLS - 1, column + radius);
      const yMax = Math.min(ROWS - 1, row + radius);
      const xMin = Math.max(0, column - radius), yMin = Math.max(0, row - radius);
      for (let r = yMin; r <= yMax; r++) {
        const dy = r - row;
        for (let c = xMin; c <= xMax; c++) {
          const index = r * COLS + c;
          if (initialCost[index] === wallCell) continue;
          const dx = c - column;
          const distance = dx * dx + dy * dy;
          if (distance < bestDistance) { bestDistance = distance; bestIndex = index; }
        }
      }
      if (bestDistance < (radius + 1) ** 2 || radius >= Math.max(COLS, ROWS)) break;
    }
    escape[initial] = bestIndex;
    return bestIndex;
  }

  function steerTo(flow, targetPoint) {
    const goal = nearestOpen(targetPoint.x, targetPoint.y);
    if (pointIsBlocked(targetPoint.x, targetPoint.y)) {
      flow.x = goal % COLS * CELL + CELL / 2;
      flow.y = Math.min(world.height - 1, Math.floor(goal / COLS) * CELL + CELL / 2);
    } else {
      flow.x = targetPoint.x;
      flow.y = targetPoint.y;
    }
    updateFlow(flow, goal);
  }

  function updateFlow(flow, goal) {
    if (flow.goal === goal) return;
    flow.goal = goal;
    const { cost, horizontal } = flow;
    cost.set(initialCost);
    // The overwhelming majority of tiles contain no particles. Solve their
    // distances here, but derive a steering direction only when a drop visits.
    horizontal.fill(2);
    cost[goal] = 0;
    queue[0] = goal;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const cell = queue[head];
      const distance = cost[cell] + 1;
      const end = cell * 4 + 4;
      for (let edge = end - 4; edge < end; edge++) {
        const neighbor = neighbors[edge];
        if (cost[neighbor] !== unvisited) continue;
        cost[neighbor] = distance;
        queue[tail++] = neighbor;
      }
    }
  }


  // Reuse group ordering and score buffers when fingers join or leave; a drag
  // with the same finger count keeps every particle in its existing group.
  const groupOrder = [], confidence = [];
  const groupDistances = Array.from({ length: 5 }, () => []);
  function assignGroups() {
    if (targets.length === 1) {
      for (const p of particles) p.slot = 0;
      return;
    }
    groupOrder.length = 0;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.team !== 0) continue;
      let first = Infinity, second = Infinity;
      for (let j = 0; j < targets.length; j++) {
        const dx = targets[j].x - p.x, dy = targets[j].y - p.y;
        const distance = dx * dx + dy * dy;
        groupDistances[j][i] = distance;
        if (distance < first) { second = first; first = distance; }
        else if (distance < second) second = distance;
      }
      confidence[i] = second - first;
      groupOrder.push(i);
    }
    groupOrder.sort((a, b) => confidence[b] - confidence[a]);
    const capacity = targets.map((_, i) => Math.floor((groupOrder.length + targets.length - 1 - i) / targets.length));
    for (const i of groupOrder) {
      let best = 0, distance = Infinity;
      for (let j = 0; j < targets.length; j++) {
        const d = groupDistances[j][i];
        if (capacity[j] && d < distance) { distance = d; best = j; }
      }
      particles[i].slot = best;
      capacity[best]--;
    }
  }

  function placeTarget(t, x, y) {
    t.x = clamp(x, 1, world.width - 1);
    t.y = clamp(y, 1, world.height - 1);
    if (pointIsBlocked(t.x, t.y)) {
      const cell = nearestOpen(t.x, t.y);
      t.x = cell % COLS * CELL + CELL / 2;
      t.y = Math.min(world.height - 1, Math.floor(cell / COLS) * CELL + CELL / 2);
    }
  }

  function setTargets(points) {
    if (winner !== null || !Array.isArray(points)) return;
    const lastCount = targets.length;
    let count = 0;
    for (const p of points) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const t = targets[count] || (targets[count] = {});
      placeTarget(t, p.x, p.y);
      if (++count === 5) break;
    }
    targets.length = Math.max(1, count);
    if (lastCount !== targets.length) assignGroups();
  }

  function setTarget(x, y) {
    if (winner !== null || !Number.isFinite(x) || !Number.isFinite(y)) return;
    placeTarget(target, x, y);
    if (targets.length > 1) {
      targets.length = 1;
      assignGroups();
    }
  }

  function toggleGate() {
    if (winner !== null || gateCooldown > 0 || !gates.length) return false;
    for (const g of gates) g.open = !g.open;
    updateObstacles();
    for (const p of particles) {
      if (pointIsBlocked(p.x, p.y)) {
        const cell = nearestOpen(p.x, p.y);
        p.x = cell % COLS * CELL + CELL / 2;
        p.y = Math.min(world.height - 1, Math.floor(cell / COLS) * CELL + CELL / 2);
        p.vx *= 0.3;
        p.vy *= 0.3;
      } else if (!pointIsBlocked(p.prevX, p.prevY)) {
        continue;
      }
      // A gate closure can invalidate either end of the interpolated segment.
      p.prevX = p.x;
      p.prevY = p.y;
    }
    setTargets(targets);
    gateCooldown = GATE_COOLDOWN;
    cpuThink = 0;
    return true;
  }

  function updateCpu() {
    const [player, cpu] = centers;
    let destination = level.spawns[1];
    if (elapsed >= level.wake) {
      if (level.patrol) {
        const index = Math.floor((elapsed - level.wake) / (level.patrolTime || 6)) % level.patrol.length;
        destination = level.patrol[index];
      }
      const close = Math.hypot(cpu.x - player.x, cpu.y - player.y) < (level.hunt ? 168 : 70);
      if (level.finishHold && captured === pumps.length) destination = pumps[pumps.length - 1];
      else if (level.kind === 'classic' || (close && level.kind !== 'relay')) destination = player;
      else if (level.hunt && pumps.length) destination = pumps[0];
    }
    destination = trial?.cpuTarget?.() || destination;
    cpuTarget.x = destination.x;
    cpuTarget.y = destination.y;
    cpuThink = 0.46;
  }

  function moveParticle(particle, dt, spinX, spinY) {
    const { x, y, team, cell } = particle;
    particle.prevX = x;
    particle.prevY = y;
    const offset = cell * 4;
    const left = neighbors[offset], right = neighbors[offset + 1];
    const up = neighbors[offset + 2], down = neighbors[offset + 3];
    const own = densities[team];
    const other = densities[1 - team];
    if (team === 1 && freezeRemaining > 0) {
      particle.vx = 0;
      particle.vy = 0;
    } else {
      const flow = flows[team === 1 ? 1 : (particle.slot === 0 ? 0 : particle.slot + 1)];
      const cost = flow.cost[cell];
      let dx = flow.x - x;
      let dy = flow.y - y;
      if (cost < 0) {
        const routeCell = nearestOpen(x, y);
        dx = routeCell % COLS * CELL + CELL / 2 - x;
        dy = Math.floor(routeCell / COLS) * CELL + CELL / 2 - y;
      } else if (cost > 0) {
        if (flow.horizontal[cell] === 2) {
          const next = cost - 1, costs = flow.cost;
          flow.horizontal[cell] = Number(costs[right] === next) - Number(costs[left] === next);
          flow.vertical[cell] = Number(costs[down] === next) - Number(costs[up] === next);
        }
        const routeX = flow.horizontal[cell];
        const routeY = flow.vertical[cell];
        dx = routeX ? routeX * (routeX * dx > 0 ? Math.max(5, Math.abs(dx)) : 14) : 0;
        dy = routeY ? routeY * (routeY * dy > 0 ? Math.max(5, Math.abs(dy)) : 14) : 0;
      }
      const distance = Math.sqrt(dx * dx + dy * dy);
      const steering = Math.min(team === 0 ? 78 : 65, distance * 3.5) * particle.speed / Math.max(1, distance);
      const crowd = Math.max(0, own[cell] - 4);
      const spreadX = (own[left] - own[right]) * 4
        + ((x - Math.floor(x / CELL) * CELL) / CELL - 0.5) * crowd * 4;
      const spreadY = (own[up] - own[down]) * 4
        + ((y - Math.floor(y / CELL) * CELL) / CELL - 0.5) * crowd * 4;
      const wobbleX = particle.wobbleX * spinX - particle.wobbleY * spinY;
      const wobbleY = particle.wobbleX * spinY + particle.wobbleY * spinX;
      const desiredX = dx * steering + clamp(spreadX, -62, 62) + wobbleX;
      const desiredY = dy * steering + clamp(spreadY, -62, 62) + wobbleY;
      const response = Math.min(1, dt * 15);
      particle.vx += (desiredX - particle.vx) * response;
      particle.vy += (desiredY - particle.vy) * response;
      if (trial?.motion) {
        trialVelocity.x = particle.vx;
        trialVelocity.y = particle.vy;
        trial.motion(particle, trialVelocity, dt);
        particle.vx = trialVelocity.x;
        particle.vy = trialVelocity.y;
      }
      const nextX = clamp(x + particle.vx * dt, 1, world.width - 1);
      const nextY = clamp(y + particle.vy * dt, 1, world.height - 1);
      if (!pointIsBlocked(nextX, y)) particle.x = nextX;
      else particle.vx = 0;
      if (!pointIsBlocked(particle.x, nextY)) particle.y = nextY;
      else particle.vy = 0;
    }

    const opponent = other[cell] * 1.5 + other[left] + other[right] + other[up] + other[down];
    if (opponent === 0) {
      particle.integrity = Math.min(1.1, particle.integrity + dt * 0.21);
      return;
    }
    const support = own[cell] * 1.5 + own[left] + own[right] + own[up] + own[down];
    const flank = Number(other[left] > 1 && other[right] > 1)
      + Number(other[up] > 1 && other[down] > 1);
    const pressure = (opponent - support) / (opponent + support + 5);
    const damage = (0.12 + Math.max(0, pressure) * 1.6 + flank * 0.26) * Math.min(1, opponent / 7);
    if (pressure < -0.2 && flank === 0) {
      particle.integrity = Math.min(1.1, particle.integrity + dt * 0.12);
    } else {
      particle.integrity -= damage * dt;
    }
    if (particle.integrity <= 0) {
      particle.team = 1 - team;
      particle.integrity = 0.76 + random() * 0.38;
      if (team === 1) {
        if (!particle.credited) {
          converted++;
          if (particle.reserve) reservesConverted++;
        }
        particle.credited = true;
        particle.slot = nearestTarget(particle.x, particle.y);
      }
      counts[team]--;
      counts[1 - team]++;
    }
  }

  function nearestTarget(x, y) {
    let best = 0, distance = Infinity;
    for (let i = 0; i < targets.length; i++) {
      const d = (targets[i].x - x) ** 2 + (targets[i].y - y) ** 2;
      if (d < distance) { best = i; distance = d; }
    }
    return best;
  }

  function updatePumps(dt) {
    for (let i = 0; i < pumps.length; i++) {
      const p = pumps[i];
      const [player, enemy] = pumpPresence[i];
      const ordered = level.kind === 'relay';
      // Cold relay stations only become capturable once the upstream station is lit.
      if (ordered && !p.active && !p.done) continue;
      if (!p.done || (i === pumps.length - 1 && level.finishHold)) {
        const rate = ordered ? (level.chargeRate || 0.39) : 0.66;
        p.capture = clamp(p.capture + clamp((player - enemy) / 50, -1, 1) * dt * rate, -1, 1);
        if (p.capture >= 1) p.owner = 0;
        else if (p.capture <= -1) p.owner = 1;
        else if ((p.owner === 0 && p.capture < 0) || (p.owner === 1 && p.capture > 0)) p.owner = -1;
        if (level.requirePump && p.owner === 0) {
          pumpTaken = true;
          p.active = false;
        }
        if (ordered && p.active && !p.done && p.owner === 0) {
          p.done = true;
          p.active = false;
          captured++;
          if (i + 1 < pumps.length) pumps[i + 1].active = true;
          else if (level.finishHold) p.active = true;
        }
      }
      if (p.owner < 0 || particles.length >= (level.kind === 'classic' ? 1600 : PARTICLE_LIMIT)) continue;
      p.supply += dt;
      if (p.supply >= 0.19) {
        p.supply -= 0.19;
        createParticle(p.owner, p.x + (random() - 0.5) * 23, p.y + (random() - 0.5) * 23);
        particles[particles.length - 1].slot = nearestTarget(p.x, p.y);
        counts[p.owner]++;
      }
    }
  }

  function updateReinforcements(dt) {
    if (!reinforcement) return;
    const r = reinforcement;
    const triggered = level.finishHold ? captured === pumps.length : pumpTaken && converted >= level.quota;
    if (!r.started && triggered) {
      r.started = true;
      r.active = true;
      reserveCredit = r.pack;
    }
    if (!r.active) return;
    reserveCredit += dt * r.rate;
    const pack = Math.min(r.pack, r.count - r.emitted);
    if (reserveCredit < pack) return;
    reserveCredit -= pack;
    for (let i = 0; i < pack; i++) {
      createParticle(1, r.x + (random() - 0.5) * 29, r.y + (random() - 0.5) * 29);
      particles[particles.length - 1].reserve = true;
      counts[1]++;
      r.emitted++;
    }
    r.active = r.emitted < r.count;
  }

  function advanceObjective(dt) {
    if (level.kind === 'hold') {
      if (pumps.every(p => p.owner === 0)) held += dt;
      else held = Math.max(0, held - dt * 0.5);
      return held + 0.00001 >= level.hold;
    }
    if (level.kind === 'relay') {
      if (captured < pumps.length) return false;
      if (!level.finishHold) return true;
      const i = pumps.length - 1;
      if (pumps[i].owner === 0 && pumpPresence[i][0] >= Math.max(12, pumpPresence[i][1] * 0.65)) held += dt;
      else held = Math.max(0, held - dt * 0.5);
      return held + 0.00001 >= level.finishHold;
    }
    if (level.requirePump) return pumpTaken && reservesConverted >= level.reserve.quota;
    return level.kind === 'convert' && converted >= level.quota;
  }

  function objectiveProgress() {
    if (trial) return clamp(trial.progress, 0, 1);
    if (level.requirePump) {
      return (pumpTaken ? 0.12 : 0) + Math.min(1, converted / level.quota) * 0.38
        + Math.min(1, reservesConverted / level.reserve.quota) * 0.5;
    }
    if (level.kind === 'convert') return clamp(converted / level.quota, 0, 1);
    if (level.kind === 'hold') return clamp(held / level.hold, 0, 1);
    if (level.kind === 'relay') {
      const charge = captured < pumps.length ? Math.max(0, pumps[captured].capture) : 0;
      const finish = level.finishHold ? Math.min(1, held / level.finishHold) : 0;
      return (captured + charge + finish) / (pumps.length + (level.finishHold ? 1 : 0));
    }
    return counts[0] / Math.max(1, counts[0] + counts[1]);
  }

  function objectiveText() {
    if (trial) return trial.text;
    if (level.requirePump) {
      if (!pumpTaken) return '夺取补给泵';
      if (!reinforcement.started) return '初潮 · 同化 ' + Math.min(level.quota, converted) + '/' + level.quota;
      return '回潮 · 同化援军 ' + Math.min(level.reserve.quota, reservesConverted) + '/' + level.reserve.quota;
    }
    if (level.kind === 'convert') return '同化 ' + Math.min(level.quota, converted) + ' / ' + level.quota + ' 滴';
    if (level.kind === 'hold') return '占泵 ' + pumps.filter(p => p.owner === 0).length + '/' + pumps.length +
      ' · 驻守 ' + Math.min(level.hold, Math.floor(held + 0.00001)) + '/' + level.hold + ' 秒';
    if (level.kind === 'relay') {
      if (captured === pumps.length && level.finishHold) {
        return '守住主泵 ' + Math.min(level.finishHold, Math.floor(held + 0.00001)) + '/' + level.finishHold + ' 秒';
      }
      return '点亮潮泵 ' + captured + ' / ' + pumps.length;
    }
    return '墨量 ' + counts[0] + ' / ' + counts[1];
  }

  function step(dt) {
    if (winner !== null || !Number.isFinite(dt) || dt <= 0) return;
    dt = Math.min(dt, 1 / 15);
    elapsed += dt;
    freezeRemaining = freezeRemaining <= dt + 1e-9 ? 0 : freezeRemaining - dt;
    let nearCrystal = 0;
    remaining = Math.max(0, remaining - dt);
    gateCooldown = Math.max(0, gateCooldown - dt);
    trial?.beforeStep?.(dt);
    for (const row of densities) row.fill(0);
    for (const row of pumpPresence) row.fill(0);
    for (const center of centers) {
      center.x = 0;
      center.y = 0;
    }
    for (const particle of particles) {
      const { x, y, team } = particle;
      particle.cell = indexAt(x, y);
      densities[team][particle.cell]++;
      centers[team].x += x;
      centers[team].y += y;
      if (crystal && !crystal.taken && team === 0 && nearCrystal < 6) {
        const dx = x - crystal.x, dy = y - crystal.y;
        if (dx * dx + dy * dy <= crystal.r * crystal.r) nearCrystal++;
      }
      const candidates = nearbyPumps[particle.cell];
      if (!candidates) continue;
      for (let j = 0; j < candidates.length; j++) {
        const index = candidates[j], pump = pumps[index];
        const dx = x - pump.x;
        const dy = y - pump.y;
        if (dx * dx + dy * dy <= pump.r * pump.r) pumpPresence[index][team]++;
      }
    }
    for (let team = 0; team < centers.length; team++) {
      centers[team].x /= Math.max(1, counts[team]);
      centers[team].y /= Math.max(1, counts[team]);
    }

    if (nearCrystal >= 6) {
      crystal.taken = true;
      freezeRemaining = 3;
    }
    cpuThink -= dt;
    if (cpuThink <= 0) updateCpu();
    steerTo(flows[0], target);
    steerTo(flows[1], cpuTarget);
    for (let i = 1; i < targets.length; i++) steerTo(flows[i + 1], targets[i]);
    const spinX = Math.cos(elapsed * 6);
    const spinY = Math.sin(elapsed * 6);
    for (const particle of particles) moveParticle(particle, dt, spinX, spinY);

    updatePumps(dt);
    updateReinforcements(dt);
    trial?.afterStep?.(dt);
    const trialOutcome = trial?.outcome;
    if (trialOutcome === 0 || trialOutcome === 1) winner = trialOutcome;
    else if (!trial && advanceObjective(dt)) winner = 0;
    else if (counts[0] === 0) winner = 1;
    else if (level.kind === 'classic' && counts[1] === 0) winner = 0;
    else if (remaining < 0.000001) {
      remaining = 0;
      winner = level.kind === 'classic' ? (counts[0] === counts[1] ? -1 : Number(counts[1] > counts[0])) : 1;
    }
  }

  const factory = trialFactories.get(source);
  if (factory) {
    trial = factory({
      world, level, particles, pumps, gates, targets, counts, y: yAt,
      blocked: pointIsBlocked, toggleGates: toggleGate,
      get elapsed() { return elapsed; }
    });
  }

  function useAction() {
    if (winner !== null || trial?.actionDisabled) return false;
    return trial?.action ? trial.action() : toggleGate();
  }

  return {
    trial,
    level, world, crystal, reinforcement, particles, obstacles, pumps, gates, counts, target, targets, centers,
    get elapsed() { return elapsed; },
    get freezeRemaining() { return freezeRemaining; },
    get remaining() { return remaining; },
    get winner() { return winner; },
    get gateCooldown() { return gateCooldown; },
    get objectiveProgress() { return objectiveProgress(); },
    get objectiveText() { return objectiveText(); },
    setTarget, setTargets, toggleGate: useAction, step
  };
}

module.exports = { LEVELS, createBattle, registerTrial, WORLD };
