'use strict';
(() => {
  const overlay=document.getElementById('mode-screen'), btn=document.getElementById('choose-mode');
  const canvas=document.getElementById('mode-canvas'),access=document.getElementById('mode-controls');
  function browserTransport(){
    let session=null,stream=null,listener=()=>{},queue=[],flight=false,timer=0,generation=0;
    function close(){
      const old=session,tail=queue.slice(-24);generation++;session=null;stream?.close();stream=null;queue=[];clearTimeout(timer);timer=0;flight=false;
      if(old){
        const finalPackets=tail.length?fetch('/ink/send?t='+old.token,{method:'POST',body:JSON.stringify(tail),keepalive:true}).catch(()=>{}):Promise.resolve();
        finalPackets.then(()=>fetch('/ink/close?t='+old.token,{method:'POST',keepalive:true})).catch(()=>{});
      }
    }
    async function flush(){
      timer=0;if(!session||flight||!queue.length)return;
      const saving=session,version=generation;flight=true;
      const batch=queue.splice(0,150);
      try{await fetch('/ink/send?t='+saving.token,{method:'POST',body:JSON.stringify(batch),cache:'no-store'});}
      catch{}finally{if(generation===version){flight=false;if(queue.length)timer=setTimeout(flush,0);}}
    }
    return {async bind(port){
      close();const seq=generation;
      let reply;try{reply=await fetch('/ink/open?port='+port,{method:'POST'});if(!reply.ok)throw Error();reply=await reply.json();if(!reply.token)throw Error();}
      catch{throw Error('请先在电脑启动包内的局域网服务，再用手机打开终端显示的网址。');}
      if(generation!==seq){fetch('/ink/close?t='+reply.token,{method:'POST'}).catch(()=>{});throw Error('已取消搜索');}
      session=reply;stream=new EventSource('/ink/listen?t='+reply.token);
      stream.onmessage=e=>{let items;try{items=JSON.parse(e.data);}catch{return;}
        for(const [address,port,data] of items){const raw=atob(data);const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));listener({address,port,data:bytes});}};
      await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('房间服务连接超时')),4500);stream.onopen=()=>{clearTimeout(t);resolve();};});
      return reply.port;
    },onMessage(fn){listener=fn;},send(address,port,bytes){if(!session)return;
      let s='';for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);
      if(queue.length>=650)queue.shift();queue.push([address,port,btoa(s)]);
      if(!flight&&!timer)timer=setTimeout(flush,0);
    },close};
  }
  let visible=true, controlsKey='',shell;
  function showCampaign(){feedback('stop');visible=false;overlay.hidden=true;document.body.classList.remove('choosing-mode');document.getElementById('shell').inert=false;shell.visibility(false);window.dispatchEvent(new Event('resize'));btn.focus({preventScroll:true});}
  function showModes(){visible=true;overlay.hidden=false;document.body.classList.add('choosing-mode');document.getElementById('shell').inert=true;shell.setSkin(presentation.skin);shell.setSound(presentation.sound);shell.visibility(true);resize();shell.frame(Date.now());}
  function resize(){shell.resize(innerWidth,innerHeight,devicePixelRatio||1);}
  function mirror(items,screen){
    const key=JSON.stringify(items.map(b=>[b.title,b.x,b.y,b.width,b.height,b.enabled]))+screen;
    if(key===controlsKey)return;controlsKey=key;access.replaceChildren();
    for(const item of items){
      const el=document.createElement('button');el.type='button';el.textContent=item.title;
      el.disabled=!item.enabled;el.setAttribute('aria-label',item.title);
      Object.assign(el.style,{left:item.x+'px',top:item.y+'px',width:item.width+'px',height:item.height+'px'});
      el.onclick=()=>{const x=item.x+item.width/2,y=item.y+item.height/2;shell.pointer('down','key',x,y);shell.pointer('up','key',x,y);if(visible)shell.frame(Date.now());};access.append(el);
    }
  }
  const mods=window.InkLanModules;
  const presentation=window.InkTidePresentation, audio=presentation.audio;
  let inBattle=false, stopTimer=0;
  function feedback(name,event) {
    if(name==='start'&&event?.resume)name='resume';
    clearTimeout(stopTimer);
    if(name==='stop'){inBattle=false;audio.setActive(false);return;}
    if(name==='start'||name==='resume')inBattle=true;
    const ending=['win','lose','pause'].includes(name);
    if(!presentation.sound){if(ending)inBattle=false;return;}
    audio.setActive(true,inBattle);audio.unlock();
    if(name!=='resume')audio.cue(name);
    if(['pump','gate','split','freeze','convert'].includes(name)&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      try {navigator.vibrate?.(name==='gate'?17:9);} catch {}
    }
    if(ending)inBattle=false;
    if(!inBattle)stopTimer=setTimeout(()=>audio.setActive(false),ending?1200:220);
  }
  // These URLs come from the same style declarations used by the campaign.
  const css=getComputedStyle(document.documentElement);
  function cover(property){
    const match=css.getPropertyValue(property).trim().match(/^url\(["']?(.*?)["']?\)$/);
    if(!match)return null;
    const img=new Image();img.onload=()=>shell?.redraw();
    img.src=match[1];return img;
  }
  const covers={tech:cover('--tech-cover'),ink:cover('--ink-cover')};
  const river=document.getElementById('inkRiver');
  river.addEventListener('load',()=>shell?.redraw());
  shell=mods.shell.createShell({canvas,openWebCampaign:showCampaign,
    makeCanvas:(w,h)=>{const c=document.createElement('canvas');if(w&&h){c.width=w;c.height=h;}return c;},
    image:river,coverImage:skin=>covers[skin],skin:presentation.skin,sound:presentation.sound,
    onThemeChange:skin=>presentation.setSkin(skin),onSoundChange:value=>{
      presentation.setSound(value);
      if(value&&inBattle)feedback('resume');
    },
    onCue:feedback,createNet:name=>mods.room.createLanRoom({name,transport:browserTransport()}),
    networkHint:location.protocol==='file:'?'网页联机请先运行包内的「启动局域网」，再用各手机打开终端显示的网址。':'',
    read:k=>JSON.parse(localStorage.getItem(k)),write:(k,v)=>localStorage.setItem(k,JSON.stringify(v)),controls:mirror});
  btn.onclick=showModes;
  for(const [event,type] of [['pointerdown','down'],['pointermove','move'],['pointerup','up'],['pointercancel','cancel']])
    canvas.addEventListener(event,e=>{e.preventDefault();if(type==='down')canvas.setPointerCapture(e.pointerId);shell.pointer(type,e.pointerId,e.clientX,e.clientY);});
  document.addEventListener('visibilitychange',()=>{if(visible&&document.hidden)feedback('stop');shell.visibility(visible&&!document.hidden);});
  window.addEventListener('resize',resize);
  showModes();function tick(){if(visible&&!document.hidden)shell.frame(Date.now());requestAnimationFrame(tick);}requestAnimationFrame(tick);
})();
