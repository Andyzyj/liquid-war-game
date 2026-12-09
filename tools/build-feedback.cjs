'use strict';
// WeChat's native sound player reads local files. Bake the same tuned notes
// and envelopes that Web Audio synthesizes for the campaign.
const fs = require('node:fs');
const path = require('node:path');
const {TIDE_SCORES} = require('../web/audio');
const dir = path.resolve(__dirname, '../wechat/assets');
const sounds = path.join(dir, 'sound');
fs.mkdirSync(sounds, {recursive:true});
for (const art of ['ink-tide', 'ink-scroll', 'ink-river']) {
  fs.copyFileSync(path.resolve(__dirname,'../web/assets',art+'.webp'),path.join(dir,art+'.webp'));
}
const rate=22050, tau=Math.PI*2;
function writeWave(name, samples) {
  const n=samples.length*2, wav=Buffer.alloc(44+n);
  wav.write('RIFF');wav.writeUInt32LE(36+n,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(n,40);
  samples.forEach((x,i)=>wav.writeInt16LE(Math.round(32767*Math.max(-1,Math.min(1,x))),44+i*2));
  fs.writeFileSync(path.join(sounds,name+'.wav'),wav);
}
for(const [key,notes] of Object.entries(TIDE_SCORES)){
  const total=Math.max(...notes.map(([start,,,dur])=>start+dur))+0.015;
  const samples=new Float32Array(Math.ceil(total*rate));
  for(const [start,from,to,duration,volume] of notes){
    const ramp=Math.min(.07,duration*.46),offset=Math.floor(start*rate);
    let phase=0;
    for(let j=0;j<duration*rate;j++){
      const t=j/rate;
      const frequency=from*Math.pow(to/from,Math.min(1,t/ramp));
      const env=t<.009?volume*t/.009:volume*Math.pow(.0001/volume,(t-.009)/(duration-.009));
      phase+=tau*frequency/rate;
      samples[offset+j]+=.72*env*(Math.sin(phase)+.16*Math.sin(phase*2)+.047*Math.sin(phase*3));
    }
  }
  writeWave(key,samples);
}
// Use whole cycles for a seamless ambient loop. The waveform is deliberately
// quiet enough for contact and gate sounds to remain distinct.
const ambience=new Float32Array(rate*6);
for(let i=0;i<ambience.length;i++){
  const p=i/ambience.length*tau, swell=.45+.25*Math.sin(p)+.2*Math.sin(2*p+.7);
  let surf=0;
  for(let k=0;k<18;k++)surf+=Math.sin(p*(1701+113*k)+2*Math.sin(p*(7+k%3)+k)+k*.7);
  ambience[i]=.013*Math.sin(881*p)+swell*surf*.0031;
}
writeWave('sea',ambience);
