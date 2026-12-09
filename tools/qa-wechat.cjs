'use strict';
// Boot the exact WeChat CommonJS entry in four isolated browser windows.
// Chromium supplies the actual canvas rasterizer; only the wx device APIs
// and Wi-Fi datagram delivery are emulated. No project npm install is needed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function automationRuntime() {
  const choices = ['playwright', path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')];
  for (const candidate of choices) {
    try { return require(candidate).chromium; } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
  }
  throw Error('需要独立的 Playwright Chromium 运行时。');
}

function executable(chromium) {
  if (fs.existsSync(chromium.executablePath())) return chromium.executablePath();
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || (process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library/Caches/ms-playwright') : path.join(os.homedir(), '.cache/ms-playwright'));
  const suffix = process.platform === 'darwin'
    ? 'chrome-headless-shell-mac-' + (process.arch === 'arm64' ? 'arm64' : 'x64') + '/chrome-headless-shell'
    : 'chrome-headless-shell-linux64/chrome-headless-shell';
  const builds = fs.readdirSync(cache).filter(x => /^chromium_headless_shell-\d+$/.test(x))
    .sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()));
  for (const build of builds) {
    const candidate = path.join(cache, build, suffix);
    if (fs.existsSync(candidate)) return candidate;
  }
  throw Error('未找到 Playwright 自带的 Chromium。');
}

function bundle() {
  const base = path.resolve(__dirname, '../wechat'), modules = new Map();
  function collect(filename) {
    if (modules.has(filename)) return;
    const code = fs.readFileSync(path.join(base, filename), 'utf8');
    const compiled = code.replace(/\brequire\(\s*(['"])(\.[^'"]+)\1\s*\)/g, (_, quote, ref) => {
      const name = path.posix.normalize(path.posix.join(path.posix.dirname(filename), ref)).replace(/\.js$/, '') + '.js';
      collect(name);
      return 'require(' + JSON.stringify(name) + ')';
    });
    modules.set(filename, compiled);
  }
  collect('game.js');
  const source = [...modules].map(([name, code]) => JSON.stringify(name) + ':function(module,exports,require){\n' + code + '\n}').join(',');
  return '(function(f){const cache={};function load(n){if(!cache[n]){const m=cache[n]={exports:{}};f[n](m,m.exports,load);}return cache[n].exports;}load("game.js");})({' + source + '});';
}

async function exercise({compiled, images, wantShots}) {
  const check = (value, why) => { if (!value) throw Error(why); };
  let now = 140000, nextPort = 41400;
  const phones = [], sockets = new Set(), packets = [], inputs = [], results = [], shots = {}, media = [];
  const framesReceived = new Set();
  function makePhone(id) {
    const iframe = document.createElement('iframe'); document.body.append(iframe);
    const w = iframe.contentWindow, events = {}, frames = [], store = new Map();
    const size = {windowWidth: 400, windowHeight: 735, pixelRatio: 1, safeArea: {top: 0, bottom: 735}};
    let display, words = [], targetRings = [], udpFault = '';
    w.Date.now = () => now;
    w.requestAnimationFrame = f => { frames.push(f); return frames.length; };
    const wx = w.wx = {
      createImage() {
        const img = new w.Image(), native = Object.getOwnPropertyDescriptor(w.HTMLImageElement.prototype, 'src');
        Object.defineProperty(img, 'src', {set(key) {native.set.call(img, images[key]); media.push(img.decode());}});
        return img;
      },
      getWindowInfo: () => size,
      getMenuButtonBoundingClientRect: () => ({bottom: 0}),
      createCanvas() {
        const canvas = w.document.createElement('canvas');
        if (!display) {
          display = canvas; w.document.body.append(canvas);
          const g = canvas.getContext('2d', {willReadFrequently: true});
          const nativeText = g.fillText.bind(g), nativeSet = g.setTransform.bind(g);
          const nativeArc = g.arc.bind(g), nativePath = g.beginPath.bind(g), nativeStroke = g.stroke.bind(g);
          let lastArc;
          g.setTransform = (...args) => { words = []; targetRings = []; return nativeSet(...args); };
          g.beginPath = () => { lastArc = null; nativePath(); };
          g.arc = (...args) => { lastArc = args; nativeArc(...args); };
          g.stroke = (...args) => {
            if (g.strokeStyle === '#006f68' && Math.abs(g.lineWidth - 1.6) < 0.01 && lastArc?.[2] === 13) targetRings.push(lastArc.slice(0, 2));
            return nativeStroke(...args);
          };
          g.fillText = (s, x, y, ...rest) => {
            const m = g.getTransform();
            words.push({s: String(s), x: (m.a * x + m.c * y + m.e) / size.pixelRatio, y: (m.b * x + m.d * y + m.f) / size.pixelRatio});
            nativeText(s, x, y, ...rest);
          };
        }
        return canvas;
      },
      getStorageSync: k => store.get(k), setStorageSync: (k, v) => store.set(k, v),
      createUDPSocket() {
        const sock = {id, port: 0, receive: null};
        return {
          onMessage: f => { sock.receive = f; }, onError: f => { sock.error = f; },
          bind(port) {
            if (udpFault) throw Error(udpFault);
            sock.port = port || nextPort++; sockets.add(sock); return sock.port;
          },
          close() { sockets.delete(sock); },
          send({address, port, message, setBroadcast}) {
            const bytes = new Uint8Array(message);
            if (bytes[0] === 123) {
              const msg = JSON.parse(new TextDecoder().decode(bytes));
              if (msg.t === 'input') {
                inputs.push(...msg.commands.map(cmd => ({from: id, ...cmd[1]})));
                if (msg.aim) inputs.push({from: id, targets: msg.aim.targets});
              }
            }
            if (address === '255.255.255.255') check(setBroadcast, '房间搜索缺少广播标记');
            for (const other of sockets) {
              if (other === sock || other.port !== port || (address !== '255.255.255.255' && address !== other.id)) continue;
              packets.push(() => {
                if (!sockets.has(other)) return;
                const target = phones.find(p => p.id === other.id);
                if (bytes[0] === 215) framesReceived.add(other.id);
                const copy = new target.window.Uint8Array(bytes.length);
                copy.set(bytes);
                other.receive({message: copy.buffer, remoteInfo: {address: id, port: sock.port}});
              });
            }
          }
        };
      }
    };
    for (const event of ['TouchStart', 'TouchMove', 'TouchEnd', 'TouchCancel', 'WindowResize', 'Show', 'Hide'])
      wx['on' + event] = fn => { events[event] = fn; };
    const ctx = {
      id, window: w, store,
      frame() { const cb = frames.shift(); check(cb, '游戏未排下一帧'); cb(); },
      text(value) { return words.findLast(v => value instanceof RegExp ? value.test(v.s) : v.s === value); },
      verify(value) { check(this.text(value), id + ' 缺少 "' + value + '"，实际为 ' + words.map(v => v.s).join(' / ')); },
      touch(event, coords) {
        const ts = coords.map(([identifier, clientX, clientY]) => ({identifier, clientX, clientY}));
        events[event]({changedTouches: ts, touches: ts});
      },
      click(value) {
        this.verify(value);
        const {x, y} = this.text(value);
        this.touch('TouchStart', [[99, x, y]]); this.touch('TouchEnd', [[99, x, y]]);
      },
      get targets() { return targetRings; },
      displayEvent(evt) { events[evt](); },
      rotate() {
        Object.assign(size, {windowWidth: 780, windowHeight: 410, pixelRatio: 2, safeArea: {top: 12, bottom: 386}});
        events.WindowResize();
      },
      fieldHasPixels() {
        const data = display.getContext('2d').getImageData(28, 120, 340, 468).data;
        const colors = new Set();
        for (let i = 0; i < data.length; i += 4 * 71) colors.add((data[i] << 16) + (data[i+1] << 8) + data[i+2]);
        return colors.size > 35;
      },
      snap(name) { if (wantShots) shots[name] = display.toDataURL('image/png').split(',')[1]; },
      cornerPixel() { return [...display.getContext('2d').getImageData(0,0,1,1).data].slice(0,3).join(); },
      fault(msg) { udpFault = msg; }
    };
    phones.push(ctx);
    w.eval(compiled);
    return ctx;
  }
  async function tick(n = 1, stepMs = 40) {
    for (let i = 0; i < n; i++) {
      now += stepMs;
      await Promise.resolve();
      const delivery = packets.splice(0);
      for (const datagram of delivery) datagram();
      phones.forEach(p => p.frame());
      await Promise.resolve();
    }
  }
  async function tap(p, text) { p.click(text); await tick(); }
  const host = makePhone('192.168.0.2');
  await tick();
  await Promise.all(media); await tick();
  host.verify('局域网联机'); host.snap('home-tech');
  const homeColor = host.cornerPixel(); await tap(host,'水墨'); host.verify('科技');
  check(host.cornerPixel() !== homeColor, '皮肤切换没有改变实际画布底色');
  host.snap('home-ink'); await tap(host,'静音'); host.verify('开声'); await tap(host,'开声');
  await tap(host,'科技'); await tap(host, '单机游玩'); host.verify('单机航线图');
  const sections = ['01–05', '06–10', '11–15', '16–20'];
  const names = ['初汐','合流','月牙湾','双扉','赤礁','折潮','潮眼','逆闸','三叉汊','归海','破塘','借潮渡口','断流夺印','双塘合汊','潮汐三标','逆水护印','换闸接力','双岸守烽','截潮回舟','百川归印'];
  for (let i = 0; i < 20; i++) {
    if (i % 5 === 0) await tap(host, sections[Math.floor(i / 5)]);
    const id = String(i + 1).padStart(2, '0') + '  ' + names[i];
    await tap(host, id); host.verify(names[i]); host.verify('开始引流');
    await tap(host, '开始引流'); await tick(2);
    host.verify('暂停'); check(host.fieldHasPixels(), id + ' 战场未产生可见场景');
    if (i === 1) {
      host.touch('TouchStart', [[1, 85, 410], [2, 317, 355]]); await tick();
      check(host.targets.length === 2, '双指未绘制两个引流点');
      host.touch('TouchMove', [[1, 112, 442]]); await tick();
      check(host.targets.some(p => Math.abs(p[0] - 92) <= 5 && Math.abs(p[1] - 331) <= 5), '拖动未更新世界坐标');
      host.touch('TouchCancel', [[2, 317, 355]]); await tick();
      check(host.targets.length === 1, '取消一指后引流点计数错误');
      host.touch('TouchEnd', [[1, 112, 442]]);
      host.displayEvent('Hide'); await tick(4); host.displayEvent('Show'); await tick();
      host.verify('已暂停'); await tap(host, '继续对局');
    }
    await tap(host, '暂停'); host.verify('已暂停');
    if (i === 19) { await tap(host, '重新开始'); host.verify('开始引流'); }
    await tap(host, '返回关卡'); host.verify('单机航线图');
  }
  await tap(host, sections[0]); await tap(host, '01  初汐'); await tap(host, '开始引流');
  for (const [x, y] of [[89, 319], [245, 142]]) {
    host.touch('TouchStart', [[7, 20 + x, 111 + y]]);
    host.touch('TouchEnd', [[7, 20 + x, 111 + y]]);
    for (let n = 0; n < 100; n++) {
      await tick(3);
      if (host.text('海域已突破') || (x === 89 && host.text(/点亮潮泵 1/))) break;
    }
  }
  host.verify('海域已突破');
  check(host.store.get('inktide.solo.times')?.[0] > 0, '通关成绩未写入微信存储');
  await tap(host, '下一关'); host.verify('02  合流'); await tap(host, '返回关卡');
  host.verify('01  初汐  ✓');
  await tap(host, '经典模式 · 双泵回廊'); await tap(host, '开始引流');
  await tap(host, '返回'); host.verify('已暂停'); await tap(host, '返回关卡');
  await tap(host, '返回'); host.verify('墨潮实验室');
  results.push('20 个关卡与经典模式均经过 game.js 载入、真实 Canvas 绘制、开始、暂停、返回；双指拖移、取消、前后台、重开、首关通关存档与下一关通过。');
  host.rotate(); await tick(); host.verify('局域网联机');
  await tap(host, '局域网联机'); await tap(host, '创建房间'); await tick();
  host.verify('至少需要 2 人'); await tap(host, '至少需要 2 人'); host.verify('1/4 人已加入');
  const guests = ['192.168.0.3','192.168.0.4','192.168.0.5'].map(makePhone);
  await tick();
  guests.forEach(p => p.click('局域网联机')); await tick();
  for (const size of [2, 3, 4]) {
    const joined = guests.slice(0, size - 1), group = [host, ...joined];
    if (size > 2) { await tap(host, '创建房间'); await tick(); }
    joined.forEach(p => p.click('搜索房间')); await tick(7);
    joined.forEach(p => p.verify(/的房间$/));
    joined.forEach(p => p.click(/的房间$/)); await tick(8);
    group.forEach(p => p.verify(size + '/4 人已加入'));
    if (size === 4) {
      await tap(joined[0],'水墨'); joined[0].verify('科技'); joined[0].snap('room-ink');
    }
    framesReceived.clear();
    await tap(host, '开始对战');
    const seenTwo = new Set(), seenOne = new Set(), started = new Map();
    const startTime = now;
    for (let i = 0; i < 84 && started.size < size; i++) {
      for (const p of group) {
        if (p.text('倒数 2 秒')) seenTwo.add(p.id);
        if (p.text('倒数 1 秒')) {
          check(seenTwo.has(p.id), p.id + ' 未经历 2 秒倒数');
          seenOne.add(p.id);
        }
        if (p.text('单指引流  ·  双指分流') && !started.has(p.id)) {
          check(seenOne.has(p.id), p.id + ' 未经历完整倒数');
          check(now - startTime >= 1960, p.id + ' 提前开战');
          started.set(p.id, now);
        }
      }
      await tick();
    }
    check(started.size === size, size + ' 人倒数后尚有设备未开局');
    check(Math.max(...started.values()) - Math.min(...started.values()) <= 160, size + ' 人开战时差过大');
    await tick(8);
    group.forEach(p => p.verify('切换闸门'));
    check(joined.every(p => framesReceived.has(p.id)), size + ' 人局访客缺少 UDP 战场分片');
    if (size === 2) {
      await tap(joined[0], '返回'); await tap(joined[0], '离开房间'); await tick(10);
      host.verify('对战结算'); host.verify('第 1 名'); host.verify(/本局同化.*占泵/); host.snap('results-tech');
      await tap(host,'返回房间'); host.verify('1/4 人已加入'); await tap(host,'返回');
    } else if (size === 3) {
      for(let i=0;i<160&&!host.text('对战结算');i++) await tick(5,160);
      await tick(6);
      group.forEach(p=>{ p.verify('对战结算'); p.verify(/本局同化.*占泵/); });
      host.verify('再来一局'); await tap(host,'再来一局'); await tick(8);
      group.forEach(p=>p.verify('倒数 2 秒')); await tick(60);
      group.forEach(p=>p.verify('切换闸门'));
      await tap(host, '返回'); await tap(host, '离开房间'); await tick(5);
      joined.forEach(p => p.verify('房主已关闭房间'));
    } else {
      joined[0].snap('battle-ink'); host.snap('battle-tech-wide');
      await tap(joined[0],'科技'); joined[0].verify('切换闸门'); joined[0].snap('battle-tech');
    }
  }
  const lead = guests[0];
  lead.touch('TouchStart', [[1, 98, 300], [2, 310, 443]]); await tick(4);
  lead.touch('TouchMove', [[1, 125, 326]]); await tick(3);
  lead.touch('TouchEnd', [[2, 310, 443]]); await tick(3);
  lead.touch('TouchEnd', [[1, 125, 326]]);
  check(inputs.some(c => c.from === lead.id && c.targets?.length === 2), '访客的双指没有生成双目标 UDP 指令');
  check(inputs.some(c => c.from === lead.id && c.targets?.length === 1), '访客的单指没有生成目标 UDP 指令');
  await tap(lead, '切换闸门'); await tick(8);
  check(inputs.some(c => c.from === lead.id && c.gate), '访客切闸没有发送 UDP 指令');
  await tap(host, '返回'); host.verify('离开对局'); await tap(host, '继续对战');
  await tap(host, '返回'); await tap(host, '离开房间'); await tick(5);
  for (const p of guests) { p.verify('房主已关闭房间'); p.verify('创建房间'); }
  results.push('四个隔离的微信入口通过异步 UDP 模拟完成并发入房、2/3/4 人逐端完整同步倒数后开局、分片渲染、单/双指、切闸、房主离场；双主题切换、横屏安全区、战绩与三人完整比赛后原房重赛通过。');
  lead.fault('QA 无法绑定端口'); await tap(lead, '创建房间'); await tick(3);
  lead.verify('QA 无法绑定端口');
  await tap(lead, '返回'); lead.fault(''); await tap(lead, '创建房间'); await tick(4);
  lead.verify('1/4 人已加入'); await tap(lead, '返回');
  results.push('微信 UDP 端口绑定失败通过可见提示反馈；离开并重试能够重新建房。');
  return {results,shots};
}

(async () => {
  const chromium = automationRuntime(), browser = await chromium.launch({executablePath: executable(chromium), headless: true});
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<!doctype html><title>微信入口测试</title>');
    const folder = process.env.INK_QA_WECHAT_SHOTS;
    const images = {};
    for (const key of ['ink-tide','ink-scroll','ink-river']) {
      const bytes = fs.readFileSync(path.join(__dirname, '../web/assets', key+'.webp'));
      images['assets/'+key+'.webp'] = 'data:image/webp;base64,' + bytes.toString('base64');
    }
    const {results,shots} = await page.evaluate(exercise, {compiled: bundle(), images, wantShots: !!folder});
    for (const message of results) console.log('PASS', message);
    if (folder) {
      fs.mkdirSync(folder,{recursive:true});
      for (const [name,bytes] of Object.entries(shots)) fs.writeFileSync(path.join(folder,name+'.png'),Buffer.from(bytes,'base64'));
    }
    if (errors.length) throw Error(errors.join('\n'));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
