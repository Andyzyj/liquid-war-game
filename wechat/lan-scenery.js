'use strict';
(function (root, factory) {
  const common = typeof module !== 'undefined' && module.exports && typeof require === 'function';
  const api = factory(common ? require('./lan-art') : root.LanArt);
  if (common) module.exports = api;
  if (root) root.LanScenery = api;
})(typeof window !== 'undefined' ? window : null, function (artwork) {
  const tau = Math.PI * 2;
  const lamp = ['#9ff5de', '#ffd0a0', '#ffeb9d', '#e2ceff'];
  const pumpFill = ['rgba(16,189,167,.12)','rgba(241,120,72,.13)','rgba(230,174,51,.14)','rgba(165,139,235,.14)'];
  const dye = ['#263f47','#a44029','#966c1e','#70517c'];
  const level = 5;

  function nativeCanvas(width, height) {
    if (typeof wx !== 'undefined' && wx.createOffscreenCanvas) return wx.createOffscreenCanvas({type:'2d', width, height});
    if (typeof document !== 'undefined') return document.createElement('canvas');
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width,height);
    throw Error('无法创建战场离屏画布');
  }
  function visible(tr, x, y, w, h) {
    return x+w >= tr.left && y+h >= tr.top && x <= tr.left+tr.w && y <= tr.top+tr.h;
  }
  function inView(tr, pt, radius) { return visible(tr,pt.x-radius,pt.y-radius,radius*2,radius*2); }
  function createScenery(options={}) {
    const ink = options.skin==='ink' || options.skin==='inkwash';
    const image = options.image;
    const allocate = options.makeCanvas || nativeCanvas;
    const palette = ink ? dye : lamp;
    function canvas(w=1,h=1) {
      const el=allocate(w,h);
      if (!el) throw Error('无法创建战场离屏画布');
      if (el.width!==w) el.width=w;
      if (el.height!==h) el.height=h;
      return el;
    }
    const art = ink ? artwork.brushArt(canvas,image) : artwork.chartArt(canvas,lamp);
    let cachedMap=null, paintingReady=false, bed=null, reefs=[], gates=[];

    function sprite(r,paint) {
      const pad=8, density=1.65, x=Math.floor(r.x-pad), y=Math.floor(r.y-pad);
      const w=Math.ceil(r.x+r.w+pad-x), h=Math.ceil(r.y+r.h+pad-y);
      const el=canvas(Math.ceil(w*density),Math.ceil(h*density)), c=el.getContext('2d');
      const sx=el.width/w, sy=el.height/h;
      c.setTransform(sx,0,0,sy,-x*sx,-y*sy);
      paint(c);
      return {canvas:el,x,y,w,h};
    }
    // Caustic fringes trace each reef on the seabed. The solid silhouette
    // painted by the campaign remains aligned with the collision boundary.
    function paintShallows(c,r,serial) {
      const cx=r.x+r.w/2, cy=r.y+r.h/2;
      c.save();
      for (let k=3;k>0;k--) {
        c.beginPath();
        for (let i=0;i<=80;i++) {
          const a=i*tau/80, u=Math.cos(a), v=Math.sin(a);
          const displace=Math.sin(a*7+serial)*1.1+Math.sin(a*11-serial*.7)*.75;
          const x=cx+Math.sign(u)*Math.abs(u)**.43*(r.w/2+k*2.45+displace);
          const y=cy+Math.sign(v)*Math.abs(v)**.43*(r.h/2+k*1.95+displace);
          if (!i) c.moveTo(x,y); else c.lineTo(x,y);
        }
        c.closePath();
        c.fillStyle=ink?'rgba(94,117,103,.035)':'rgba(62,161,159,.058)'; c.fill();
        c.strokeStyle=ink?'rgba(82,105,91,.14)':'rgba(132,215,201,.14)'; c.lineWidth=k===1?.85:.52; c.stroke();
      }
      c.restore();
    }
    function channelOutline(c,r) {
      const x=r.x,y=r.y,w=r.w,h=r.h;
      c.beginPath();c.moveTo(x+w*.49,y);
      c.bezierCurveTo(x+w*.80,y+8,x+w*.96,y+19,x+w*.95,y+42);
      c.bezierCurveTo(x+w*.91,y+h*.37,x+w*.99,y+h*.62,x+w*.96,y+h-35);
      c.bezierCurveTo(x+w*.91,y+h-9,x+w*.66,y+h-2,x+w*.57,y+h);
      c.bezierCurveTo(x+w*.42,y+h-4,x+w*.08,y+h-12,x+w*.05,y+h-41);
      c.bezierCurveTo(x+w*.08,y+h*.62,x+w*.02,y+h*.40,x+w*.06,y+34);
      c.bezierCurveTo(x+w*.10,y+15,x+w*.36,y+4,x+w*.49,y);c.closePath();
    }
    function paintChannel(c,r) {
      c.save();channelOutline(c,r);c.clip();
      const wash=c.createLinearGradient(r.x,0,r.x+r.w,0);
      const rgb=ink?'69,122,117':'54,151,158';
      wash.addColorStop(0,'rgba('+rgb+',0)'); wash.addColorStop(.12,'rgba('+rgb+',.13)');
      wash.addColorStop(.5,'rgba('+rgb+',.17)'); wash.addColorStop(.88,'rgba('+rgb+',.13)'); wash.addColorStop(1,'rgba('+rgb+',0)');
      c.fillStyle=wash; c.fillRect(r.x,r.y,r.w,r.h);
      // Long engraved streamlines, visually continuous beneath the gates.
      for (let col=0;col<8;col++) {
        c.beginPath();
        for(let step=0;step<=50;step++){
          const t=step/50, y=r.y+r.h*t;
          const x=r.x+r.w*(col+.55)/8+Math.sin(t*9+col*.75)*2.4+Math.sin(t*16-col)*.8;
          if(!step)c.moveTo(x,y);else c.lineTo(x,y);
        }
        c.strokeStyle=ink?'rgba(64,105,93,.18)':'rgba(126,219,211,.18)';
        c.lineWidth=col%3?.43:.68; c.stroke();
      }
      c.restore();
    }
    // Sketch a broken crest over the original rock face. Each ledge remains
    // inside its rectangular solid; the shallow water fringe is traversable.
    function reefCrest(c,r,serial) {
      const vertical=r.h>r.w, long=vertical?r.h:r.w, deep=vertical?r.w:r.h;
      const count=Math.max(2,Math.round(long/24));
      c.save(); c.translate(r.x+r.w/2,r.y+r.h/2);
      if(vertical)c.rotate(Math.PI/2);
      const tint=ink?['#c9c9af','#949f89','#65796c','#52685c']:['#6c8382','#516c70','#395460','#2d4550'];
      function face(points,color) {
        c.beginPath();c.moveTo(points[0][0],points[0][1]);
        for(let i=1;i<points.length;i++)c.lineTo(points[i][0],points[i][1]);
        c.closePath();c.fillStyle=color;c.fill();
      }
      for(let k=0;k<count;k++){
        const tilt=Math.sin(serial*2.7+k*5.4), alt=Math.cos(serial+k*2.6);
        const unit=(long-7)/count, w=unit*(.76+.15*tilt);
        const x=-long/2+3+unit*k, y=-deep*.29+alt*deep*.10;
        const h=Math.min(deep*.38,5+Math.abs(tilt)*6);
        const a=[x,y+h*.34], b=[x+w*(.16+.10*alt),y-h*.17],
          d=[x+w*.68,y-h*.11], e=[x+w,y+h*.34],
          f=[x+w*.83,y+h*.71], g=[x+w*.24,y+h*.92];
        c.globalAlpha=ink?.48:.52;
        face([a,b,d,e,f,g],tint[1]);face([a,b,d,[x+w*.49,y+h*.34]],tint[0]);
        face([a,[x+w*.49,y+h*.34],g],tint[2]);face([[x+w*.49,y+h*.34],e,f,g],tint[3]);
        c.beginPath();c.moveTo(a[0],a[1]);c.lineTo(b[0],b[1]);c.lineTo(d[0],d[1]);
        c.strokeStyle=ink?'rgba(71,86,71,.59)':'rgba(160,196,182,.55)';c.lineWidth=.52;c.stroke();
      }
      c.restore();
    }
    function ensure(map) {
      const ready=!!(image && image.complete!==false && (image.naturalWidth||image.width)>0 && (image.naturalHeight||image.height)>0);
      if (bed && cachedMap===map && (!ink || ready===paintingReady)) return;
      cachedMap=map; paintingReady=ready;
      if (!bed || bed.width!==map.width || bed.height!==map.height) bed=canvas(map.width,map.height);
      art.paint(bed,map.width,map.height,level,ready);
      const c=bed.getContext('2d');
      c.save(); c.setTransform(bed.width/map.width,0,0,bed.height/map.height,0,0);
      paintChannel(c,map.current); map.walls.forEach((r,i)=>paintShallows(c,r,i)); c.restore();
      reefs=map.walls.map((r,i)=>sprite(r,ctx=>{
        art.reef(ctx,r,i,level);
        reefCrest(ctx,r,i);
      }));
      gates=map.gates.map(r=>[false,true].map(open=>sprite(r,ctx=>art.gate(ctx,{...r,open}))));
    }
    function drawCurrent(c,r,state,tr) {
      if (!visible(tr,r.x,r.y,r.w,r.h)) return;
      const t=state.t||0, phase=t%10.5, ebb=phase<3.9, left=(ebb?3.9:10.5)-phase;
      const dx=ebb?.346:-.511, dy=ebb?.938:-.86;
      const color=ink?(ebb?'129,72,43':'34,99,92'):(ebb?'246,161,93':'98,238,217');
      c.save(); channelOutline(c,r); c.clip();
      const stride=39, movement=(t*20)%stride;
      c.beginPath(); c.lineCap='round'; c.lineJoin='round'; c.lineWidth=left<1.5?1.42:1.04;
      c.strokeStyle='rgba('+color+','+(ink?.57:.70)+')';
      for (let col=0;col<4;col++) {
        for(let yy=r.y-stride;yy<r.y+r.h+stride;yy+=stride) {
          artwork.drawArrows(c,r.x+9+col*26+dx*movement,yy+(col%2)*16+dy*movement,8.5,dx,dy);
        }
      }
      c.stroke(); c.restore();
    }
    function pumpState(map,state,i) {
      const data=state.pumps[i]||[-1,-1,0], owner=data[0], progress=data[2]/100;
      return {...map.pumps[i],r:28,owner,hue:palette[owner],fillColor:pumpFill[owner],
        capture:progress>0 && progress<1?progress:0,captureColor:palette[data[1]]};
    }
    function drawBase(c,map,state,tr,time) {
      ensure(map);
      const x=Math.max(0,tr.left),y=Math.max(0,tr.top);
      const w=Math.min(map.width,tr.left+tr.w)-x,h=Math.min(map.height,tr.top+tr.h)-y;
      if(w<=0||h<=0) return;
      c.drawImage(bed,x,y,w,h,x,y,w,h);
      if (!ink) {
        c.save(); c.fillStyle='rgba(171,230,220,.47)'; c.beginPath();
        for (const p of art.motes()) {
          const px=(p.x+Math.sin(time*.14+p.phase)*2+map.width)%map.width;
          const py=(p.y-(time*p.speed)%map.height+map.height)%map.height;
          if (!visible(tr,px,py,2,2)) continue;
          c.moveTo(px+p.r,py);c.arc(px,py,p.r,0,tau);
        }
        c.fill(); c.restore();
      }
      drawCurrent(c,map.current,state,tr);
      for(let i=0;i<map.pumps.length;i++) if(inView(tr,map.pumps[i],42)) art.pump(c,pumpState(map,state,i),i,time,false);
    }
    function drawSprite(c,tr,item) {
      if (visible(tr,item.x,item.y,item.w,item.h)) c.drawImage(item.canvas,item.x,item.y,item.w,item.h);
    }
    function pumpTop(c,p,i,t) {
      if (ink) { art.pump(c,p,i,t,true); }
      else {
        c.save(); c.beginPath(); c.arc(p.x,p.y,12,0,tau);c.clip();
        art.pump(c,p,i,t,false);c.restore();
        if (p.capture>0) {
          c.save(); c.strokeStyle=p.captureColor;c.lineWidth=2.25;c.beginPath();
          c.arc(p.x,p.y,p.r+1.5,-Math.PI/2,-Math.PI/2+tau*p.capture); c.stroke();c.restore();
        }
      }
      if(p.owner<0) return;
      // Four different flag shapes remain distinguishable when pumps are occupied.
      const x=p.x, y=p.y-p.r-4, shape=p.owner;
      c.save(); c.translate(x,y); c.beginPath();
      if (shape===1) c.arc(0,0,3.45,0,tau);
      else if (shape===3) c.rect(-3,-3,6,6);
      else if (shape===2) {c.moveTo(0,-4);c.lineTo(3.8,3);c.lineTo(-3.8,3);c.closePath();}
      else {c.moveTo(0,-4);c.lineTo(3.65,0);c.lineTo(0,4);c.lineTo(-3.65,0);c.closePath();}
      c.fillStyle=palette[shape];c.fill();c.strokeStyle=ink?'#f1e3c9':'#0c2931';c.lineWidth=.85;c.stroke();c.restore();
    }
    function drawFront(c,map,state,tr,time) {
      ensure(map);
      for(const reef of reefs) drawSprite(c,tr,reef);
      for(let i=0;i<gates.length;i++) drawSprite(c,tr,gates[i][i===state.g?1:0]);
      if (inView(tr,map.crystal,42)) art.crystal(c,{...map.crystal,taken:state.crystal>=0},time,state.ice||0);
      for(let i=0;i<map.pumps.length;i++) if(inView(tr,map.pumps[i],42)) pumpTop(c,pumpState(map,state,i),i,time);
    }
    return {drawBase,drawFront};
  }
  return {createScenery};
});
