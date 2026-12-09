(() => {
  'use strict';
  const sim = typeof simulation !== 'undefined' ? simulation : require('../../wechat/simulation.js');
  const point = (x, y) => ({ x, y });
  const reef = (x, y, w, h) => ({ x, y, w, h });
  const gate = (x, y, w, h, open) => ({ x, y, w, h, gate: true, open });
  const circle = Math.PI * 2;
  const clamp = value => Math.max(0, Math.min(1, value));

  function register(level, factory) {
    sim.registerTrial({ kind: 'trial', pumps: [], gates: [], wake: 0, ...level }, api => {
      const at = (x, y) => point(x, api.y(y));
      return factory(api, at);
    });
  }

  function localAdvantage(api, site, radius) {
    let blue = 0, red = 0;
    for (const p of api.particles) {
      const dx = p.x - site.x, dy = p.y - site.y;
      if (dx * dx + dy * dy <= radius * radius) {
        if (p.team === 0) blue++;
        else red++;
      }
    }
    return clamp((blue - red * 0.65 - 3) / 29);
  }

  function ring(ctx, site, radius, progress, ink, label, name) {
    ctx.save();
    ctx.strokeStyle = ink ? '#785731' : '#ffe2a0';
    ctx.fillStyle = ink ? 'rgba(160,114,49,.15)' : 'rgba(255,214,138,.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(site.x, site.y, radius, 0, circle); ctx.fill(); ctx.stroke();
    if (progress > 0) {
      ctx.lineWidth = 3.5; ctx.strokeStyle = ink ? '#116056' : '#8affdc';
      ctx.beginPath(); ctx.arc(site.x, site.y, radius, -Math.PI / 2, -Math.PI / 2 + circle * clamp(progress)); ctx.stroke();
    }
    ctx.restore();
    label(site.x, site.y + radius + 9, name);
  }

  function route(ctx, sites, ink) {
    ctx.save();
    ctx.strokeStyle = ink ? 'rgba(83,75,54,.62)' : 'rgba(255,221,154,.56)';
    ctx.setLineDash([3, 5]); ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(sites[0].x, sites[0].y);
    for (let i = 1; i < sites.length; i++) ctx.lineTo(sites[i].x, sites[i].y);
    ctx.stroke(); ctx.restore();
  }

  function patrol(api, sites, seconds = 5) {
    return sites[Math.floor(api.elapsed / seconds) % sites.length];
  }

  function advancePoint(p, target, travel) {
    const dx = target.x - p.x, dy = target.y - p.y, d = Math.hypot(dx, dy);
    const k = d > 0 ? Math.min(1, travel / d) : 1;
    p.x += dx * k; p.y += dy * k;
    return k >= 1;
  }

  function makeBoat(api, stops, speed) {
    const site = { ...stops[0] };
    let leg = 1, support = 0;
    return {
      site,
      get docked() { return leg === stops.length; },
      get progress() { return (leg - 1) / (stops.length - 1); },
      get nearby() { return support > 0; },
      step(dt) {
        if (leg >= stops.length) return;
        support = localAdvantage(api, site, 32);
        if (support && advancePoint(site, stops[leg], speed * support * dt)) leg++;
      },
      draw(ctx, ink, label) {
        route(ctx, [site, ...stops.slice(leg)], ink);
        ring(ctx, site, 14, support, ink, label, '印舟');
        if (leg < stops.length) {
          const dest = stops[stops.length - 1];
          ring(ctx, dest, 14, 0, ink, label, '泊位');
        }
      }
    };
  }

  function makeTide(api, y1, y2, period, direction) {
    const top = api.y(y1), bottom = api.y(y2);
    return {
      get flood() { return api.elapsed % period < period / 2; },
      get status() {
        const t = api.elapsed % (period / 2);
        return (this.flood ? '涨潮 ' : '退潮 ') + Math.ceil(period / 2 - t) + '秒';
      },
      motion(p, v, dt) {
        if (p.y < top || p.y > bottom) return;
        const strength = (this.flood ? 1 : -1) * 45 * Math.min(1, dt * 15);
        v.x += direction.x * strength; v.y += direction.y * strength;
      },
      draw(ctx, ink) {
        ctx.save();
        const sign = this.flood ? 1 : -1;
        const dx = direction.x * sign, dy = direction.y * sign;
        ctx.fillStyle = this.flood ? 'rgba(69,179,173,.085)' : 'rgba(210,147,77,.085)';
        ctx.fillRect(0, top, api.world.width, bottom - top);
        ctx.strokeStyle = ink ? 'rgba(52,99,88,.5)' : 'rgba(143,221,202,.57)';
        ctx.beginPath();
        for (let x = 30; x < api.world.width; x += 44) {
          for (let y = top + 9; y < bottom - 2; y += 25) {
            ctx.moveTo(x - dx * 5, y - dy * 5); ctx.lineTo(x + dx * 5, y + dy * 5);
            ctx.lineTo(x + dx - dy * 3, y + dy + dx * 3);
          }
        }
        ctx.stroke(); ctx.restore();
      }
    };
  }

  // Water waits in a basin as actual player droplets. Opening the spillway
  // sends those same droplets down the drawn channel until they reach its end.
  function makeReservoir(api, path, quota) {
    const bank = path[0], stored = new Map(), running = new Map();
    let credit = 0, serial = 0, arrived = 0;
    return {
      get stock() { return stored.size; },
      get arrived() { return arrived; },
      get inFlight() { return running.size; },
      step(dt) {
        for (const p of stored.keys()) if (p.team !== 0) stored.delete(p);
        const feeding = api.targets.some(t => Math.hypot(t.x - bank.x, t.y - bank.y) < 29);
        if (!feeding || stored.size >= quota) { credit = 0; return; }
        credit = Math.min(3, credit + dt * 12);
        for (const p of api.particles) {
          if (credit < 1 || stored.size >= quota) break;
          if (p.team || stored.has(p) || running.has(p) || Math.hypot(p.x - bank.x, p.y - bank.y) >= 25) continue;
          serial++; credit--;
          const phase = 2.39996 * serial, r = 7 + serial % 8;
          stored.set(p, { x: Math.cos(phase) * r, y: Math.sin(phase) * r, leg: 1 });
        }
      },
      launch() {
        if (stored.size < quota) return false;
        for (const [p, seat] of stored) running.set(p, seat);
        stored.clear();
        return true;
      },
      motion(p, v, dt) {
        const seat = stored.get(p) || running.get(p);
        if (!seat) return;
        if (p.team !== 0) { stored.delete(p); running.delete(p); return; }
        const moving = running.has(p), end = moving ? path[seat.leg] : bank;
        const dx = end.x + seat.x * (moving ? 0.32 : 1) - p.x;
        const dy = end.y + seat.y * (moving ? 0.32 : 1) - p.y;
        const d = Math.hypot(dx, dy), speed = moving ? 152 : 82;
        const k = Math.min(1 / dt, speed / Math.max(0.1, d));
        v.x = dx * k; v.y = dy * k;
        if (moving && d <= Math.max(2, dt * speed) && ++seat.leg === path.length) {
          running.delete(p); arrived++;
        }
      },
      draw(ctx, ink, label, name) {
        route(ctx, path, ink);
        ring(ctx, bank, 22, stored.size / quota, ink, label, name + ' ' + stored.size + '/' + quota);
      }
    };
  }

  register({
    name: '双塘合汊', english: 'Converging Spillways', duration: 58,
    objective: '两座侧塘各蓄 18 滴，再合流冲亮汊心',
    brief: '点左右侧塘，或用双指同时蓄墨。两塘各满 18 滴后按「双塘放流」，守住汇口直到两股水都抵达。',
    spawns: [point(180, 396), point(274, 124)], forces: [244, 154],
    walls: [reef(143, 266, 70, 59), reef(15, 205, 67, 15), reef(279, 198, 64, 18)]
  }, (api, at) => {
    const meet = at(180, 189);
    const banks = [makeReservoir(api, [at(82, 346), at(91, 247), meet], 18),
      makeReservoir(api, [at(276, 346), at(270, 247), meet], 18)];
    const raids = [at(276, 144), at(202, 185), at(122, 168)];
    let opened = false, held = 0;
    const ready = () => banks.every(b => b.stock >= 18);
    return {
      beforeStep(dt) { if (!opened) for (const b of banks) b.step(dt); },
      motion(p, v, dt) { for (const b of banks) b.motion(p, v, dt); },
      afterStep(dt) {
        if (banks.every(b => b.arrived >= 8)) held += localAdvantage(api, meet, 30) * dt;
        else if (opened && banks.every(b => !b.inFlight)) opened = false;
      },
      cpuTarget: () => patrol(api, raids, 4.5),
      get actionLabel() { return '双塘放流'; },
      get actionDisabled() { return opened || !ready(); },
      action() { if (!ready() || opened) return false; for (const b of banks) b.launch(); opened = true; return true; },
      get progress() { return opened ? 0.55 + 0.45 * clamp(held / 3) : (banks[0].stock + banks[1].stock) / 72; },
      get outcome() { return held >= 3 ? 0 : null; },
      get text() { return opened ? '两股水汇合 · 守住汊心 ' + Math.floor(held) + '/3 秒' :
        '左塘 ' + banks[0].stock + '/18 · 右塘 ' + banks[1].stock + '/18'; },
      draw(ctx, frame, ink, label) {
        banks[0].draw(ctx, ink, label, '左塘'); banks[1].draw(ctx, ink, label, '右塘');
        ring(ctx, meet, 23, held / 3, ink, label, '汊心');
      }
    };
  });

  register({
    name: '潮汐三标', english: 'Three Tide Marks', duration: 59,
    objective: '按潮相依次点亮三枚航标',
    brief: '按壹、贰、叁引流。第一和第三标在涨潮时蓄能，第二标在退潮时蓄能；可以提前赶到下一标等水。',
    spawns: [point(87, 390), point(281, 112)], forces: [231, 154],
    walls: [reef(122, 291, 88, 24), reef(158, 198, 88, 22), reef(52, 151, 78, 18)]
  }, (api, at) => {
    const marks = [at(83, 322), at(274, 240), at(145, 121)];
    const names = ['壹 · 涨', '贰 · 退', '叁 · 涨'];
    const tide = makeTide(api, 176, 291, 10, point(0.8, -0.6));
    let index = 0, charge = 0;
    const raids = [at(248, 197), at(211, 146), at(79, 226)];
    return {
      afterStep(dt) {
        if (index === marks.length || tide.flood !== (index !== 1)) return;
        charge += localAdvantage(api, marks[index], 30) * dt / 1.8;
        if (charge >= 1) { index++; charge = 0; }
      },
      motion: (p, v, dt) => tide.motion(p, v, dt),
      cpuTarget: () => patrol(api, raids),
      get outcome() { return index === 3 ? 0 : null; },
      get progress() { return (index + charge) / 3; },
      get text() { return tide.status + ' · 航标 ' + Math.min(3, index + 1) + '/3 · ' + Math.round(charge * 100) + '%'; },
      draw(ctx, frame, ink, label) {
        tide.draw(ctx, ink); route(ctx, marks, ink);
        marks.forEach((m, i) => ring(ctx, m, i === index ? 23 : 17, i < index ? 1 : i === index ? charge : 0, ink, label, names[i]));
      }
    };
  });

  register({
    name: '逆水护印', english: 'Upstream Escort', duration: 63,
    objective: '伴航印舟，绕过沙洲送到北岸',
    brief: '把青墨聚在印舟周围，沿虚线护送。船头在窄弯转向，手指要跟着收拢；护卫散开或敌墨压过来，船就停下。',
    spawns: [point(76, 390), point(287, 116)], forces: [253, 165],
    walls: [reef(118, 284, 106, 26), reef(17, 222, 162, 22), reef(225, 136, 101, 24)]
  }, (api, at) => {
    const boat = makeBoat(api, [at(82, 355), at(83, 265), at(216, 257), at(218, 185), at(137, 119)], 23);
    const tide = makeTide(api, 183, 271, 12, point(0, 1));
    const raids = [at(259, 157), at(238, 233), at(129, 139)];
    return {
      afterStep: dt => boat.step(dt), motion: (p, v, dt) => tide.motion(p, v, dt),
      cpuTarget: () => patrol(api, raids),
      get outcome() { return boat.docked ? 0 : null; }, get progress() { return boat.progress; },
      get text() { return (boat.nearby ? '护航中' : '集结印舟周围') + ' · 已过航段 ' + Math.round(boat.progress * 4) + '/4'; },
      draw(ctx, frame, ink, label) { tide.draw(ctx, ink); boat.draw(ctx, ink, label); }
    };
  });

  register({
    name: '换闸接力', english: 'Sluice Relay', duration: 65,
    objective: '经西闸取钥，开东闸送钥，再切回西闸',
    brief: '先从西闸上行取钥。按「切闸」开东闸，绕到东岸下游送钥。最后切回西闸，在西侧下游点亮归航灯。',
    spawns: [point(94, 383), point(272, 127)], forces: [242, 180],
    walls: [reef(0, 223, 48, 21), reef(124, 223, 111, 21), reef(311, 223, 49, 21), reef(145, 122, 55, 41), reef(175, 305, 28, 54)],
    gates: [gate(48, 223, 76, 21, true), gate(235, 223, 76, 21, false)]
  }, (api, at) => {
    const marks = [at(86, 153), at(275, 311), at(85, 296)];
    const names = ['西岸取钥', '东岸送钥', '归航灯'];
    let index = 0, charge = 0;
    const guards = [at(247, 188), at(165, 187), at(274, 246)];
    return {
      afterStep(dt) {
        if (index >= 3 || api.gates[0].open !== (index !== 1)) return;
        charge += localAdvantage(api, marks[index], 29) * dt / 2;
        if (charge >= 1) { index++; charge = 0; }
      },
      cpuTarget: () => patrol(api, guards),
      get outcome() { return index >= 3 ? 0 : null; }, get progress() { return (index + charge) / 3; },
      get text() { return (api.gates[0].open ? '西闸开' : '东闸开') + ' · ' + (names[index] || '已送达') + ' ' + Math.round(charge * 100) + '%'; },
      draw(ctx, frame, ink, label) {
        marks.forEach((m, i) => ring(ctx, m, i === index ? 24 : 15, i < index ? 1 : i === index ? charge : 0, ink, label, names[i]));
      }
    };
  });

  register({
    name: '双岸守烽', english: 'Beacon Watch', duration: 67,
    objective: '让两岸烽火同时燃烧 5 秒',
    brief: '两指分守左右烽台，或单指在两岸轮流添墨。烽台蓄满才点火，离开后余火会慢慢熄灭。橘潮会在两岸轮番抢攻。',
    spawns: [point(180, 376), point(182, 108)], forces: [282, 190],
    walls: [reef(150, 194, 58, 101), reef(26, 322, 78, 14), reef(257, 324, 75, 15)]
  }, (api, at) => {
    const marks = [at(85, 250), at(272, 250)], fuel = [0, 0], lit = [false, false];
    let held = 0;
    return {
      afterStep(dt) {
        marks.forEach((m, i) => {
          const force = localAdvantage(api, m, 32);
          fuel[i] = clamp(fuel[i] + dt * (force * 0.53 - (1 - force) * 0.08));
          if (fuel[i] >= 1) lit[i] = true;
          if (fuel[i] === 0) lit[i] = false;
        });
        if (lit.every(Boolean)) held += dt; else held = 0;
      },
      cpuTarget: () => patrol(api, [at(144, 167), marks[0], at(210, 167), marks[1]], 4),
      get outcome() { return held >= 5 ? 0 : null; },
      get progress() { return (fuel[0] + fuel[1]) * 0.25 + clamp(held / 5) * 0.5; },
      get text() { return '烽火 ' + lit.filter(Boolean).length + '/2 · 同燃 ' + Math.min(5, Math.floor(held)) + '/5 秒'; },
      draw(ctx, frame, ink, label) {
        marks.forEach((m, i) => ring(ctx, m, 25, fuel[i], ink, label, (i ? '东烽' : '西烽') + (lit[i] ? ' · 已燃' : ' · 添墨')));
      }
    };
  });

  register({
    name: '截潮回舟', english: 'Catch the Outgoing Seal', duration: 73,
    objective: '在出海前截住漂印，送回涨潮时的南港',
    brief: '漂印会沿折线流向西侧出海口。先抄近路在它前方合围，夺印后赶到南港；涨潮时用青墨在港内交印。',
    spawns: [point(174, 366), point(286, 162)], forces: [254, 193],
    walls: [reef(104, 207, 111, 30), reef(166, 284, 71, 27), reef(34, 330, 65, 21)]
  }, (api, at) => {
    const path = [at(281, 128), at(274, 244), at(125, 268), at(56, 274), at(22, 275)];
    const seal = { ...path[0] }, port = at(263, 369), tide = makeTide(api, 242, 286, 10, point(-1, 0));
    let leg = 1, taken = false, escaped = false, boarding = 0, delivery = 0;
    const carrier = { ...seal };
    let bearer = null;
    const guards = [at(254, 176), at(222, 252), at(143, 147)];
    return {
      afterStep(dt) {
        if (!taken) {
          const support = localAdvantage(api, seal, 28);
          const speed = (tide.flood ? 10 : 18) * (1 - support * 0.6);
          if (advancePoint(seal, path[leg], dt * speed) && ++leg === path.length) { escaped = true; return; }
          boarding = clamp(boarding + dt * (support * 0.62 - (1 - support) * 0.18));
          if (boarding >= 1) {
            taken = true; carrier.x = seal.x; carrier.y = seal.y;
          }
        } else {
          // The captured seal rides the nearest allied droplet, so shortcuts
          // through the reefs still follow the engine's collision geometry.
          if (!bearer || bearer.team !== 0) {
            bearer = null;
            let best = 37 * 37;
            for (const p of api.particles) {
              if (p.team) continue;
              const dist = (carrier.x - p.x) ** 2 + (carrier.y - p.y) ** 2;
              if (dist < best) { best = dist; bearer = p; }
            }
          }
          if (bearer) { carrier.x = bearer.x; carrier.y = bearer.y; }
          if (Math.hypot(carrier.x - port.x, carrier.y - port.y) <= 35 && tide.flood)
            delivery = clamp(delivery + dt * localAdvantage(api, port, 34) / 1.8);
        }
      },
      motion: (p, v, dt) => tide.motion(p, v, dt),
      cpuTarget: () => patrol(api, guards),
      get outcome() { return escaped ? 1 : delivery >= 1 ? 0 : null; },
      get failureTitle() { return escaped ? '漂印已出海' : '南港失守'; },
      get progress() { return (taken ? 0.55 : boarding * 0.55) + delivery * 0.45; },
      get text() { return !taken ? '拦住漂印 ' + Math.round(boarding * 100) + '%' :
        '护印回南港 · ' + tide.status + ' · 交印 ' + Math.round(delivery * 100) + '%'; },
      draw(ctx, frame, ink, label) {
        tide.draw(ctx, ink);
        if (!taken) { route(ctx, [seal, ...path.slice(leg)], ink); ring(ctx, seal, 16, boarding, ink, label, '漂印'); }
        else ring(ctx, carrier, 12, 1, ink, label, '已夺浮印');
        ring(ctx, port, 23, delivery, ink, label, '南港 · 涨');
      }
    };
  });

  register({
    name: '百川归印', english: 'Return of the Tides', duration: 88,
    objective: '蓄塘破闸，护送印舟，涨潮时封印海眼',
    brief: '东塘蓄满 26 滴后按「开塘冲闸」。闸开后去闸南接印舟，沿航道护送到海眼。最后在涨潮时把主力聚到海眼完成封印。',
    spawns: [point(225, 395), point(103, 104)], forces: [284, 206],
    walls: [reef(0, 226, 144, 22), reef(217, 226, 143, 22), reef(74, 154, 38, 35), reef(98, 326, 65, 18)],
    gates: [gate(144, 226, 73, 22, false)]
  }, (api, at) => {
    const bank = makeReservoir(api, [at(283, 349), at(286, 291), at(179, 288), at(179, 255)], 26);
    const boat = makeBoat(api, [at(178, 315), at(179, 259), at(182, 189), at(220, 166), at(197, 112)], 21);
    const eye = at(197, 112), tide = makeTide(api, 151, 213, 12, point(0.65, -0.76));
    const guards = [at(115, 121), at(164, 177), at(229, 139)];
    let launched = false, charge = 0;
    return {
      beforeStep(dt) { if (!launched) bank.step(dt); },
      afterStep(dt) {
        if (!api.gates[0].open && bank.arrived >= 12) api.toggleGates();
        else if (!api.gates[0].open && launched && !bank.inFlight) launched = false;
        if (!api.gates[0].open) return;
        if (!boat.docked) boat.step(dt);
        else if (tide.flood) charge = clamp(charge + dt * localAdvantage(api, eye, 32) / 3);
      },
      motion(p, v, dt) { tide.motion(p, v, dt); bank.motion(p, v, dt); },
      cpuTarget: () => patrol(api, guards, 5),
      get actionLabel() { return '开塘冲闸'; }, get actionDisabled() { return launched || bank.stock < 26; },
      action() { if (launched || !bank.launch()) return false; launched = true; return true; },
      get outcome() { return charge >= 1 ? 0 : null; },
      get progress() { return (launched ? 0.25 : bank.stock / 26 * 0.2) + boat.progress * 0.5 + charge * 0.25; },
      get text() {
        if (!api.gates[0].open) return launched ? '冲栅中' : '东塘 ' + bank.stock + '/26 滴';
        if (!boat.docked) return '接印舟 · 护送航段 ' + Math.round(boat.progress * 4) + '/4';
        return '封印海眼 · ' + tide.status + ' · ' + Math.round(charge * 100) + '%';
      },
      draw(ctx, frame, ink, label) {
        tide.draw(ctx, ink);
        if (!api.gates[0].open) bank.draw(ctx, ink, label, '东塘');
        else if (!boat.docked) boat.draw(ctx, ink, label);
        if (boat.docked) ring(ctx, eye, 25, charge, ink, label, '海眼 · 涨');
      }
    };
  });
})();
