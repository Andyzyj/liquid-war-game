(() => {
  'use strict';
  const sim = typeof simulation !== 'undefined' ? simulation : require('../../wechat/simulation.js');
  const capacity = 80;
  const gateStrength = 24;
  const level = {
    name: '破塘', english: 'Breach the Weir', kind: 'trial', duration: 82,
    objective: '放出侧塘蓄墨，冲开桥栅并夺取桥头泵',
    brief: '点侧塘蓄入青墨，再把主力带往桥前。按「放流」从侧面冲散橘潮，累计 24 滴冲抵桥栅即可破栅。',
    walls: [
      { x: 0, y: 185, w: 176, h: 18 }, { x: 252, y: 185, w: 108, h: 18 },
      { x: 103, y: 249, w: 17, h: 83 }, { x: 288, y: 306, w: 39, h: 24 }
    ],
    gates: [{ x: 176, y: 185, w: 76, h: 18, gate: true, open: false }],
    pumps: [{ x: 213, y: 134, r: 30 }],
    spawns: [{ x: 109, y: 401 }, { x: 274, y: 243 }],
    forces: [294, 220], wake: 1.2
  };

  sim.registerTrial(level, api => {
    const intake = { x: 66, y: api.y(309) };
    const cornerY = api.y(226);
    const gate = api.gates[0], pump = api.pumps[0];
    const impactY = gate.y + gate.h + 5;
    const stored = new Map(), launched = new Map();
    const wake = new Uint8Array(Math.ceil(api.world.width / 10));
    let impacts = 0, phase = 0, credit = 0, refillAt = 0, lastImpact = -100;
    const near = (p, x, y, radius) =>
      (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y) <= radius * radius;

    function beforeStep(dt) {
      wake.fill(0);
      for (const [p, wave] of launched) {
        if (p.team !== 0) { launched.delete(p); continue; }
        if (wave.leg === 1) wake[Math.floor(p.x / 10)]++;
      }
      for (const p of stored.keys()) if (p.team !== 0) stored.delete(p);

      const feeding = api.elapsed >= refillAt && stored.size < capacity &&
        api.targets.some(t => near(t, intake.x, intake.y, 31));
      if (!feeding) { credit = 0; return; }
      credit = Math.min(2, credit + dt * 28);
      for (const p of api.particles) {
        if (credit < 1 || stored.size >= capacity) break;
        if (p.team !== 0 || stored.has(p) || launched.has(p) || !near(p, intake.x, intake.y, 23)) continue;
        const a = ++phase * 2.399963, r = 7 + 10 * ((phase * 0.618034) % 1);
        stored.set(p, { dx: r * Math.cos(a), dy: r * Math.sin(a) });
        credit--;
      }
    }

    function launch() {
      if (!stored.size) return false;
      for (const [p, seat] of stored) {
        launched.set(p, { dx: seat.dx * 0.8, dy: seat.dy * 0.55, leg: 0 });
      }
      stored.clear();
      refillAt = api.elapsed + 1.3;
      return true;
    }

    function drive(p, velocity, x, y, speed, dt) {
      const dx = x - p.x, dy = y - p.y, distance = Math.hypot(dx, dy);
      const factor = distance ? Math.min(speed / distance, 1 / dt) : 0;
      velocity.x = dx * factor;
      velocity.y = dy * factor;
      return distance <= Math.max(2, speed * dt);
    }

    function motion(p, velocity, dt) {
      if (p.team === 1) {
        if (Math.abs(p.y - cornerY) <= 18) {
          const bin = Math.floor(p.x / 10);
          const mass = (wake[bin - 1] || 0) + wake[bin] + (wake[bin + 1] || 0);
          velocity.x += Math.min(165, mass * 7);
        }
        return;
      }
      const seat = stored.get(p);
      if (seat) {
        drive(p, velocity, intake.x + seat.dx, intake.y + seat.dy, 72, dt);
        return;
      }
      const wave = launched.get(p);
      if (!wave) return;
      const destX = (wave.leg === 0 ? intake.x : 214) + wave.dx;
      const destY = wave.leg < 2 ? cornerY + wave.dy : impactY;
      if (!drive(p, velocity, destX, destY, 182, dt)) return;
      if (++wave.leg < 3) return;
      launched.delete(p);
      impacts = Math.min(gateStrength, impacts + 1);
      lastImpact = api.elapsed;
    }

    function afterStep() {
      if (!gate.open && impacts >= gateStrength) {
        api.toggleGates();
        pump.active = true;
      }
    }

    function cpuTarget() {
      if (gate.open) return pump;
      const stops = [[265, 249], [209, 220], [178, 233], [233, 276]];
      const stop = stops[Math.floor(api.elapsed / 3.4) % stops.length];
      return { x: stop[0], y: api.y(stop[1]) };
    }

    function draw(ctx, frame, ink, label) {
      const blue = ink ? '#14686b' : '#87e8d6', gold = ink ? '#9a5929' : '#fbc683';
      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = blue;
      ctx.globalAlpha = 0.58;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(intake.x, intake.y - 23);
      ctx.lineTo(intake.x, cornerY);
      ctx.lineTo(214, cornerY);
      ctx.lineTo(214, impactY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(144, cornerY - 5);
      ctx.lineTo(152, cornerY);
      ctx.lineTo(144, cornerY + 5);
      ctx.stroke();
      if (!gate.open) {
        ctx.beginPath();
        ctx.arc(238, api.y(230), 9, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(intake.x, intake.y, 25, 0, 2 * Math.PI);
      ctx.stroke();
      if (stored.size) {
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(intake.x, intake.y, 25, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * stored.size / capacity);
        ctx.stroke();
      }
      const age = api.elapsed - lastImpact;
      if (age < 0.7) {
        ctx.strokeStyle = gold;
        ctx.globalAlpha = 1 - age / 0.7;
        ctx.beginPath();
        ctx.arc(214, impactY, 8 + age * 35, 0, 2 * Math.PI);
        ctx.stroke();
      }
      ctx.restore();
      label(intake.x, intake.y + 12, '侧塘 ' + stored.size + '/' + capacity);
      if (!gate.open) {
        label(214, gate.y - 10, '桥栅 ' + impacts + '/' + gateStrength);
        label(238, api.y(230) + 20, '桥前');
      }
    }

    return {
      beforeStep, afterStep, motion, cpuTarget, draw, action: launch,
      get actionLabel() { return '放流 · ' + stored.size + ' 滴'; },
      get actionDisabled() { return !stored.size; },
      get outcome() { return gate.open && pump.owner === 0 ? 0 : null; },
      get progress() { return 0.55 * impacts / gateStrength + 0.45 * Math.max(0, pump.capture); },
      get text() {
        if (gate.open) return '桥栅已破 · 夺取桥头泵';
        return '侧塘 ' + stored.size + ' 滴 · 冲栅 ' + impacts + '/' + gateStrength;
      }
    };
  });
})();
