'use strict';
const assert = require('node:assert/strict');
const sim = require('../wechat/simulation.js');
for (const file of ['basin', 'tide', 'convoy', 'expansion']) require('../web/trials/' + file + '.js');
assert.equal(sim.LEVELS.length, 20);

// Read on-screen marker centres using the same draw callback as the renderer.
// All player actions below use only the public touch and gate controls.
function markers(battle) {
  const found = new Map();
  let center;
  const noop = () => {};
  const canvas = {
    save: noop, restore: noop, moveTo: noop, lineTo: noop, setLineDash: noop,
    beginPath: noop, fill: noop, stroke: noop, fillRect: noop,
    arc(x, y) { center = { x, y }; }
  };
  battle.trial.draw(canvas, { reducedMotion: true }, false, (x, y, text) => found.set(text.split(' ')[0], center));
  return found;
}

const routes = {
  14: '左右塘分流蓄墨 → 双塘放流 → 守汊心',
  15: '涨点壹 → 退点贰 → 涨点叁',
  16: '聚墨印舟，跟随四段弯道至北岸',
  17: '西闸取钥 → 开东闸送钥 → 开西闸归航',
  18: '双指分守两岸，烽火共燃五秒',
  19: '截住漂印 → 护印回港 → 等涨潮交印',
  20: '东塘蓄墨冲闸 → 伴航印舟 → 涨潮封印'
};

function command(battle, n, singleFinger = false) {
  const map = markers(battle), text = battle.objectiveText;
  function go(key) {
    const m = map.get(key);
    assert(m, '未找到地图标记 ' + key + ' / ' + [...map.keys()].join('、'));
    battle.setTarget(m.x, m.y);
  }
  if (n === 14) {
    if (text.startsWith('左塘')) {
      if (singleFinger) go(text.startsWith('左塘 18/18') ? '右塘' : '左塘');
      else battle.setTargets([map.get('左塘'), map.get('右塘')]);
      if (!battle.trial.actionDisabled) battle.toggleGate();
    } else go('汊心');
  } else if (n === 15) {
    go(text.includes('航标 1') ? '壹' : text.includes('航标 2') ? '贰' : '叁');
  } else if (n === 16) {
    go('印舟');
  } else if (n === 17) {
    const name = ['西岸取钥', '东岸送钥', '归航灯'].find(s => text.includes(s));
    if ((name === '东岸送钥') === battle.gates[0].open) battle.toggleGate();
    go(name);
  } else if (n === 18) {
    if (singleFinger) {
      const leftLit = battle.objectiveProgress >= 0.25 || text.includes('烽火 1/2');
      go(leftLit ? '东烽' : '西烽');
    } else battle.setTargets([map.get('西烽'), map.get('东烽')]);
  } else if (n === 19) {
    go(text.startsWith('拦住') ? '漂印' : '南港');
  } else if (n === 20) {
    if (text.startsWith('东塘')) {
      go('东塘');
      if (!battle.trial.actionDisabled) battle.toggleGate();
    } else if (text.startsWith('接印舟')) go('印舟');
    else if (text.startsWith('封印')) go('海眼');
  }
}

const geometries = [
  ['484', undefined],
  ['手机长屏', {height: 772, insetTop: 48, insetBottom: 50}]
];
for (const [screen, geometry] of geometries) {
  for (let n = 14; n <= 20; n++) {
    const create = () => sim.createBattle(68111, n - 1, geometry);
    const lost = create();
    for (let frame = 0; frame < (lost.level.duration + 1) * 30 && lost.winner === null; frame++) lost.step(1 / 30);
    assert.equal(lost.winner, 1, n + ' 放置未失败');
    assert.equal(lost.toggleGate(), false, n + ' 失败后操作未封锁');
    const battle = create();
    assert.equal(battle.winner, null);
    assert.equal(battle.objectiveProgress, 0);
    for (let frame = 0; frame < (battle.level.duration + 1) * 30 && battle.winner === null; frame++) {
      if (frame % 9 === 0) command(battle, n);
      battle.step(1 / 30);
    }
    assert.equal(battle.winner, 0, n + ' ' + screen + ' 未通关 · ' + battle.objectiveText);
    console.log(n, battle.level.name, screen, '通关', battle.elapsed.toFixed(1) + '秒', '放置失败', lost.elapsed.toFixed(1) + '秒', routes[n]);
  }
}


for (const n of [14, 18]) {
  const b = sim.createBattle(12001, n - 1, geometries[1][1]);
  for (let frame = 0; frame < (b.level.duration + 1) * 30 && b.winner === null; frame++) {
    if (frame % 12 === 0) command(b, n, true);
    b.step(1 / 30);
  }
  assert.equal(b.winner, 0, n + ' 单指路线未通关 · ' + b.objectiveText);
  console.log(n, b.level.name, '手机长屏单指通关', b.elapsed.toFixed(1) + '秒');
}
