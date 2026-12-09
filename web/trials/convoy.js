(() => {
  'use strict';
  const sim = typeof simulation !== 'undefined' ? simulation : require('../../wechat/simulation.js');
  const level = {
    name: '断流夺印', english: 'The Seal Convoy', kind: 'trial', duration: 78,
    objective: '在船队出海前，夺回两枚浮印',
    brief: '把青墨引到金印旁，围住它直到金环变青。让前卫先过岔口再切闸，可将押运队引向另一岸。错过岔口，还能在下游窄桥拦截。',
    walls: [
      { x: 0, y: 175, w: 46, h: 17 }, { x: 119, y: 175, w: 122, h: 60 },
      { x: 314, y: 175, w: 46, h: 17 },
      { x: 53, y: 335, w: 91, h: 23 }, { x: 216, y: 335, w: 83, h: 23 }
    ],
    gates: [{ x: 46, y: 175, w: 73, h: 17, gate: true, open: true },
      { x: 241, y: 175, w: 73, h: 17, gate: true, open: false }],
    pumps: [], spawns: [{ x: 284, y: 283 }, { x: 174, y: 85 }], forces: [185, 280], wake: 0
  };

  sim.registerTrial(level, api => {
    const { y } = api;
    const laneX = [82, 278];
    const gateTop = y(175), gateBottom = y(192), junctionY = y(138);
    const bridgeY = y(348), exitY = y(449);
    const gateMid = (gateTop + gateBottom) / 2;
    const speed = 16;
    const units = [
      { x: 121, y: y(118), count: 150, delay: 0, spread: 23 },
      { x: 146, y: y(75), count: 46, delay: 0.5, spread: 16, seal: 1 },
      { x: 199, y: y(53), count: 48, delay: 1.5, spread: 16, seal: 2 },
      { x: 236, y: y(33), count: 36, delay: 2, spread: 14 }
    ];
    let recovered = 0, lost = false, next = 0;
    const cargo = units.filter(unit => unit.seal);
    for (const unit of units) {
      Object.assign(unit, { phase: 'approach', lane: 0, progress: 0, blue: 0, red: 0 });
    }
    for (const p of api.particles) {
      if (p.team !== 1) continue;
      let n = next++;
      const unit = units.find(u => {
        if (n < u.count) return true;
        n -= u.count;
        return false;
      });
      const radius = unit.spread * Math.sqrt((n + 0.5) / unit.count), angle = n * 2.39996;
      p.convoyUnit = unit;
      p.bannerX = Math.cos(angle) * radius;
      p.bannerY = Math.sin(angle) * radius;
      p.x = p.prevX = unit.x + p.bannerX;
      p.y = p.prevY = Math.max(1, unit.y + p.bannerY);
    }

    function sail(unit, x, destY, dt) {
      const dx = x - unit.x, dy = destY - unit.y;
      const distance = Math.hypot(dx, dy);
      // A crowd around either seal slows its carrier, giving the player time to encircle it.
      const factor = unit.seal && unit.blue >= 12 ? 0.36 : 1;
      const travel = dt * speed * factor;
      if (distance <= travel) {
        unit.x = x; unit.y = destY;
        return true;
      }
      unit.x += travel * dx / distance;
      unit.y += travel * dy / distance;
      return false;
    }

    function advance(unit, dt) {
      if (unit.secured || unit.escaped || api.elapsed < unit.delay) return;
      const open = api.gates[0].open ? 0 : 1;
      if (unit === units[0] && unit.y < gateTop) {
        const threatened = cargo.find(c => !c.secured && c.blue >= 8 && c.y < gateTop - 8 &&
          Math.hypot(c.x - unit.x, c.y - unit.y) < 110);
        if (threatened) {
          sail(unit, threatened.x, Math.min(gateTop - 5, threatened.y + 6), dt * 2.6);
          unit.phase = 'approach';
          return;
        }
      }
      if (unit.phase === 'cross' && unit.lane !== open && unit.y < gateBottom) {
        if (unit.y < gateMid) {
          unit.y = Math.min(unit.y, gateTop - 2);
          unit.phase = 'withdraw';
        } else unit.y = gateBottom + 1;
      }
      switch (unit.phase) {
        case 'withdraw':
          if (sail(unit, laneX[unit.lane], junctionY, dt)) unit.phase = 'approach';
          break;
        case 'approach':
          unit.lane = open;
          if (sail(unit, laneX[open], junctionY, dt)) unit.phase = 'cross';
          break;
        case 'cross':
          if (sail(unit, laneX[unit.lane], y(252), dt)) unit.phase = 'merge';
          break;
        case 'merge':
          // The vanguard screens the first cargo on its own bank. Cutting the gate breaks escort.
          if (unit === units[0] && cargo[0].lane === unit.lane && !cargo[0].secured && cargo[0].y < gateBottom) break;
          if (sail(unit, 180, y(318), dt)) unit.phase = 'bridge';
          break;
        case 'bridge':
          if (sail(unit, 180, bridgeY + 13, dt)) unit.phase = 'exit';
          break;
        case 'exit':
          if (sail(unit, 180, exitY, dt)) {
            unit.escaped = true;
            if (unit.seal) lost = true;
          }
          break;
      }
    }

    function escort(p, velocity) {
      if (p.team !== 1) return;
      if (!p.convoyUnit || p.convoyUnit.secured) {
        p.convoyUnit = cargo.find(unit => !unit.secured) || units[0];
        p.bannerX = p.wobbleX; p.bannerY = p.wobbleY;
      }
      const unit = p.convoyUnit;
      let x = unit.x + p.bannerX, destY = unit.y + p.bannerY;
      // Lagging escorts cross through the open sluice when the player switches under them.
      if (p.y < gateTop && destY >= gateTop &&
          (Math.abs(p.x - (api.gates[0].open ? 82 : 278)) > 33 || api.blocked(p.x, gateTop + 1))) {
        x = api.gates[0].open ? 82 : 278;
        destY = gateTop - 14;
      }
      const dx = x - p.x, dy = destY - p.y;
      const factor = Math.min(4.0, 51 / Math.max(1, Math.hypot(dx, dy)));
      velocity.x = dx * factor;
      velocity.y = dy * factor;
    }

    function boarding(dt) {
      for (const unit of cargo) {
        if (unit.secured || unit.escaped) continue;
        let blue = 0, red = 0;
        for (const p of api.particles) {
          const dx = p.x - unit.x, dy = p.y - unit.y;
          if (dx * dx + dy * dy > 24 * 24) continue;
          if (!p.team) blue++; else red++;
        }
        unit.blue = blue; unit.red = red;
        const advantage = blue - red * 0.72;
        const rate = blue >= 12 && advantage > 0 ? Math.min(1, advantage / 40) / 1.9 : -0.19;
        unit.progress = Math.max(0, Math.min(1, unit.progress + dt * rate));
        if (unit.progress >= 1) {
          unit.secured = true;
          recovered++;
        }
      }
    }

    function guide(ctx, ink) {
      ctx.save();
      ctx.strokeStyle = ink ? '#755b39' : '#e8c587';
      ctx.globalAlpha = ink ? 0.46 : 0.38;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 6]);
      for (const x of laneX) {
        ctx.beginPath();
        ctx.moveTo(x, gateBottom + 3); ctx.lineTo(x, y(252));
        ctx.lineTo(180, y(318)); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(180, y(318)); ctx.lineTo(180, exitY - 12); ctx.stroke();
      ctx.setLineDash([]);
      for (const h of [310, 362, 393, 423]) {
        const at = y(h);
        ctx.beginPath(); ctx.moveTo(175, at - 3); ctx.lineTo(180, at + 2); ctx.lineTo(185, at - 3); ctx.stroke();
      }
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.moveTo(152, exitY - 6); ctx.lineTo(152, exitY + 4);
      ctx.lineTo(208, exitY + 4); ctx.lineTo(208, exitY - 6); ctx.stroke();
      ctx.restore();
    }

    function drawSeal(ctx, unit, frame, ink) {
      ctx.save(); ctx.translate(unit.x, unit.y);
      if (frame.rotated) ctx.rotate(-Math.PI / 2);
      const ring = unit.secured ? (ink ? '#186c59' : '#74f4cd') : (ink ? '#795021' : '#ffd487');
      ctx.beginPath(); ctx.arc(0, 0, 15.6, 0, Math.PI * 2);
      ctx.fillStyle = ink ? 'rgba(246,232,192,.5)' : 'rgba(20,27,31,.6)'; ctx.fill();
      ctx.strokeStyle = ring; ctx.lineWidth = 1; ctx.stroke();
      if (unit.progress > 0) {
        ctx.beginPath(); ctx.arc(0, 0, 15.8, -Math.PI / 2, -Math.PI / 2 + unit.progress * Math.PI * 2);
        ctx.strokeStyle = ink ? '#126650' : '#6ff3ce'; ctx.lineWidth = 3.3; ctx.stroke();
      }
      ctx.rotate(unit.seal === 1 ? -0.09 : 0.09);
      ctx.fillStyle = unit.secured ? '#236956' : '#98432f';
      ctx.strokeStyle = '#ffdfa2'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.rect(-7.4,-7.6,14.8,15.2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff0c5'; ctx.font = 'bold 12px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(unit.secured ? '✓' : unit.seal === 1 ? '壹' : '贰', 0, 0.8);
      ctx.restore();
    }

    return {
      beforeStep(dt) { for (const unit of units) advance(unit, dt); },
      motion: escort, afterStep: boarding,
      get outcome() { return recovered === 2 ? 0 : lost ? 1 : null; },
      get failureTitle() { return lost ? '浮印已出海' : '拦截失利'; },
      get progress() { return (cargo[0].progress + cargo[1].progress) / 2; },
      get text() { return '已夺浮印 ' + recovered + '/2 · ' + (api.gates[0].open ? '左闸通航' : '右闸通航'); },
      draw(ctx, frame, ink, label) {
        guide(ctx, ink);
        label(180, exitY + 16, '出海口');
        if (api.elapsed < 7) label(units[0].x, units[0].y - 25, '前卫');
        if (cargo.every(unit => !unit.secured && unit.y < y(282))) label(180, bridgeY, '窄桥');
        for (const unit of cargo) drawSeal(ctx, unit, frame, ink);
      }
    };
  });
})();
