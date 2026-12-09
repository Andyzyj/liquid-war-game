'use strict';
const { createShell } = require('./shell');
const { createLanRoom, createWxTransport } = require('./lan-room');
const single = require('./simulation');
require('./trials/basin');
require('./trials/tide');
require('./trials/convoy');
require('./trials/expansion');
const canvas = wx.createCanvas();
const {createSound} = require('./lan-sound');
const sound = createSound(wx, wx.getStorageSync('inktide.sound') !== false);
let shell;
function loadImage(name) {
  const image = wx.createImage?.();
  if (image) {
    image.onload = () => shell?.redraw();
    image.src = 'assets/'+name+'.webp';
  }
  return image;
}
const covers={tech:loadImage('ink-tide'),ink:loadImage('ink-scroll')};
shell = createShell({
  canvas, single, makeCanvas: (w,h) => {
    const c=wx.createCanvas(); if(w&&h){c.width=w;c.height=h;} return c;
  },
  skin:wx.getStorageSync('inktide.skin')==='ink'?'ink':'tech',
  sound:wx.getStorageSync('inktide.sound')!==false,
  image: loadImage('ink-river'), coverImage:skin=>covers[skin],
  onThemeChange:value=>wx.setStorageSync('inktide.skin',value),
  onSoundChange:value=>{sound.setEnabled(value);wx.setStorageSync('inktide.sound',value);},
  onCue:(name,event)=>sound.cue(name==='start'&&event?.resume?'resume':name),
  createNet: name => createLanRoom({ transport: createWxTransport(wx), name }),
  read: key => wx.getStorageSync(key), write: (key,v) => wx.setStorageSync(key,v)
});
function resize() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
  const {windowWidth:w,windowHeight:h,screenTop=0,safeArea}=info;
  const menu=wx.getMenuButtonBoundingClientRect?.();
  shell.resize(w,h,info.pixelRatio,Math.max(0,(safeArea?.top || 0)-screenTop,(menu?.bottom||0)-screenTop),safeArea?Math.max(0,h-safeArea.bottom+screenTop):0);
}
resize(); wx.onWindowResize?.(resize);
for (const [method,type] of [['onTouchStart','down'],['onTouchMove','move'],['onTouchEnd','up'],['onTouchCancel','cancel']]) {
  wx[method](e => {for(const t of e.changedTouches || e.touches || []) shell.pointer(type,t.identifier,t.clientX??t.pageX,t.clientY??t.pageY);});
}
wx.onHide(()=>{sound.stop();shell.visibility(false);});
wx.onShow(()=>{resize();shell.visibility(true);});
const raf=typeof requestAnimationFrame==='function'?requestAnimationFrame:canvas.requestAnimationFrame.bind(canvas);
function paint(){shell.frame(Date.now());raf(paint);}
raf(paint);
