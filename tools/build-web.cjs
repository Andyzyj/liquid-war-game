'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Script } = require('node:vm');
const root = path.resolve(__dirname, '..');
const web = path.join(root, 'web');
const output = path.resolve(process.argv[2] || path.join(root, '墨潮实验室.html'));
const read = file => fs.readFileSync(path.join(web, file), 'utf8');

// Use the same simulation, renderer and room protocol in both runtimes.
require('./sync-trials.cjs');
require('./sync-lan-art.cjs');
require('./build-feedback.cjs');
const shared = ['lan-battle','lan-art','lan-scenery','lan-liquid','lan-field','lan-room','game-view','shell'];
const factories = shared.map(name => JSON.stringify('./'+name)+': function(module,exports,require){\n'+fs.readFileSync(path.join(root,'wechat',name+'.js'),'utf8')+'\n}').join(',\n');
const bundle = '(function(){const modules={'+factories+'};const cache={};function load(name){if(!cache[name]){const m=cache[name]={exports:{}};modules[name](m,m.exports,load);}return cache[name].exports;}window.InkLanModules={shell:load("./shell"),room:load("./lan-room")};})();';
fs.writeFileSync(path.join(web,'lan-modules.js'),bundle);
const template = read('index.html');
const ids = new Set();
for (const [, id] of template.matchAll(/\sid="([^"]+)"/g)) {
  if (ids.has(id)) throw new Error('Duplicate element ID: ' + id);
  ids.add(id);
}
for (const [, id] of template.matchAll(/<use href="#([^"]+)"/g)) {
  if (!ids.has(id)) throw new Error('Missing icon: ' + id);
}

const html = template
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, src) => '<style>\n' + read(src) + '\n</style>')
  .replace('<!-- EMBED_FONT_LICENSE -->', () => '<script type="text/plain">\n' + read('assets/ink-song-license.txt') + '\n</script>')
  .replace(/assets\/[\w-]+\.(webp|woff2)/g, (src, extension) => {
    const asset = fs.readFileSync(path.join(web, src));
    const type = extension === 'woff2' ? 'font/woff2' : 'image/webp';
    return 'data:' + type + ';base64,' + asset.toString('base64');
  })
  .replace(/<script src="([^"]+)"><\/script>/g, (_, src) => {
    const source = read(src);
    new Script(source, { filename: src });
    const code = source.replace(/<\/script/gi, '<\\/script');
    return '<script>\n' + code + '\n</script>';
  });
const bytes = Buffer.byteLength(html);
if (bytes > 10_000_000) throw new Error('HTML exceeds 10 MB (' + bytes + ' bytes)');
const stagedOutput = output + '.' + process.pid + '.tmp';
fs.writeFileSync(stagedOutput, html);
fs.renameSync(stagedOutput, output);
console.log(output + ' (' + bytes + ' bytes)');
