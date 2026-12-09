(() => {
  'use strict';
  const { LEVELS, WORLD, createBattle } = simulation;
  const el = (id) => document.getElementById(id);
  const htmlIcon = (id) => '<svg aria-hidden="true"><use href="#icon-' + id + '"/></svg>';
  const setIcon = (node, id) => node.querySelector('use').setAttribute('href', '#icon-' + id);
  const setText = (id, value) => {
    const n = el(id);
    if (n.textContent !== String(value)) n.textContent = value;
  };
  const serial = (n) => String(n + 1).padStart(2, '0');
  const clock = (t) =>
    Math.floor(t / 60)
      .toString()
      .padStart(2, '0') +
    ':' +
    (t % 60).toString().padStart(2, '0');
  const seconds = (t) => t.toFixed(1) + ' 秒';
  const storageKey = 'inktide.campaign.v1';
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {}
  const best = LEVELS.map((_, i) =>
    Number.isFinite(saved.best?.[i]) && saved.best[i] > 0 ? saved.best[i] : 0
  );
  let sound = saved.sound !== false;
  let skin = saved.skin === 'ink' ? 'ink' : 'tech';
  const store = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ best, sound, skin }));
      return true;
    } catch {
      return false;
    }
  };
  const audio = createTideAudio();
  audio.setEnabled(sound);
  const field = el('arena'),
    home = el('home'),
    mission = el('mission'),
    overlay = el('overlay');
  const riverImage = el('inkRiver');
  const renderers = {};
  const stepSeconds = 1 / 30;
  const quality = { tech: 0, ink: 0 };
  let viewport,
    pendingMove = false,
    nextHud = 0;
  let refreshMs = Infinity,
    sampleStart = 0,
    samples = 0,
    lateFrames = 0,
    stableWindows = 0;
  riverImage.addEventListener('load', () => {
    if (skin === 'ink') refreshArena();
  });
  let activeWorld = WORLD;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fingers = new Map();
  let mouseAnchor = null,
    hasTarget = false,
    mode = 'home',
    panel = '',
    stage = 0,
    battle = null;
  let raf = 0,
    lastTime = null,
    accumulator = 0,
    artTime = 0,
    lastReadyPaint = -Infinity;
  let focusReturn = null,
    homeScroll = 0,
    soundStop = 0,
    pumpMark = '',
    lastCounts = '',
    lastGate = '';
  let noticeUntil = 0,
    reinforcementSeen = false,
    iceSeen = false,
    fullAttempted = false;
  function orientation() {
    const rotated = window.innerWidth > window.innerHeight;
    mission.classList.toggle('landscape', rotated);
    return rotated;
  }
  function fullGeometry() {
    const rotated = orientation(),
      short = Math.min(innerWidth, innerHeight),
      long = Math.max(innerWidth, innerHeight);
    const height = Math.round((360 * long) / short);
    const hud = el('fieldName').closest('.flight-hud').getBoundingClientRect().height;
    const foot = el('launch').closest('.flight-bottom').getBoundingClientRect().height;
    return {
      width: 360,
      height,
      insetTop: rotated ? 16 : Math.ceil((Math.max(hud, 66) * 360) / short),
      insetBottom: rotated ? 16 : Math.ceil((Math.max(foot, 52) * 360) / short),
    };
  }
  function fullscreen() {
    const root = document.documentElement;
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    const fn = root.requestFullscreen || root.webkitRequestFullscreen;
    if (fn)
      try {
        Promise.resolve(fn.call(root)).catch(() => {});
      } catch {}
  }
  function touchFullscreen() {
    if (!fullAttempted && matchMedia('(pointer:coarse)').matches) {
      fullAttempted = true;
      fullscreen();
    }
  }
  function pulse(ms) {
    if (!reduced.matches && navigator.vibrate) navigator.vibrate(ms);
  }
  function notice(text) {
    setText('notice', text);
    el('notice').hidden = false;
    noticeUntil = artTime + 1.5;
  }
  const completed = () => best.filter(Boolean).length;
  const suggested = () => {
    const i = best.findIndex((t) => !t);
    return i < 0 ? 0 : i;
  };

  const thumbnails = [];
  LEVELS.forEach((level, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-card';
    btn.setAttribute('aria-label', '第 ' + serial(i) + ' 关 ' + level.name);
    btn.innerHTML =
      '<canvas aria-hidden="true"></canvas><span class="card-top"><span class="card-no">' +
      serial(i) +
      '</span><span class="card-state"></span></span><span class="card-name">' +
      level.name +
      '</span>';
    btn.onclick = () => openStage(i);
    if (level.kind === 'trial') {
      const desc = document.createElement('span');
      desc.className = 'card-desc';
      desc.textContent = level.objective;
      btn.append(desc);
    }
    el(level.kind === 'trial' ? 'trialList' : 'levelList').append(btn);
    thumbnails.push(btn.querySelector('canvas'));
    el('segments').append(document.createElement('i'));
  });
  function charts() {
    if (mode !== 'home') return;
    const drawChart = skin === 'ink' ? drawInkWashChart : drawTideChart;
    thumbnails.forEach((canvas, i) => drawChart(canvas, LEVELS[i], i));
  }
  const sizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (mode === 'home') charts();
          else if (battle && !document.hidden) {
            readViewport();
            refreshArena();
          }
        })
      : null;
  sizeObserver?.observe(el('trialList'));
  sizeObserver?.observe(el('levelList'));
  document.querySelector('.campaign-archive').addEventListener('toggle', charts);
  sizeObserver?.observe(field);

  function homeInfo() {
    const next = suggested(),
      done = completed();
    setText('completedCount', String(done).padStart(2, '0'));
    thumbnails.forEach((canvas, i) => {
      const btn = canvas.parentElement;
      btn.classList.toggle('current', i === next);
      const state = btn.querySelector('.card-state');
      state.classList.toggle('done', !!best[i]);
      state.innerHTML = htmlIcon(best[i] ? 'check' : 'chev');
      btn.title = LEVELS[i].objective + (best[i] ? ' · 最快 ' + seconds(best[i]) : '');
      el('segments').children[i].classList.toggle('on', !!best[i]);
    });
    charts();
  }
  function updateSoundButton() {
    const text = sound ? '关闭声音' : '开启声音';
    el('sound').setAttribute('aria-label', text);
    el('sound').title = text;
    el('sound').setAttribute('aria-pressed', String(sound));
    setIcon(el('sound'), sound ? 'speaker' : 'mute');
  }
  function applySkin() {
    const isInk = skin === 'ink';
    document.documentElement.dataset.skin = skin;
    document.querySelector('meta[name="theme-color"]').content = isInk ? '#e9dfcb' : '#090f14';
    document.querySelector('meta[name="color-scheme"]').content = isInk ? 'light' : 'dark';
    const label = isInk ? '切换为深海科技' : '切换为古风水墨';
    for (const button of [el('skin'), el('atlasSkin')]) {
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', String(isInk));
      button.title = label;
    }
    thumbnails.forEach((canvas) => {
      delete canvas.dataset.drawn;
    });
  }
  function setPresentationSkin(next) {
    if (skin === next || !['tech','ink'].includes(next)) return;
    skin = next;
    applySkin();
    store();
    resetSampling();
    if (mode === 'home') charts();
    else paintArena();
  }

  function toggleSkin() { setPresentationSkin(skin === 'ink' ? 'tech' : 'ink'); }

  // Browsers may omit a click for a third finger while two fingers steer the ink.
  function allowSecondaryTap(button, action) {
    let armed = null,
      handledPointer = null;
    button.addEventListener('pointerdown', (event) => {
      handledPointer = null;
      if (!event.isPrimary && event.pointerType === 'touch') armed = event.pointerId;
    });
    button.addEventListener('pointercancel', () => {
      armed = null;
    });
    button.addEventListener('pointerup', (event) => {
      if (event.pointerId !== armed) return;
      armed = null;
      const r = button.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        return;
      handledPointer = event.pointerId;
      action();
    });
    button.addEventListener('click', (event) => {
      if (
        handledPointer !== null &&
        event.detail > 0 &&
        (event.pointerId == null || event.pointerId === handledPointer)
      )
        return;
      action();
    });
  }
  function activateAudio() {
    clearTimeout(soundStop);
    audio.unlock();
    audio.setActive(true);
  }
  function stopAudio() {
    clearTimeout(soundStop);
    audio.setActive(false);
  }
  function playAndFade(cue, ms) {
    audio.cue(cue);
    clearTimeout(soundStop);
    soundStop = setTimeout(stopAudio, ms);
  }
  function setPresentationSound(next) {
    if (sound === !!next) return;
    sound = !!next;
    audio.setEnabled(sound);
    if (sound) {
      audio.unlock();
      if (mode === 'play' && !panel) audio.setActive(true);
    }
    store();
    updateSoundButton();
  }
  function toggleSound() { setPresentationSound(!sound); }

  window.InkTidePresentation = { audio, setSkin: setPresentationSkin, setSound: setPresentationSound, get skin() { return skin; }, get sound() { return sound; } };
  function clearInput() {
    if (pendingMove && battle) syncPointers();
    const ids = Array.from(fingers.keys());
    fingers.clear();
    mouseAnchor = null;
    ids.forEach((id) => {
      if (field.hasPointerCapture?.(id)) field.releasePointerCapture(id);
    });
    if (battle?.targets.length > 1) battle.setTargets([]);
  }
  function cancelFrame() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastTime = null;
  }
  function requestFrame() {
    if (panel || document.hidden) return;
    if (!raf && !document.hidden && (mode === 'play' || mode === 'ready'))
      raf = requestAnimationFrame(frame);
  }
  function readViewport() {
    const rect = field.getBoundingClientRect();
    const rotated = mission.classList.contains('landscape');
    viewport = {
      rect,
      rotated,
      width: rotated ? rect.height : rect.width,
      height: rotated ? rect.width : rect.height,
    };
  }
  function refreshArena() {
    if (mode === 'play' && !panel) requestFrame();
    else paintArena();
  }
  function paintArena() {
    if (!battle || mission.hidden || !viewport) return;
    if (!renderers[skin]) {
      renderers[skin] =
        skin === 'ink'
          ? createInkWashRenderer(field, WORLD, riverImage)
          : createArenaRenderer(field, WORLD);
    }
    renderers[skin].render(battle, {
      time: artTime,
      alpha:
        mode === 'play' && battle.winner === null
          ? Math.max(0, Math.min(1, accumulator / stepSeconds))
          : 1,
      quality: quality[skin],
      width: viewport.width,
      height: viewport.height,
      rotated: viewport.rotated,
      levelIndex: stage,
      hasTarget,
      pulling: fingers.size > 0,
      reducedMotion: reduced.matches,
    });
  }
  function paintHUD() {
    const time = Math.ceil(battle.remaining);
    setText('time', clock(time));
    el('time').parentElement.classList.toggle('urgent', time <= 12);
    const counts = battle.counts.join('/');
    if (counts !== lastCounts) {
      setText('own', battle.counts[0]);
      setText('rival', battle.counts[1]);
      const share = battle.counts[0] / (battle.counts[0] + battle.counts[1] || 1);
      el('popFill').style.transform = 'scaleX(' + share.toFixed(4) + ')';
      lastCounts = counts;
    }
    if (mode !== 'ready') {
      setText('objectiveText', battle.objectiveText);
      el('goalFill').style.transform = 'scaleX(' + battle.objectiveProgress.toFixed(3) + ')';
      const marked = battle.pumps.map((p) => Number(p.done || p.owner === 0)).join('');
      if (
        pumpMark &&
        marked !== pumpMark &&
        [...marked].some((v, i) => v === '1' && pumpMark[i] !== '1') &&
        battle.winner === null
      ) {
        audio.cue('pump');
        pulse(10);
      }
      pumpMark = marked;
      if (battle.crystal?.taken && !iceSeen) {
        iceSeen = true;
        audio.cue('pump');
        notice('凝潮 · 3 秒');
      }
      if (battle.reinforcement?.started && !reinforcementSeen) {
        reinforcementSeen = true;
        notice('敌潮增援');
      }
      if (noticeUntil && artTime >= noticeUntil) {
        el('notice').hidden = true;
        noticeUntil = 0;
      }
    }
    if (battle.gates.length || battle.trial?.action) {
      const n = Math.ceil(battle.gateCooldown);
      const label = n ? n + ' 秒' : battle.trial?.actionLabel || '切闸';
      const disabled = n > 0 || !!battle.trial?.actionDisabled;
      const key = label + disabled;
      if (key !== lastGate) {
        const button = el('gate');
        button.disabled = disabled;
        button.querySelector('span').textContent = label;
        button.title = label;
        button.setAttribute('aria-label', label);
        lastGate = key;
      }
    }
  }
  function renderPhase() {
    const ready = mode === 'ready';
    el('launch').hidden = !ready;
    el('progressBlock').hidden = ready;
    el('gate').hidden = ready || (!battle.gates.length && !battle.trial?.action);
    el('trialBrief').hidden = !ready || !battle.trial;
    if (battle.trial) setText('trialBrief', battle.level.brief);
    el('objTitle').hidden = !ready;
    el('objectiveText').hidden = ready;
    el('pause').setAttribute('aria-label', ready ? '关卡菜单' : '暂停');
    el('pause').title = ready ? '关卡菜单' : '暂停';
    document.body.classList.toggle('playing', !ready);
    lastCounts = '';
    lastGate = '';
    paintHUD();
  }
  function openStage(i) {
    if (mode === 'home') homeScroll = scrollY;
    stopAudio();
    closePanel(false);
    cancelFrame();
    clearInput();
    stage = i;
    mode = 'ready';
    hasTarget = false;
    accumulator = 0;
    artTime = 0;
    lastReadyPaint = -Infinity;
    pumpMark = '';
    reinforcementSeen = false;
    iceSeen = false;
    noticeUntil = 0;
    el('notice').hidden = true;
    const level = LEVELS[i];
    home.hidden = true;
    mission.hidden = false;
    document.body.classList.add('mission-on');
    window.scrollTo(0, 0);
    const geometry = fullGeometry();
    battle = createBattle(68111 + i * 6791, i, geometry);
    activeWorld = battle.world;
    readViewport();
    nextHud = 0;
    resetSampling();
    el('gesture').style.display = 'none';
    setText('fieldSerial', serial(i));
    setText('fieldName', level.name);
    setText('objTitle', level.objective);
    setIcon(
      document.querySelector('.obj-glyph'),
      level.kind === 'convert' ? 'split' : level.kind === 'hold' ? 'pump' : 'target'
    );
    drawGesture();
    renderPhase();
    paintArena();
    requestFrame();
  }
  function drawGesture() {
    const svg = el('gesture');
    svg.replaceChildren();
    svg.style.display = 'none';
    if (stage > 1 || best[stage]) return;
    svg.style.display = 'block';
    svg.setAttribute('viewBox', '0 0 ' + activeWorld.width + ' ' + activeWorld.height);
    const level = battle.level,
      start = level.spawns[0],
      center = level.walls[0];
    const ends =
      stage === 0
        ? [battle.pumps[0]]
        : [
            { x: center.x - 24, y: center.y + center.h * 0.55 },
            { x: center.x + center.w + 24, y: center.y + center.h * 0.55 },
          ];
    ends.forEach((end) => {
      const d =
        'M ' +
        start.x +
        ' ' +
        start.y +
        ' Q ' +
        (start.x + (end.x - start.x) * 0.25) +
        ' ' +
        (start.y + (end.y - start.y) * 0.65) +
        ' ' +
        end.x +
        ' ' +
        end.y;
      const animated = reduced.matches
        ? ''
        : '<animateMotion dur="2.6s" repeatCount="indefinite" keyPoints="0;0.88;0.88" keyTimes="0;0.76;1" calcMode="linear" path="' +
          d +
          '"/>';
      const staticPos = reduced.matches
        ? ' transform="translate(' + (start.x + end.x) / 2 + ' ' + (start.y + end.y) / 2 + ')"'
        : '';
      svg.insertAdjacentHTML(
        'beforeend',
        '<path d="' +
          d +
          '" fill="none" stroke="#d9f4ce" stroke-opacity=".58" stroke-width="1.2" stroke-dasharray="2 6"/>' +
          '<g' +
          staticPos +
          ' opacity=".9">' +
          animated +
          '<circle r="7" fill="#0b272e" stroke="#f1f6db" stroke-width="1.2"/><circle r="2.1" fill="#e1f4d0"/>' +
          '<path d="M 0 0 c 0 -2 3 -2 3 0 l 0 4 2 -2 4 1 2 4 -3 6 -6 -1 -5 -5 c -1 -2 1 -3 3 -1 z" fill="#edf5df" stroke="#123637" stroke-width="1"/></g>'
      );
    });
  }
  function startRound() {
    if (mode !== 'ready' || panel) return;
    activateAudio();
    audio.cue('start');
    mode = 'play';
    lastTime = null;
    accumulator = 0;
    renderPhase();
    requestFrame();
  }
  function toAtlas() {
    stopAudio();
    closePanel(false);
    cancelFrame();
    clearInput();
    mode = 'home';
    battle = null;
    mission.hidden = true;
    home.hidden = false;
    document.body.classList.remove('mission-on', 'playing');
    homeInfo();
    window.scrollTo(0, homeScroll);
  }
  function finish() {
    clearInput();
    cancelFrame();
    mode = 'end';
    const win = battle.winner === 0,
      previous = best[stage];
    let persisted = true;
    const elapsed = Math.max(0.1, Math.round(battle.elapsed * 10) / 10);
    if (win) {
      best[stage] = previous ? Math.min(previous, elapsed) : elapsed;
      persisted = store();
    }
    playAndFade(win ? 'win' : 'lose', 1350);
    const allDone = completed() === LEVELS.length;
    const timeStat =
      '<div class="stats"><div><small>本次用时</small><b>' +
      seconds(elapsed) +
      '</b></div><div><small>最快通关</small><b>' +
      (best[stage] ? seconds(best[stage]) : '—') +
      '</b></div></div>';
    const title = win
      ? allDone && !previous
        ? '全海域已通关'
        : '海域已突破'
      : battle.remaining === 0
        ? '潮汐已退'
        : battle.trial?.failureTitle || '青潮已耗尽';
    const message = win ? LEVELS[stage].name + ' · ' + battle.objectiveText : battle.objectiveText;
    const actions = [];
    if (win && !allDone) {
      const next = stage + 1 < LEVELS.length && !best[stage + 1] ? stage + 1 : suggested();
      actions.push(['前往第 ' + serial(next) + ' 关', () => openStage(next), 'primary']);
    } else if (win) actions.push(['查看航线图', toAtlas, 'primary']);
    else actions.push(['重新挑战', restart, 'primary']);
    if (win) actions.push(['再试一次', restart, 'secondary']);
    if (!win || !allDone) actions.push(['返回航线图', toAtlas, 'text-btn']);
    showPanel(
      'result',
      '',
      title,
      '<p>' +
        message +
        '</p>' +
        timeStat +
        (!persisted ? '<p>当前浏览器仅在本次打开期间保留成绩。</p>' : ''),
      actions,
      win ? 'flag' : 'wave'
    );
    el('emblem').classList.toggle('failure', !win);
  }
  function resetSampling() {
    sampleStart = 0;
    samples = lateFrames = stableWindows = 0;
  }
  function trackFrame(now, interval, workMs) {
    if (!sampleStart) sampleStart = now;
    if (interval <= 0) return;
    const budget = Math.max(1000 / 60, Math.min(refreshMs, 1000 / 30));
    const workBudget = Math.min(budget, Math.max(1000 / 120, interval));
    samples++;
    if (interval > budget * 1.43 || workMs > workBudget * 0.8) lateFrames++;
    if (now - sampleStart < 1000) return;
    // Sustained misses lower only the pixel workload. A longer recovery window
    // prevents intermittent stalls from repeatedly rebuilding the drawing surfaces.
    if (samples >= 3 && lateFrames > samples * 0.22) {
      quality[skin] = Math.min(2, quality[skin] + 1);
      stableWindows = 0;
    } else if (samples >= 20 && lateFrames <= samples * 0.03) {
      if (++stableWindows >= 12) {
        quality[skin] = Math.max(0, quality[skin] - 1);
        stableWindows = 0;
      }
    } else {
      stableWindows = 0;
    }
    sampleStart = now;
    samples = lateFrames = 0;
  }
  function frame(now) {
    raf = 0;
    if (panel || document.hidden || (mode !== 'ready' && mode !== 'play')) return;
    const interval = lastTime === null ? 0 : Math.max(0, now - lastTime);
    lastTime = now;
    if (interval >= 7 && interval < 38) refreshMs = Math.min(refreshMs, interval);
    const dt = Math.min(0.12, interval / 1000);
    artTime += dt;
    if (mode === 'ready') {
      if (now - lastReadyPaint >= 1000 / 15 - 0.5) {
        paintArena();
        lastReadyPaint = now;
      }
    } else {
      const start = performance.now();
      if (pendingMove) syncPointers();
      accumulator += dt;
      while (accumulator + 1e-9 >= stepSeconds && battle.winner === null) {
        battle.step(stepSeconds);
        accumulator -= stepSeconds;
      }
      // Use every display callback. Interpolation lets intermediate frames show
      // distinct particle positions while victory and movement keep their fixed tick.
      paintArena();
      if (now >= nextHud || battle.winner !== null) {
        paintHUD();
        nextHud = now + 100;
      }
      trackFrame(now, interval, performance.now() - start);
      if (battle.winner !== null) {
        el('gesture').style.display = 'none';
        finish();
        return;
      }
    }
    requestFrame();
  }
  function restart() {
    openStage(stage);
    startRound();
  }
  function closePanel(restore = true) {
    if (!panel) return;
    panel = '';
    overlay.hidden = true;
    el('shell').removeAttribute('inert');
    document.body.style.overflow = '';
    if (restore && focusReturn?.isConnected) focusReturn.focus({ preventScroll: true });
    focusReturn = null;
    lastTime = null;
  }
  function showPanel(type, kicker, title, body, buttons, icon) {
    if (!panel) focusReturn = document.activeElement;
    panel = type;
    cancelFrame();
    overlay.hidden = false;
    el('shell').setAttribute('inert', '');
    document.body.style.overflow = 'hidden';
    el('dialogClose').hidden = type === 'result';
    el('emblem').classList.remove('failure');
    setIcon(el('emblem'), icon);
    el('dialogKicker').hidden = !kicker;
    setText('dialogKicker', kicker);
    setText('dialogTitle', title);
    el('dialogBody').innerHTML = body;
    const actions = el('dialogActions');
    actions.replaceChildren();
    buttons.forEach(([label, action, cls]) => {
      const b = document.createElement('button');
      b.className = cls;
      b.textContent = label;
      b.onclick = action;
      actions.append(b);
    });
    actions.firstElementChild?.focus({ preventScroll: true });
  }
  function resume() {
    closePanel();
    if (mode === 'play') {
      activateAudio();
      resetSampling();
    }
    requestFrame();
  }
  function pauseRound(fromBackground = false) {
    if (panel || (mode !== 'play' && mode !== 'ready')) return;
    clearInput();
    if (fromBackground) stopAudio();
    else playAndFade('pause', 360);
    const playing = mode === 'play';
    showPanel(
      'pause',
      '第 ' + serial(stage) + ' 关 · ' + LEVELS[stage].name,
      playing ? '已暂停' : '关卡菜单',
      battle.trial ? '<p>' + battle.level.brief + '</p>' : '',
      [
        [playing ? '继续引流' : '返回关卡', resume, 'primary'],
        ['海域航线图', toAtlas, 'secondary'],
        ...(playing ? [['重新挑战', restart, 'secondary']] : []),
        ['玩法与设置', guide, 'text-btn'],
      ],
      'pause'
    );
  }
  let guideFrom = '';
  function guide() {
    guideFrom = panel === 'pause' ? 'pause' : '';
    if (mode === 'play') {
      clearInput();
      stopAudio();
    }
    const rows = [
      ['target', '引流', '点按或拖动水面，青潮会绕开暗礁游向指尖。'],
      [
        'split',
        '分兵',
        '双指分两路，从两侧包夹敌潮。' +
          (matchMedia('(pointer:fine)').matches ? ' 鼠标可用 Shift + 点击。' : ''),
      ],
      ['pump', '潮泵', '聚拢青潮即可占泵增殖。金环是当前目标。'],
      ['gate', '切闸', '一闸开、一闸闭，重新选择通路。'],
      ['ice', '凝潮', '青潮触到冰晶，可定住敌潮 3 秒。'],
    ];
    const body = rows
      .map(
        ([icon, name, desc]) =>
          '<div class="manual-row">' +
          htmlIcon(icon) +
          '<div><b>' +
          name +
          '</b><p>' +
          desc +
          '</p></div></div>'
      )
      .join('');
    const buttons = [
      ['返回', exitGuide, 'primary'],
      [
        sound ? '声音 · 开启' : '声音 · 关闭',
        () => {
          toggleSound();
          el('dialogActions').children[1].textContent = sound ? '声音 · 开启' : '声音 · 关闭';
        },
        'secondary',
      ],
    ];
    buttons.push([
      skin === 'ink' ? '画风 · 古风水墨' : '画风 · 深海科技',
      () => {
        toggleSkin();
        el('dialogActions').children[2].textContent =
          skin === 'ink' ? '画风 · 古风水墨' : '画风 · 深海科技';
      },
      'secondary',
    ]);
    if (document.fullscreenEnabled || document.webkitFullscreenEnabled)
      buttons.push([
        '切换全屏',
        () => {
          if (document.fullscreenElement || document.webkitFullscreenElement) {
            const fn = document.exitFullscreen || document.webkitExitFullscreen;
            Promise.resolve(fn.call(document)).catch(() => {});
          } else fullscreen();
        },
        'text-btn',
      ]);
    showPanel('guide', '', '玩法与设置', body, buttons, 'book');
  }
  function exitGuide() {
    const origin = guideFrom;
    closePanel();
    if (origin === 'pause') {
      pauseRound();
      return;
    }
    if (mode === 'play') activateAudio();
    requestFrame();
  }
  function toggleGate() {
    if (mode === 'play' && !panel && battle.toggleGate()) {
      pulse(14);
      audio.cue('gate');
      paintHUD();
      requestFrame();
    }
  }
  function pointAt(event) {
    const r = viewport.rect;
    const u = (event.clientX - r.left) / r.width,
      v = (event.clientY - r.top) / r.height;
    return viewport.rotated
      ? { x: v * activeWorld.width, y: (1 - u) * activeWorld.height }
      : { x: u * activeWorld.width, y: v * activeWorld.height };
  }
  function syncPointers() {
    pendingMove = false;
    const points = Array.from(fingers.values());
    if (mouseAnchor) points.unshift(mouseAnchor);
    if (points.length) {
      battle.setTargets(points);
      if (!hasTarget) el('gesture').style.display = 'none';
      hasTarget = true;
    }
  }
  field.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || panel || fingers.size >= 5) return;
    if (mode === 'ready') startRound();
    if (mode !== 'play') return;
    event.preventDefault();
    mouseAnchor = event.pointerType === 'mouse' && event.shiftKey ? { ...battle.target } : null;
    fingers.set(event.pointerId, pointAt(event));
    field.setPointerCapture(event.pointerId);
    syncPointers();
    audio.cue(battle.targets.length > 1 ? 'split' : 'target');
    requestFrame();
  });
  field.addEventListener('pointermove', (event) => {
    if (mode !== 'play' || panel || !fingers.has(event.pointerId)) return;
    fingers.set(event.pointerId, pointAt(event));
    pendingMove = true;
  });
  function release(event) {
    if (!fingers.has(event.pointerId)) return;
    if (event.type === 'pointerup') {
      if (fingers.size === 1) touchFullscreen();
      fingers.set(event.pointerId, pointAt(event));
      syncPointers();
    }
    fingers.delete(event.pointerId);
    if (fingers.size) syncPointers();
    if (!fingers.size) pendingMove = false;
    if (event.type === 'pointercancel' && !fingers.size) {
      mouseAnchor = null;
      battle.setTargets([]);
    }
    requestFrame();
  }
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) =>
    field.addEventListener(type, release)
  );
  field.addEventListener('contextmenu', (e) => e.preventDefault());
  function dismiss() {
    if (panel === 'pause') resume();
    else if (panel === 'guide') exitGuide();
  }
  el('dialogClose').onclick = dismiss;
  el('launch').onclick = () => {
    touchFullscreen();
    startRound();
  };
  el('missionAtlas').onclick = () => {
    if (mode === 'play') pauseRound();
    else toAtlas();
  };
  el('brand').onclick = () => {
    if (mode === 'play') pauseRound();
    else if (mode === 'ready') toAtlas();
    else window.scrollTo(0, 0);
  };
  el('guideOpen').onclick = guide;
  el('sound').onclick = toggleSound;
  allowSecondaryTap(el('skin'), toggleSkin);
  el('atlasSkin').onclick = toggleSkin;
  allowSecondaryTap(el('gate'), toggleGate);
  el('pause').onclick = () => pauseRound();
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (panel) dismiss();
      else pauseRound();
      return;
    }
    if (panel && e.key === 'Tab') {
      const list = [...overlay.querySelectorAll('button')].filter((b) => !b.hidden),
        first = list[0],
        last = list.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
      if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    if (panel || mode !== 'play') return;
    if (e.code === 'KeyE' && !e.repeat) {
      e.preventDefault();
      toggleGate();
    }
    const vector = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (vector) {
      e.preventDefault();
      el('gesture').style.display = 'none';
      const p = battle.target;
      const [dx, dy] = mission.classList.contains('landscape') ? [vector[1], -vector[0]] : vector;
      battle.setTarget(p.x + dx * 12, p.y + dy * 12);
      hasTarget = true;
      requestFrame();
    }
  });
  function sleepPage() {
    stopAudio();
    if (mode === 'play' && !panel) pauseRound(true);
    clearInput();
    cancelFrame();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) sleepPage();
    else requestFrame();
  });
  window.addEventListener('pagehide', sleepPage);
  window.addEventListener('pageshow', requestFrame);
  window.addEventListener('blur', () => {
    if (!document.hidden && mode === 'play' && !panel) pauseRound(true);
  });
  window.addEventListener('resize', () => {
    orientation();
    if (mode === 'home') charts();
    else {
      readViewport();
      refreshArena();
    }
  });
  applySkin();
  updateSoundButton();
  homeInfo();
})();
