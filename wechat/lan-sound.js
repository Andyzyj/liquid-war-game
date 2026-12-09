'use strict';

function createSound(wx, initial) {
  const clips=new Map(), last=new Map();
  let enabled=initial, playing=false;
  function player(key) {
    if (!enabled || !wx.createInnerAudioContext) return null;
    if (clips.has(key)) return clips.get(key);
    try {
      const sound=wx.createInnerAudioContext();
      sound.src='assets/sound/'+key+'.wav';
      sound.loop=key==='sea';
      clips.set(key,sound);
      return sound;
    } catch { return null; }
  }
  function stop() {
    playing=false;
    for (const sound of clips.values()) { try {sound.stop();} catch {} }
  }
  function cue(key) {
    if(key==='stop'){stop();return;}
    if(key==='start'||key==='resume'){
      playing=true;
      player('sea')?.play();
      if(key==='resume')return;
    }
    if(key==='lose'||key==='win'||key==='pause'){playing=false;clips.get('sea')?.stop();}
    if(!enabled)return;
    const now=Date.now();
    if(now-(last.get(key)||0)<(key==='target'?150:75))return;
    last.set(key,now);
    const sound=player(key);
    if(sound){try{sound.seek?.(0);sound.play();}catch{}}
    if(['pump','gate','freeze','split','convert'].includes(key)) {
      try {wx.vibrateShort?.({type:key==='gate'?'medium':'light'});} catch {}
    }
  }
  return {cue,stop,setEnabled(v){const inRound=playing;enabled=!!v;if(!enabled){stop();playing=inRound;}else if(playing)player('sea')?.play();}};
}
module.exports={createSound};
