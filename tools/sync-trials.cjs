'use strict';
const fs = require('node:fs');
const path = require('node:path');
const base = path.resolve(__dirname, '..');
const dir = path.join(base, 'wechat', 'trials');
fs.mkdirSync(dir, { recursive: true });
for (const name of ['basin','tide','convoy','expansion']) {
  const src = fs.readFileSync(path.join(base,'web','trials',name+'.js'),'utf8');
  fs.writeFileSync(path.join(dir,name+'.js'),src.replaceAll('../../wechat/simulation.js','../simulation.js'));
}
