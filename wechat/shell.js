'use strict';
const {createInkLayer,drawArena}=require('./game-view');
const LanBattle=require('./lan-battle');
const LanField=require('./lan-field');
const WIDTH=400, HEIGHT=735, STEP=1/30;
const palettes = {
  tech: {paper:'#090f14',card:'#111e25',quiet:'#17272c',ink:'#edf3ef',muted:'#9aaeb0',teal:'#86e9d3',line:'#304249',gold:'#efaa78',primaryInk:'#0b2724',disabled:'#19282c',hero:'#12323a',overlay:'#102025',teams:['#86e9d3','#ff977d','#e9c27c','#c6a9ed']},
  ink: {paper:'#ede7d7',card:'#f5efdf',quiet:'#e5decb',ink:'#29382e',muted:'#676655',teal:'#285954',line:'#b8af96',gold:'#9e4534',primaryInk:'#fff4dc',disabled:'#ded8c6',hero:'#d9d7bb',overlay:'#f6efdf',teams:['#246b62','#aa4a3c','#936c23','#796081']}
};
const arena={x:20,y:111,width:360,height:484};
const limit=(v,a,b)=>Math.max(a,Math.min(b,v));
const inside=(p,r)=>p.x>=r.x&&p.y>=r.y&&p.x<=r.x+r.width&&p.y<=r.y+r.height;
const serial=n=>String(n).padStart(2,'0');
function box(g,x,y,w,h,r,fill,stroke) {
  r=Math.min(r,w/2,h/2); g.beginPath(); g.moveTo(x+r,y);g.arcTo(x+w,y,x+w,y+h,r);
  g.arcTo(x+w,y+h,x,y+h,r);g.arcTo(x,y+h,x,y,r);g.arcTo(x,y,x+w,y,r);g.closePath();
  if(fill){g.fillStyle=fill;g.fill();} if(stroke){g.strokeStyle=stroke;g.lineWidth=1;g.stroke();}
}
function generateName(){return ['青汐','潮生','渡川','清浦','岚舟','雨泽'][Math.floor(Math.random()*6)]+' '+Math.floor(100+Math.random()*900);}
function createShell({canvas,single,makeCanvas,createNet,openWebCampaign,read,write,controls,networkHint,
  skin:initialSkin='tech',sound:initialSound=true,image,coverImage,onCue,onThemeChange,onSoundChange}) {
  const g=canvas.getContext('2d');
  let skin=initialSkin==='ink'?'ink':'tech',sound=initialSound!==false,color=palettes[skin],traditional=skin==='ink';
  let screen='home', buttons=[], presses=new Map(), touches=new Map(), display=true;
  let width=WIDTH,height=HEIGHT,dpr=1,scale=1,ox=0,oy=0,prev=0,dirty=true;
  let safeTop=0,safeBottom=0,viewW=WIDTH,viewH=HEIGHT;
  let lanView={x:0,y:50,width:WIDTH,height:HEIGHT-50};
  let feedback=null,localAt=0,captureBase=0,captureAt=0,lastTouchCue=0;
  const cue=(name,event)=>onCue?.(name,event);
  function setSkin(value) {
    const next=value==='ink'?'ink':'tech';
    if(next===skin)return;
    skin=next;traditional=skin==='ink';color=palettes[skin];
    field?.setSkin?.(skin);onThemeChange?.(skin);dirty=true;
  }
  function setSound(value) { const next=!!value;if(next!==sound){sound=next;onSoundChange?.(next);dirty=true;} }
function txt(g,s,x,y,size=15,c=color.ink,weight=500,align='left',max) {
  g.font=weight+' '+size+'px '+(traditional && weight>=600 ? '"Ink Tide Song","Songti SC",STSong,serif' : '"Instrument Sans","PingFang SC",sans-serif');
  g.textAlign=align;g.textBaseline='middle';g.fillStyle=c;
  if(max)g.fillText(String(s),x,y,max);else g.fillText(String(s),x,y);
}
function wrap(g,s,x,y,w,fs,leading=22,c=color.muted){
  g.font='500 '+fs+'px "PingFang SC", sans-serif';let line='';
  for(const ch of String(s)){if(ch==='\n'||g.measureText(line+ch).width>w){txt(g,line,x,y,fs,c);y+=leading;line='';if(ch==='\n')continue;}line+=ch;}
  if(line){txt(g,line,x,y,fs,c);y+=leading;}return y;
}
  let tab=0,stage=0,battle=null,soloMode='ready',ink=null,aimed=false,acc=0;
  let net=null,sim=null,field=null,latest=null,result=null,roomState=null,info='',infoUntil=0;
  let simAcc=0,sendAt=0,inputAt=0,clock=0,activeMatch='',playIds=[],confirmLeave=false;
  let searchPage=0, asPlayer='', hiddenAt=0;
  try {asPlayer=read?.('inktide.lan.name')||'';}catch{}
  if(!asPlayer){asPlayer=generateName();try{write?.('inktide.lan.name',asPlayer);}catch{}}
  let best=[];try{const old=read?.('inktide.solo.times');if(Array.isArray(old))best=old.slice();}catch{}
  function resize(w,h,ratio,top=0,bottom=0) {
    width=Math.max(1,w);height=Math.max(1,h);dpr=Math.max(1,Math.min(2,ratio||1));
    safeTop=limit(top,0,height*.30);safeBottom=limit(bottom,0,height*.25);
    if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr);
    if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr);
    resetTouches();dirty=true;
  }
  function resetTouches(){
    touches.clear();presses.clear();field?.touch([],lanView);
    if(screen==='solo'&&battle?.targets.length>1)battle.setTargets([]);
  }
  function go(next){resetTouches();screen=next;confirmLeave=false;dirty=true;buttons=[];}
  function notify(msg,ms=6000){info=String(msg||'');infoUntil=Date.now()+ms;dirty=true;}
  function transform() {
    const usable=Math.max(1,height-safeTop-safeBottom);
    if(screen==='solo'||screen==='atlas'){
      scale=Math.max(.05,Math.min(width/WIDTH,usable/HEIGHT));viewW=WIDTH;viewH=HEIGHT;
      ox=(width-WIDTH*scale)/2;oy=safeTop+(usable-HEIGHT*scale)/2;
    }else{
      scale=limit(Math.min(width/360,usable/315),.55,1.15);
      viewW=width/scale;viewH=usable/scale;ox=0;oy=safeTop;
    }
    const topBar=viewH<430?45:51;
    lanView={x:0,y:topBar,width:viewW,height:Math.max(1,viewH-topBar)};
  }
  function button(x,y,w,h,title,act,{style='light',enabled=true,detail='',left=false,icon='',cueName='nav'}={}) {
    const rect={x,y,width:w,height:h,title,act,enabled,cueName};buttons.push(rect);
    const primary=style==='primary'&&enabled,quiet=style==='quiet',rad=traditional?3:quiet?7:9;
    const fg=!enabled?color.muted:primary?color.primaryInk:color.ink;
    box(g,x,y,w,h,rad,!enabled?color.disabled:primary?color.teal:quiet?color.quiet:color.card,primary?null:color.line);
    const pad=detail?15:12, align=detail||left?'left':'center', iconSize=detail?28:18;
    const tx=align==='left'?x+pad+(icon?iconSize+9:0):x+w/2+(icon?10:0);
    if(icon)drawIcon(x+(align==='left'?pad+iconSize/2:Math.max(13,w/2-title.length*7-10)),y+h/2,iconSize,icon,primary?fg:color.teal);
    txt(g,title,tx,y+(detail?h*.36:h*.5),quiet?13:detail?19:15,fg,680,align,w-(align==='left'?pad*2+(icon?iconSize+14:0)+12:16));
    if(detail) {
      txt(g,detail,tx,y+h*.72,12,primary?(traditional?'#d1dfcd':'#294e48'):color.muted,480,'left',w-(tx-x)-34);
      txt(g,'›',x+w-18,y+h/2,23,primary?fg:color.teal,540,'center');
    }
  }
  function drawIcon(x,y,size,type,c) {
    g.save();g.translate(x,y);g.scale(size/24,size/24);g.strokeStyle=c;g.fillStyle=c;
    g.lineWidth=1.6;g.lineCap='round';g.lineJoin='round';g.beginPath();
    if(type==='wave'){ for(const off of [-4,0,4]){g.moveTo(-8,off+1);g.bezierCurveTo(-3,off+4,0,off-5,5,off-2);g.lineTo(8,off-3);} }
    else if(type==='network'){g.moveTo(-7,5);g.lineTo(0,-6);g.lineTo(7,5);g.closePath();g.stroke();for(const [a,b] of [[-7,5],[0,-6],[7,5]]){g.beginPath();g.arc(a,b,2.5,0,Math.PI*2);g.fill();} }
    else if(type==='play'){g.moveTo(-4,-7);g.lineTo(7,0);g.lineTo(-4,7);g.closePath();}
    else if(type==='gate'){g.moveTo(-8,-8);g.lineTo(-8,8);g.moveTo(8,-8);g.lineTo(8,8);g.moveTo(-5,-3);g.lineTo(4,-3);g.lineTo(1,-6);g.moveTo(5,3);g.lineTo(-4,3);g.lineTo(-1,6);}
    else if(type==='search'){g.arc(-2,-2,5.8,0,Math.PI*2);g.moveTo(2,2);g.lineTo(8,8);}
    else {g.moveTo(-6,0);g.lineTo(6,0);g.moveTo(0,-6);g.lineTo(0,6);}
    g.stroke();g.restore();
  }
  function brand(x,y) {
    box(g,x,y-14,28,28,traditional?3:14,traditional?'#963e32':'#193833',traditional?'#81372c':'#42736a');
    drawIcon(x+14,y,22,'wave',traditional?'#fff2d8':'#a0edd9');
  }
  function head(title,back){txt(g,title,20,24,23,color.ink,750);if(back)button(302,4,80,40,'返回',back,{style:'quiet'});}
  function toolbar(title,back,fight=false) {
    const margin=viewW<540?13:22, bh=fight?37:40,y=fight?3:7;
    let right=viewW-margin;
    const add=(title,fn,w)=>{right-=w;button(right,y,w,bh,title,fn,{style:'quiet'});right-=5;};
    if(back)add('返回',back,45);
    add(traditional?'科技':'水墨',()=>setSkin(traditional?'tech':'ink'),46);
    add(sound?'静音':'开声',()=>setSound(!sound),46);
    brand(margin,fight?21:27);
    txt(g,title,margin+36,fight?22:26,fight?16:19,color.ink,720,'left',right-margin-39);
    if(!fight){g.fillStyle=color.line;g.fillRect(margin,55,viewW-margin*2,1);}
  }
  function beginStage(i){stage=i;battle=single.createBattle(68111+(i+1)*6791,i<0?undefined:i);if(!ink)ink=createInkLayer(makeCanvas,battle.world);soloMode='ready';acc=0;aimed=false;go('solo');}
  function soloEnd(){soloMode='end';resetTouches();cue('stop');cue(battle.winner===0?'win':'lose');if(stage>=0&&battle.winner===0){const t=Math.max(.1,battle.elapsed);best[stage]=Math.min(best[stage]||Infinity,t);try{write?.('inktide.solo.times',best);}catch{}}}
  function steerSolo(){const pts=Array.from(touches.values()).map(p=>({x:Math.max(0,Math.min(359,p.x-arena.x)),y:Math.max(0,Math.min(483,p.y-arena.y))}));if(pts.length){battle.setTargets(pts);aimed=true;}else if(battle.targets.length>1)battle.setTargets([]);}
  function lobbyReset(){field?.touch([],lanView);sim=null;field=null;activeMatch='';latest=null;feedback=null;simAcc=0;playIds=[];resetTouches();cue('stop');}
  function dropNet(){
    const old=net;net=null;roomState=null;confirmLeave=false;
    if(old){try{old.leave();}catch{}}
    lobbyReset();result=null;
  }
  function netCall(fn){try{const out=fn();if(out&&typeof out.catch==='function')out.catch(e=>notify(e.message||e));return out;}catch(e){notify(e.message||e);}}
  function connect(role) {
    if(networkHint){notify(networkHint,12000);return;}
    dropNet();go('room');info='';searchPage=0;
    try {
      const channel=createNet(asPlayer);net=channel;roomState=channel.getState();
      const on=(type,fn)=>channel.on(type,v=>{if(net===channel){fn(v);dirty=true;}});
      on('state',s=>{roomState=s;if(s.phase==='lobby'&&activeMatch)lobbyReset();});
      on('error',v=>notify(v.message));
      on('closed',v=>{net=null;roomState=null;lobbyReset();go('network');notify(v.message||'房间已关闭');});
      on('loading',v=>{
        roomState=channel.getState();activeMatch=v.matchId;result=null;latest=null;resetTouches();
        playIds=roomState.players.slice().sort((a,b)=>a.slot-b.slot).map(p=>p.id);
        field=LanField.createField(roomState.selfId,{skin,makeCanvas,image});
        sim=roomState.isHost?LanBattle.createBattle(playIds,v.config?.seed||1):null;
        if(sim){latest=sim.snapshot();field.update(latest,Date.now());}
        channel.ready();
      });
      on('start',()=>{simAcc=0;sendAt=0;localAt=0;inputAt=0;prev=0;captureBase=0;captureAt=0;feedback=null;cue('start');});
      on('input',({playerId,input})=>{if(sim)sim.input(playerId,input);});
      on('departed',({playerId})=>{if(sim)sim.disconnect(playerId);});
      on('frame',v=>acceptFrame(v,Date.now()));
      on('result',v=>{result=v;resetTouches();confirmLeave=false;cue('stop');const me=v.ranks?.find(r=>r.id===roomState?.selfId);cue(me?.rank===1&&!me.disconnected?'win':'lose',me);});
      netCall(()=>role==='host'?channel.host(asPlayer+'的房间'):channel.search());
    }catch(e){dropNet();go('network');notify(e.message);}
  }
  function leaveRoom(){dropNet();go('network');info='';}
  function backFromRoom(){
    if(['playing','loading'].includes(roomState?.phase)){confirmLeave=true;resetTouches();dirty=true;}else leaveRoom();
  }
  function asset(source) {
    const media=typeof source==='function'?source(skin):source;
    if(media && !media.width && (media.tech||media.ink))return media[skin];
    return media;
  }
  function hero(x,y,w,h,title,subtitle) {
    const radius=traditional?3:8;
    g.save();box(g,x,y,w,h,radius,color.hero);g.clip();
    const pic=asset(coverImage), iw=pic&&(pic.naturalWidth||pic.width), ih=pic&&(pic.naturalHeight||pic.height);
    if(iw>0&&ih>0){
      const zoom=Math.max(w/iw,h/ih),sw=w/zoom,sh=h/zoom;
      g.drawImage(pic,(iw-sw)*.62,(ih-sh)*.48,sw,sh,x,y,w,h);
    }else{
      g.save();g.translate(x+w*.80,y+h*.60);
      for(let i=0;i<17;i++){
        g.beginPath();const r=12+i*13;
        for(let j=0;j<=84;j++){const a=j*Math.PI/42,k=r*(1+.13*Math.sin(a*3+.5)+.10*Math.cos(2*a+i*.13));
          const px=Math.cos(a)*k*1.30,py=Math.sin(a)*k*.72;if(!j)g.moveTo(px,py);else g.lineTo(px,py);}
        g.strokeStyle=traditional?(i%4?'#adb69d':'#789486'):(i%4?'#315454':'#588783');g.lineWidth=i%4?.8:1.3;g.stroke();
      }
      g.restore();
    }
    const fade=g.createLinearGradient(x,y,x+w,y);
    fade.addColorStop(0,traditional?'rgba(245,239,217,.98)':'rgba(4,20,27,.98)');
    fade.addColorStop(.44,traditional?'rgba(245,239,217,.74)':'rgba(5,25,30,.72)');
    fade.addColorStop(1,traditional?'rgba(245,239,217,0)':'rgba(4,21,25,.05)');g.fillStyle=fade;g.fillRect(x,y,w,h);
    if(!traditional && w>225 && h>90){
      const cx=x+w-34,cy=y+30;g.strokeStyle='rgba(178,237,220,.55)';g.lineWidth=.9;g.beginPath();g.arc(cx,cy,13,0,2*Math.PI);
      g.moveTo(cx-18,cy);g.lineTo(cx+18,cy);g.moveTo(cx,cy-18);g.lineTo(cx,cy+18);g.stroke();
    }
    g.restore();
    box(g,x+.5,y+.5,w-1,h-1,radius,null,color.line);
    const pad=w>500?33:20,headline=h>160?35:h>98?28:22;
    txt(g,title,x+pad,y+h*.48,headline,traditional?'#253d31':'#eff9f3',740,'left',w-pad*2);
    txt(g,subtitle,x+pad,y+h*.48+headline*.95,h>92?13:11,traditional?'#465c4c':'#a8d8cc',580,'left',w-pad*2);
  }
  function layout() {
    const margin=limit(viewW*.038,14,32), total=Math.min(1100,viewW-margin*2);
    const x=(viewW-total)/2, top=viewH<430?66:76, bottom=viewH-(viewH<430?12:24);
    const wide=total>=630||(total>=490&&viewW>viewH*1.45), gap=wide?limit(total*.034,17,34):12;
    const a=wide?Math.round(total*.425):total;
    return {x,top,w:total,h:Math.max(1,bottom-top),wide,gap,heroW:a,
      rx:wide?x+a+gap:x,rw:wide?total-a-gap:total};
  }
  function sceneIntro(title,sub,body,map) {
    const l=layout();
    if(l.wide){
      hero(l.x,l.top,l.heroW,l.h,title,sub);
      const bh=body?wrap(g,body,l.rx+2,l.top+12,l.rw-4,14,21,color.muted)-l.top+8:0;
      return {x:l.rx,y:l.top+bh,w:l.rw,h:l.h-bh};
    }
    const hh=map?limit(l.h*.34,106,252):limit(l.h*.20,74,156);
    hero(l.x,l.top,l.w,hh,title,sub);
    let y=l.top+hh+16;
    if(body)y=wrap(g,body,l.x+2,y+8,l.w-4,14,21,color.muted)+10;
    return {x:l.x,y,w:l.w,h:l.top+l.h-y};
  }
  function menuPage(home){
    toolbar(home?'墨潮实验室':'局域网联机',home?null:()=>go('home'));
    const a=sceneIntro(home?'液体战争':'双泵潮湾',home?'引流 · 分兵 · 夺泵':'2–4 人  /  自由混战  /  120 秒',
      home?'':'一人创建房间，其余玩家连接同一 Wi-Fi，搜索房间后加入。',true);
    const bh=limit((a.h-12)/2,52,92),y=a.y;
    if(home){
      button(a.x,y,a.w,bh,'单机游玩',()=>{if(openWebCampaign)openWebCampaign();else go('atlas');},{detail:'20 关战役  ·  经典双泵回廊',icon:'play'});
      button(a.x,y+bh+12,a.w,bh,'局域网联机',()=>{info='';go('network');},{style:'primary',detail:'2–4 人同网对抗  ·  双泵潮湾',icon:'network'});
    }else{
      button(a.x,y,a.w,bh,'创建房间',()=>connect('host'),{style:'primary',detail:'成为房主，至少两人时开始',icon:'create'});
      button(a.x,y+bh+12,a.w,bh,'搜索房间',()=>connect('search'),{detail:'加入同一局域网的等候室',icon:'search'});
    }
  }
  function roomsPage(){
    const s=roomState||net?.getState();if(!s)return;
    if(s.phase==='playing'&&!confirmLeave){drawFight(s);return;}
    if(confirmLeave){
      toolbar('离开对局');const a=sceneIntro('离开对局',s.isHost?'房主离场':'退出席位',
        s.isHost?'你是房主。离开后，所有人的本局对战将结束。':'离开后将退出本局，并释放你的席位。');
      button(a.x,a.y,a.w,48,'继续对战',()=>{confirmLeave=false;dirty=true;},{style:'primary'});
      button(a.x,a.y+58,a.w,46,'离开房间',leaveRoom);return;
    }
    if(s.phase==='results'){
      const res=result||s.result||latest||{},rows=res.ranks||[],me=rows.find(r=>r.id===s.selfId);
      toolbar('对战结算');const a=sceneIntro(me&&!me.disconnected?'第 '+me.rank+' 名':'对战结束',
        res.reason==='left'?'对手已离开':res.reason==='time'?'潮汐已退':'对局结束',
        me&&Number.isFinite(me.converted)?'本局同化 '+me.converted+' 滴  ·  占泵 '+me.captures+' 次':'');
      const rh=limit((a.h-107)/Math.max(1,rows.length)-4,28,61);
      rows.forEach((r,i)=>{
        const y=a.y+i*(rh+4),member=s.players.find(p=>p.id===r.id),nm=member?.name||r.name||('墨客 '+(r.seat+1));
        box(g,a.x,y,a.w,rh,traditional?2:6,r.id===s.selfId?color.quiet:color.card,r.id===s.selfId?color.teal:color.line);
        txt(g,r.disconnected?'—':'#'+r.rank,a.x+11,y+rh/2,18,color.teams[r.seat]||color.teal,700);
        txt(g,nm+(r.id===s.selfId?'（你）':''),a.x+55,y+rh/2,15,color.ink,600,'left',a.w-141);
        txt(g,r.disconnected?'已离开':r.count+' 滴',a.x+a.w-12,y+rh/2,14,color.muted,600,'right');
      });
      const y=a.y+rows.length*(rh+4)+10;
      const canReplay=s.isHost&&s.players.filter(p=>p.connected!==false&&!p.forfeited).length>=2;
      if(canReplay){
        button(a.x,y,a.w,43,'再来一局',()=>netCall(()=>{if(net.returnToLobby())net.start({seed:Math.floor(Math.random()*1e8)});}),{style:'primary'});
        const w=(a.w-8)/2;
        button(a.x,y+49,w,41,'返回房间',()=>netCall(()=>net.returnToLobby()));
        button(a.x+w+8,y+49,w,41,'离开房间',leaveRoom);
      }else{
        if(s.isHost)button(a.x,y,a.w,43,'返回房间',()=>netCall(()=>net.returnToLobby()),{style:'primary'});
        else txt(g,'等待房主返回房间',a.x+a.w/2,y+18,15,color.muted,550,'center');
        button(a.x,y+48,a.w,42,'离开房间',leaveRoom);
      }
      return;
    }
    if(s.phase==='searching'||s.phase==='joining'||s.phase==='idle'){
      toolbar('搜索房间',leaveRoom);const a=sceneIntro('同网房间','选择房间加入对战','');
      const rooms=s.rooms||[],pageSize=limit(Math.floor((a.h-52)/54),1,5);
      searchPage=Math.max(0,Math.min(searchPage,Math.ceil(rooms.length/pageSize)-1));
      const rh=limit((a.h-51)/pageSize-6,43,68);
      rooms.slice(searchPage*pageSize,searchPage*pageSize+pageSize).forEach((r,i)=>button(a.x,a.y+(rh+6)*i,a.w,rh,r.name||'墨潮房间',()=>netCall(()=>net.join(r.id)),{detail:(r.count||0)+'/4 人  ·  '+(r.phase==='lobby'?'等候中':'对局中')+'  ·  '+String(r.id).slice(-4).toUpperCase(),enabled:s.phase!=='joining'&&r.count<4&&r.phase==='lobby'}));
      if(!rooms.length){
        box(g,a.x,a.y,a.w,86,traditional?2:7,color.card,color.line);
        wrap(g,'暂未发现房间。请让一部手机创建房间，并确认所有设备连接到同一可互访的 Wi-Fi。',a.x+14,a.y+22,a.w-28,14,22);
      }
      const y=a.y+(rooms.length?Math.min(rooms.length,pageSize)*(rh+6):92)+6;
      if(rooms.length>pageSize)button(a.x,y,a.w*.39,43,'下一页',()=>{searchPage=(searchPage+1)%Math.ceil(rooms.length/pageSize);},{style:'quiet'});
      const x=rooms.length>pageSize?a.x+a.w*.42:a.x;
      button(x,y,a.x+a.w-x,43,s.phase==='joining'?'正在加入…':'刷新列表',()=>netCall(()=>net.search()),{enabled:s.phase!=='joining',style:'primary'});return;
    }
    toolbar('房间等候室',backFromRoom);
    const a=sceneIntro('房间 '+String(s.roomId||'').slice(-4).toUpperCase(),'双泵潮湾  /  自由混战  /  2 分钟','');
    const ps=s.players||[],active=ps.filter(p=>p.connected!==false).sort((a,b)=>a.slot-b.slot);
    const rowH=limit((a.h-91)/4-4,31,62);
    for(let i=0;i<4;i++){
      const member=ps.find(p=>p.slot===i),y=a.y+i*(rowH+4);
      const n=member?active.findIndex(p=>p.id===member.id):-1,tint=color.teams[n]||color.muted;
      box(g,a.x,y,a.w,rowH,traditional?2:6,member?color.card:color.paper,color.line);
      if(member){g.fillStyle=tint;g.fillRect(a.x+1,y+5,3,rowH-10);}
      txt(g,serial(i+1),a.x+13,y+rowH/2,14,member?tint:color.muted,650);
      txt(g,member?(member.name||'墨客')+(member.id===s.selfId?'（你）':''):'空席',a.x+49,y+rowH/2,16,member?color.ink:color.muted,610,'left',a.w-151);
      if(member)txt(g,member.connected===false?'离线':(i===0?'房主 · ':'')+(['青潮','朱潮','金潮','紫潮'][n]||''),a.x+a.w-12,y+rowH/2,12,tint,620,'right');
    }
    const count=active.length,loading=s.phase==='loading',y=a.y+4*(rowH+4)+8;
    const clockText=Number.isFinite(s.countdownMs)?'倒数 '+Math.max(1,Math.ceil(s.countdownMs/1000))+' 秒':'正在准备…';
    if(s.isHost)button(a.x,y,a.w,45,loading?clockText:count<2?'至少需要 2 人':'开始对战',()=>netCall(()=>net.start({seed:Math.floor(Math.random()*1e8)})),{style:'primary',enabled:count>=2&&!loading});
    else txt(g,loading?clockText:'等待房主开始',a.x+a.w/2,y+21,17,color.teal,650,'center');
    txt(g,count+'/4 人已加入',a.x+a.w/2,y+62,13,color.muted,550,'center');
  }
  function message(text,name,event,now){
    feedback={text,until:now+1900};cue(name,event);
  }
  function acceptFrame(v,now) {
    const old=latest,seat=v.n.indexOf(roomState?.selfId);latest=v;field?.update(v,now);
    if(!old||v.tick<=old.tick||seat<0)return;
    const team=i=>i===seat?'我方':(['青潮','朱潮','金潮','紫潮'][i]||'对手');
    if(v.g!==old.g)message((v.g?'南':'北')+'闸已打开','gate',{gate:v.g},now);
    for(let i=0;i<v.pumps.length;i++){
      const owner=v.pumps[i][0];
      if(owner>=0&&owner!==old.pumps[i][0])message(team(owner)+'占领'+(v.pumps.length===3?['北','东南','西南'][i]:(i?'东':'西'))+'泵','pump',{seat:owner,pump:i},now);
    }
    if(v.crystal>=0&&v.crystal!==old.crystal)message(team(v.crystal)+'触发凝潮晶','freeze',{seat:v.crystal},now);
    const converted=v.ranks.find(r=>r.seat===seat)?.converted;
    const previous=old.ranks.find(r=>r.seat===seat)?.converted;
    if(Number.isFinite(converted)&&Number.isFinite(previous))captureBase+=Math.max(0,converted-previous);
    if(captureBase>=8&&now-captureAt>1900){cue('convert',{seat,count:captureBase});captureAt=now;captureBase=0;}
    if(old.c[seat]>0&&!v.c[seat])message('我方墨滴耗尽，进入观战','lose',{seat},now);
  }
  function drawFight(s) {
    if(field&&latest){g.save();field.draw(g,lanView,clock);g.restore();}
    else txt(g,'正在同步战场…',viewW/2,viewH/2,17,color.muted,550,'center');
    toolbar('双泵潮湾',backFromRoom,true);
    const cd=Math.ceil(latest?.gateCooldown||0),me=latest?.n?.indexOf(s.selfId);
    const alive=me===undefined||me<0||latest.c[me]>0,w=viewW<400?110:122, x=viewW-w-12,y=viewH-55;
    button(x,y,w,44,cd?'闸门 '+cd+' 秒':'切换闸门',()=>net?.sendInput({gate:true}),{style:'primary',enabled:alive&&!cd,icon:'gate',cueName:null});
    const hint=alive?'单指引流  ·  双指分流':'观战中',hw=alive?146:75;
    box(g,10,viewH-42,hw,28,traditional?2:6,color.overlay,color.line);
    txt(g,hint,10+hw/2,viewH-28,12,color.muted,580,'center');
    if(feedback&&clock<feedback.until){
      const ew=limit(feedback.text.length*14+20,110,236);
      box(g,(viewW-ew)/2,viewH-93,ew,29,traditional?2:7,color.overlay,color.teal);
      txt(g,feedback.text,viewW/2,viewH-78,13,color.teal,650,'center');
    }
  }
  function sendAim(){
    if(!field||!net||roomState?.phase!=='playing')return;
    const packet=field.touch(Array.from(touches.values()),lanView);
    if(packet)net.sendInput(packet);
  }
  function paintSolo(){
    const classic=stage<0,b=battle,ready=soloMode==='ready',ending=soloMode==='end';
    head((classic?'经典':serial(stage+1))+'  '+b.level.name,()=>{if(soloMode==='play'){soloMode='pause';resetTouches();cue('stop');}else go('atlas');});
    txt(g,'青墨 '+b.counts[0],21,76,15,color.teal,680);txt(g,Math.ceil(b.remaining)+' 秒',200,76,16,color.ink,700,'center');txt(g,'橘墨 '+b.counts[1],378,76,15,color.teams[1],680,'right');
    g.save();g.translate(arena.x,arena.y);drawArena(g,b,b.world,ink,b.elapsed,soloMode,aimed,touches.size>0);g.restore();
    if(ready||ending||soloMode==='pause'){
      box(g,28,214,344,248,traditional?3:12,color.card,color.line);
      const title=ready?b.level.name:ending?(b.winner===0?'海域已突破':b.winner===-1?'势均力敌':b.trial?.failureTitle||'挑战结束'):'已暂停';
      txt(g,title,48,254,26,color.teal,750);
      wrap(g,ready?(b.level.brief||'引流夺取潮泵，限时结束时占据更多墨量。'):ending?(classic?'青墨 '+b.counts[0]+'  ·  橘墨 '+b.counts[1]:b.objectiveText):b.level.objective||'双泵回廊',48,300,302,14,23);
      button(45,384,310,53,ready?'开始引流':ending?(b.winner===0&&stage>=0&&stage<19?'下一关':'重新挑战'):'继续对局',()=>{
        if(ready||soloMode==='pause'){soloMode='play';acc=0;cue('start',{resume:!ready});return;}
        beginStage(b.winner===0&&stage>=0&&stage<19?stage+1:stage);},{style:'primary'});
    }
    wrap(g,classic?'占泵增殖，包夹同化敌墨。': b.objectiveText,22,625,355,14,21);
    if(soloMode==='play'){
      button(20,670,105,44,'暂停',()=>{soloMode='pause';resetTouches();cue('stop');},{style:'quiet'});
      if(b.gates.length||b.trial?.action){const cd=Math.ceil(b.gateCooldown);button(176,670,203,44,cd?'闸门 '+cd+' 秒':b.trial?.actionLabel||'切换闸门',()=>b.toggleGate(),{style:'primary',enabled:!cd&&!b.trial?.actionDisabled});}
    }else{button(20,670,145,44,'返回关卡',()=>go('atlas'),{style:'quiet'});if(soloMode==='pause'||ending)button(213,670,166,44,'重新开始',()=>beginStage(stage));}
  }
  function paintAtlas(){
    head('单机航线图',()=>go('home'));
    txt(g,['初识潮汐','战役深水区','机关试炼','潮路终章'][tab],23,88,29,color.ink,730);
    txt(g,'已通关 '+best.filter(Boolean).length+' / '+single.LEVELS.length,25,125,14,color.muted);
    single.LEVELS.slice(tab*5,tab*5+5).forEach((l,i)=>{const idx=tab*5+i;button(21,158+i*81,358,68,serial(idx+1)+'  '+l.name+(best[idx]?'  ✓':''),()=>beginStage(idx),{detail:l.objective});});
    for(let i=0;i<4;i++)button(21+i*91,589,84,42,serial(i*5+1)+'–'+serial(i*5+5),()=>{tab=i;},{style:i===tab?'primary':'quiet'});
    button(23,658,354,43,'经典模式 · 双泵回廊',()=>beginStage(-1),{style:'quiet'});
  }
  function render(){
    dirty=false;buttons=[];transform();
    g.setTransform(dpr,0,0,dpr,0,0);g.fillStyle=color.paper;g.fillRect(0,0,width,height);
    g.translate(ox,oy);g.scale(scale,scale);
    if(screen==='home'||screen==='network')menuPage(screen==='home');
    else if(screen==='atlas')paintAtlas();else if(screen==='solo')paintSolo();else if(screen==='room')roomsPage();
    if(info&&Date.now()<infoUntil){
      const w=Math.min(405,viewW-24),x=(viewW-w)/2,y=viewH-70;
      box(g,x,y,w,58,traditional?3:7,color.overlay,color.gold);
      wrap(g,info,x+12,y+19,w-24,13,19,color.ink);
    }else info='';
    if(controls)controls(buttons.map(b=>({...b,x:ox+b.x*scale,y:oy+b.y*scale,width:b.width*scale,height:b.height*scale})),screen);
  }
  function pointer(type,id,x,y){
    if(!display)return;
    if(dirty)render();
    const p={x:(x-ox)/scale,y:(y-oy)/scale};
    if(type==='down'){
      const b=buttons.findLast?buttons.findLast(v=>inside(p,v)):[...buttons].reverse().find(v=>inside(p,v));
      if(b){presses.set(id,b.enabled?b:null);return;}
      if(screen==='solo'&&soloMode==='play'&&inside(p,arena)||screen==='room'&&roomState?.phase==='playing'&&!confirmLeave&&inside(p,lanView)){
        touches.set(id,p);if(screen==='solo')steerSolo();else sendAim();
        if(touches.size===2||Date.now()-lastTouchCue>180){cue(touches.size>1?'split':'target');lastTouchCue=Date.now();}}
    }else if(type==='move'&&touches.has(id)){touches.set(id,p);if(screen==='solo')steerSolo();else sendAim();}
    else if(type==='up'||type==='cancel'){
      const action=presses.get(id);presses.delete(id);
      if(touches.has(id)){touches.delete(id);if(screen==='solo')steerSolo();else if(touches.size)sendAim();else field?.touch([],lanView);}
      if(type==='up'&&action&&inside(p,action)){
        const current=buttons.find(b=>b.title===action.title&&b.enabled&&inside(p,b));
        if(current){if(current.cueName)cue(current.cueName);current.act();dirty=true;}
      }
    }
  }
  function frame(now=Date.now()){
    if(!display)return;
    clock=now;const dt=prev?Math.max(0,Math.min(.18,(now-prev)/1000)):0;prev=now;
    if(net){net.tick();roomState=net?.getState()||null;if(roomState?.phase==='loading')dirty=true;}
    if(screen==='solo'&&soloMode==='play'){
      acc+=dt;while(acc>=STEP&&battle.winner===null){battle.step(STEP);acc-=STEP;}
      if(battle.winner!==null)soloEnd();dirty=true;
    }
    if(screen==='room'&&roomState?.phase==='playing'){
      if(!confirmLeave&&now-inputAt>=72){sendAim();inputAt=now;}
      if(sim){
        simAcc+=dt;while(simAcc>=STEP&&!sim.finished){sim.step(STEP);simAcc-=STEP;}
        const broadcast=now-sendAt>=66||!latest||sim.finished;
        if(broadcast||now-localAt>=33){
          acceptFrame(sim.snapshot(),now);localAt=now;
          if(broadcast){net.publishFrame(latest);sendAt=now;}
          if(sim.finished){const rows=latest.ranks.map(r=>({...r,name:roomState.players.find(p=>p.id===r.id)?.name}));net.finish({ranks:rows,reason:latest.reason});}
        }
      }
      dirty=true;
    }
    if(info&&now>=infoUntil)dirty=true;
    if(dirty)render();
  }
  function visibility(v){
    display=v;prev=0;resetTouches();
    if(!v){
      hiddenAt=Date.now();cue('stop');
      if(screen==='solo'&&soloMode==='play')soloMode='pause';
    }else if(hiddenAt){
      if(roomState?.isHost&&Date.now()-hiddenAt>=5000){
        dropNet();go('network');notify('房主长时间离开，房间已关闭。可重新建房。');
      }
      if(roomState?.phase==='playing')cue('start',{resume:true});
      hiddenAt=0;
    }
    dirty=true;
  }
  return {frame,resize,pointer,visibility,redraw:()=>{dirty=true;},getScreen:()=>screen,getSkin:()=>skin,setSkin,getSound:()=>sound,setSound};
}
module.exports={createShell};
