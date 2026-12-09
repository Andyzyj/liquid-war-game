(function () {
  'use strict';
  const sim = typeof simulation !== 'undefined' ? simulation : require('../../wechat/simulation.js');

  sim.registerTrial({
    name: '借潮渡口', english: 'Tide Crossing', kind: 'trial',
    objective: '抢占对岸的渡口潮泵',
    brief: '点候潮湾集结，涨潮时再点对岸潮泵。斜流会改变落点，退潮可走静水道避开橘潮。',
    duration: 46, forces: [235, 310], wake: 0,
    spawns: [{ x: 192, y: 377 }, { x: 292, y: 145 }],
    walls: [
      { x: 70, y: 189, w: 100, h: 114 },
      { x: 90, y: 167, w: 80, h: 22 },
      { x: 96, y: 303, w: 80, h: 17 },
      { x: 314, y: 209, w: 46, h: 67 },
    ],
    gates: [], pumps: [{ x: 207, y: 116, r: 29 }],
  }, api => {
    const pump = api.pumps[0];
    pump.active = true;
    const upper = api.y(138), shelf = api.y(167), lower = api.y(322);
    const southBay = { x: 246, y: api.y(322) };
    const northBank = { x: 259, y: api.y(129) };
    // The flood and ebb reach both fleets. Outside the crossing, normal
    // touch steering still has full authority over the droplets.
    const cycle = 10.5, ebbLength = 3.9, warning = 1.5;
    let ebb = true, left = ebbLength;
    let driftX = 46, driftY = 125;

    function drawArrows(ctx, x, y, length, dx, dy) {
      const backX = x - length * dx, backY = y - length * dy;
      ctx.moveTo(backX, backY);
      ctx.lineTo(x, y);
      ctx.moveTo(x - 4 * dx + 3 * dy, y - 4 * dy - 3 * dx);
      ctx.lineTo(x, y);
      ctx.lineTo(x - 4 * dx - 3 * dy, y - 4 * dy + 3 * dx);
    }

    return {
      beforeStep() {
        const phase = api.elapsed % cycle;
        ebb = phase < ebbLength;
        left = ebb ? ebbLength - phase : cycle - phase;
        driftX = ebb ? 46 : -69;
        driftY = ebb ? 125 : -116;
      },
      motion(p, velocity, dt) {
        if (p.x < (p.y < shelf ? 142 : 170) || p.x > 313 || p.y < upper || p.y > lower) return;
        const response = Math.min(1, dt * 15);
        velocity.x += driftX * response;
        velocity.y += driftY * response;
      },
      cpuTarget() { return ebb ? southBay : northBank; },
      get outcome() { return pump.owner === 0 ? 0 : null; },
      get progress() { return Math.max(0, pump.capture); },
      get text() {
        const change = ebb ? '转涨' : '转退';
        return (ebb ? '退潮' : '涨潮') + ' · ' + Math.ceil(left) + ' 秒' + change +
          '  |  夺泵 ' + Math.round(Math.max(0, pump.capture) * 100) + '%';
      },
      draw(ctx, frame, ink, label) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(170, upper, 144, lower - upper);
        ctx.rect(142, upper, 28, shelf - upper);
        ctx.clip();
        const color = ink ? (ebb ? '129,72,43' : '34,99,92') :
          (ebb ? '246,161,93' : '98,238,217');
        ctx.fillStyle = 'rgba(' + color + ',0.085)';
        ctx.fillRect(142, upper, 172, lower - upper);
        const dx = ebb ? 0.346 : -0.511, dy = ebb ? 0.938 : -0.86;
        const stride = 29;
        const phase = frame.reducedMotion ? 0 : (api.elapsed * 20) % stride;
        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = left <= warning ? 1.85 : 1.2;
        ctx.strokeStyle = 'rgba(' + color + ',' + (ink ? '0.61)' : '0.8)');
        for (let col = 0; col < 8; col++) {
          for (let sy = upper - stride; sy < lower + stride; sy += stride) {
            drawArrows(ctx, 148 + col * 23 + dx * phase,
              sy + ((col % 2) * 12) + dy * phase, 10, dx, dy);
          }
        }
        ctx.stroke();
        ctx.restore();
        label(43, api.y(242), '静水道');
        label(218, api.y(350), '候潮湾');
        label(264, upper + 11, ebb ? (left <= warning ? '将涨潮' : '退潮') :
          (left <= warning ? '将退潮' : '涨潮'));
      },
    };
  });
})();
