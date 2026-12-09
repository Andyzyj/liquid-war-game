'use strict';

// Transport contract: bind(port) returns the bound port (or a promise); port 0
// requests an ephemeral port. onMessage(fn) delivers {address, port, data}.
// send(address, port, Uint8Array) preserves one datagram. A browser relay must
// forward 255.255.255.255 to every other endpoint bound to the destination port.
// close() releases the endpoint; the same transport can be bound again.
const LanRoom = (() => {
  const PORT = 39137;
  const BROADCAST = '255.255.255.255';
  const VERSION = 2;
  const DROP_AFTER = 1600;
  const GRACE = 5000;
  const LOAD_LIMIT = 12000;
  const COUNTDOWN = 2000;
  const SHARD = 1100;
  const GROUP = 6;
  const HEADER = 24;
  const MAX_FRAME = 128 * 1024;
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  const decoder = typeof TextDecoder === 'function' ? new TextDecoder() : null;

  function utf8(text) {
    if (encoder) return encoder.encode(text);
    const str = unescape(encodeURIComponent(text));
    const bytes = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i);
    return bytes;
  }
  function fromUtf8(bytes) {
    if (decoder) return decoder.decode(bytes);
    let str = '';
    for (let i = 0; i < bytes.length; i += 4096) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
    return decodeURIComponent(escape(str));
  }
  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return null;
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
  const label = (value, fallback) => String(value || fallback).slice(0, 22);
  const at = (a, b) => a && b && a.port === b.port && a.address === b.address;
  const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 50;

  // Short literal runs and backward references compress repeated JSON keys and
  // coordinates, without platform-specific zlib dependencies or shared history.
  function pack(src) {
    if (src.length < 100) return src;
    const index = new Int32Array(8192);
    const out = new Uint8Array(src.length + Math.ceil(src.length / 128) + 12);
    let write = 0, i = 0, literal = 0;
    function flush(end) {
      while (literal < end) {
        const count = Math.min(end - literal, 128);
        out[write++] = count - 1;
        out.set(src.subarray(literal, literal + count), write);
        write += count;
        literal += count;
      }
    }
    while (i + 4 <= src.length) {
      const hash = ((src[i] * 317 + src[i+1] * 263 + src[i+2] * 29) ^ src[i+3]) & 8191;
      const prev = index[hash] - 1;
      index[hash] = i + 1;
      let n = 0;
      if (prev >= 0 && i - prev <= 65535) {
        while (n < 130 && i + n < src.length && src[prev+n] === src[i+n]) n++;
      }
      if (n < 4) { i++; continue; }
      flush(i);
      const offset = i - prev;
      out[write++] = 128 + n - 3;
      out[write++] = offset >>> 8;
      out[write++] = offset & 255;
      i += n;
      literal = i;
    }
    flush(src.length);
    return write < src.length ? out.subarray(0, write) : src;
  }
  function unpack(src, rawSize) {
    const out = new Uint8Array(rawSize);
    let i = 0, j = 0;
    while (i < src.length) {
      const token = src[i++];
      if (token < 128) {
        const n = token + 1;
        if (i + n > src.length || j + n > rawSize) return null;
        out.set(src.subarray(i, i+n), j);
        i += n; j += n;
      } else {
        if (i + 2 > src.length) return null;
        const distance = src[i++] * 256 + src[i++];
        const n = token - 128 + 3;
        if (!distance || distance > j || j + n > rawSize) return null;
        for (let k = 0; k < n; k++, j++) out[j] = out[j-distance];
      }
    }
    return j === rawSize ? out : null;
  }
  function framePackets(frame, epoch, seq) {
    const json = JSON.stringify(frame);
    if (typeof json !== 'string' || json.length > MAX_FRAME) throw Error('战场快照超过上限或无法编码');
    const raw = utf8(json);
    if (raw.length > MAX_FRAME) throw Error('战场快照超过上限');
    const packed = pack(raw);
    const count = Math.ceil(packed.length / SHARD), packets = [];
    function packet(body, index, parity) {
      const data = new Uint8Array(HEADER + body.length);
      data[0] = 215; data[1] = VERSION; data[2] = packed !== raw ? 1 : 0; data[3] = parity ? 1 : 0;
      const h = new DataView(data.buffer);
      h.setUint32(4, epoch); h.setUint32(8, seq); h.setUint32(12, packed.length);
      h.setUint32(16, raw.length); h.setUint16(20, index);
      data.set(body, HEADER);
      packets.push(data);
    }
    for (let start = 0; start < count; start += GROUP) {
      const parity = new Uint8Array(Math.min(SHARD, packed.length));
      for (let i = start; i < Math.min(count, start + GROUP); i++) {
        const block = packed.subarray(i*SHARD, (i+1)*SHARD);
        packet(block, i, false);
        for (let j = 0; j < block.length; j++) parity[j] ^= block[j];
      }
      packet(parity, start / GROUP, true);
    }
    return packets;
  }
  function readShard(bytes, frames, epoch, lastSeq, now) {
    if (bytes.length <= HEADER || bytes.length > HEADER + SHARD || bytes[1] !== VERSION || bytes[2] > 1 || bytes[3] > 1) return;
    const h = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const seq = h.getUint32(8), size = h.getUint32(12), raw = h.getUint32(16), index = h.getUint16(20);
    if (h.getUint32(4) !== epoch || seq <= lastSeq || !size || size > MAX_FRAME || raw < size || raw > MAX_FRAME) return;
    const count = Math.ceil(size / SHARD), groups = Math.ceil(count / GROUP);
    const parity = Boolean(bytes[3]), part = bytes.subarray(HEADER);
    const expected = parity ? Math.min(size, SHARD) : Math.min(size-index*SHARD, SHARD);
    if (part.length !== expected || index >= (parity ? groups : count)) return;
    let f = frames.get(seq);
    if (!f) {
      for (const [key, old] of frames) if (now-old.born > 800 || seq-key > 3) frames.delete(key);
      if (frames.size >= 4) {
        const min = Math.min(...frames.keys());
        if (seq < min) return;
        frames.delete(min);
      }
      f = {size,raw,compressed:bytes[2],data:new Array(count),parity:new Map(),seen:0,born:now};
      frames.set(seq,f);
    }
    if (f.size !== size || f.raw !== raw || f.compressed !== bytes[2]) return;
    const group = parity ? index : Math.floor(index / GROUP);
    if (parity) f.parity.set(group,part);
    else if (!f.data[index]) { f.data[index] = part; f.seen++; }
    if (f.parity.has(group)) {
      let missing = -1, total = 0;
      const start = group*GROUP, end = Math.min(count,start+GROUP);
      for (let k=start;k<end;k++) if (!f.data[k]) { total++; missing=k; }
      if (total === 1) {
        const recovered = f.parity.get(group).slice();
        for (let k=start;k<end;k++) if (k !== missing) {
          const b = f.data[k];
          for (let j=0;j<b.length;j++) recovered[j] ^= b[j];
        }
        f.data[missing] = recovered.subarray(0, Math.min(SHARD, size-missing*SHARD));
        f.seen++;
      }
    }
    if (f.seen !== count) return;
    const data = new Uint8Array(size);
    for (let i=0;i<count;i++) data.set(f.data[i], i*SHARD);
    frames.delete(seq);
    const decoded = f.compressed ? unpack(data,raw) : (raw === size ? data : null);
    if (decoded) {
      const frame = JSON.parse(fromUtf8(decoded));
      for (const key of frames.keys()) if (key <= seq) frames.delete(key);
      return {seq,frame,time:now};
    }
  }

  function createWxTransport(api) {
    const wxApi = api || (typeof wx !== 'undefined' ? wx : null);
    let socket = null, listener = null, errorListener = null;
    return {
      bind(port) {
        if (!wxApi || typeof wxApi.createUDPSocket !== 'function') throw Error('当前微信版本未提供局域网 UDP，请更新微信后重试');
        if (socket) this.close();
        const sock = socket = wxApi.createUDPSocket();
        try {
          sock.onMessage(msg => {
            if (sock !== socket || !listener || !msg.remoteInfo) return;
            const data = asBytes(msg.message);
            if (data) listener({address: msg.remoteInfo.address, port: msg.remoteInfo.port, data});
          });
          sock.onError(err => { if (sock === socket && errorListener) errorListener(err); });
          return port ? sock.bind(port) : sock.bind();
        } catch (e) { this.close(); throw e; }
      },
      onMessage(fn) { listener = fn; },
      onError(fn) { errorListener = fn; },
      send(address, port, value) {
        if (!socket) return;
        const data = asBytes(value);
        const message = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength ? data.buffer : data.slice().buffer;
        socket.send({address, port, message, setBroadcast: address === BROADCAST});
      },
      close() {
        const active = socket;
        socket = null;
        if (active) { try { active.close(); } catch (_) {} }
      }
    };
  }

  function createLanRoom(options = {}) {
    const transport = options.transport || createWxTransport();
    const now = options.now || Date.now;
    const selfId = uid(), token = uid() + uid();
    const selfName = label(options.name,'玩家');
    const listeners = new Map(), rooms = new Map(), peers = new Map(), shards = new Map();
    let generation=0, bound=false, phase='idle', isHost=false, roomId='', roomName='', remote=null;
    let matchId='', epoch=0, config=null, result=null, lastCompleted=null, reportedMatch='', revision=0, lastRevision=-1;
    let lastHost=0, lastPulse=-Infinity, lastSearch=-Infinity, loadAt=0, localReady=false, joinedAt=0;
    let countdownId='', countdownEnd=null, startedAt=-Infinity;
    let frameSeq=0, lastFrameSeq=0, lastFrameAt=-Infinity, frames=[];
    let aimSeq=0, pendingAim=null;
    let nextInput=1, pending=[], lastInputAt=-Infinity, lastErrorAt=-Infinity;

    function on(type,fn) {
      if (!listeners.has(type)) listeners.set(type,new Set());
      listeners.get(type).add(fn);
      return () => listeners.get(type).delete(fn);
    }
    function emit(type,payload) {
      const group = listeners.get(type);
      if (group) for (const fn of [...group]) fn(payload);
    }
    function report(message) { emit('error',{message:String(message)}); }
    function sendData(dest,data) {
      if (!bound || !dest) return;
      try { transport.send(dest.address,dest.port,data); }
      catch (e) {
        if (now() - lastErrorAt > 1800) { lastErrorAt=now(); report(e.message || '局域网发包失败'); }
      }
    }
    function message(dest,type,body={}) {
      const data = utf8(JSON.stringify({v:VERSION,t:type,r:roomId,...body}));
      if (data.length <= 12000) sendData(dest,data);
    }
    function mySlot() { return peers.get(selfId)?.slot ?? -1; }
    function members() {
      return [...peers.values()].sort((a,b)=>a.slot-b.slot).map(p=>({
        id:p.id,name:p.name,slot:p.slot,connected:p.connected,ready:!!p.ready,forfeited:!!p.forfeited
      }));
    }
    function countdownMs() { return phase==='loading' && countdownEnd!==null ? Math.max(0,countdownEnd-now()) : null; }
    function getState() {
      return {phase,isHost,selfId,slot:mySlot(),roomId,roomName,
        rooms:[...rooms.values()].map(({last,...entry})=>({...entry})),
        players:members(),config,matchId,result,countdownMs:countdownMs()};
    }
    function state() { emit('state',getState()); }
    function getFrames() { return frames.slice(); }
    function clearRound() {
      countdownId=''; countdownEnd=null; startedAt=-Infinity;
      frameSeq=0; lastFrameSeq=0; lastFrameAt=-Infinity; shards.clear(); frames=[];
      aimSeq=0; pendingAim=null; nextInput=1; pending=[]; lastInputAt=-Infinity; localReady=false;
      for (const p of peers.values()) { p.inputSeq=0; p.aimSeq=0; p.waiting=new Map(); p.ready=false; p.countdownAck=''; }
    }
    function reset() {
      generation++; bound=false;
      try { transport.close(); } catch (_) {}
      clearRound(); rooms.clear(); peers.clear();
      phase='idle'; isHost=false; roomId=''; roomName=''; remote=null;
      matchId=''; epoch=0; config=null; result=null; lastCompleted=null; reportedMatch=''; revision=0; lastRevision=-1;
      lastPulse=-Infinity; lastSearch=-Infinity; lastErrorAt=-Infinity;
    }
    function closed(msg) {
      reset(); state(); emit('closed',{message:msg});
    }
    function hostState(dest) {
      message(dest,'state',{name:roomName,phase,revision,matchId,epoch,config,result,countdownId,countdownMs:countdownMs(),lastCompleted:phase==='results'?null:lastCompleted,players:members()});
    }
    function broadcastState() {
      lastPulse=now();
      for (const p of peers.values()) if (p.id !== selfId && !p.forfeited) hostState(p.endpoint);
    }
    function changed() { revision++; broadcastState(); state(); }
    function makePeer(id,name,slot,secret,endpoint) {
      return {id,name:label(name,'玩家'),slot,secret,endpoint,seen:now(),connected:true,ready:false,
        forfeited:false,inputSeq:0,aimSeq:0,waiting:new Map()};
    }
    async function setup(hosting,name) {
      leave();
      const attempt=++generation;
      try {
        const port=await transport.bind(hosting?PORT:0);
        if (attempt!==generation) return false;
        if (!Number.isInteger(port) || port<1 || port>65535) throw Error('无法绑定局域网通信端口');
        bound=true; isHost=hosting;
        if (hosting) {
          roomId=uid(); roomName=label(name,selfName+'的房间'); phase='lobby';
          peers.set(selfId,makePeer(selfId,selfName,0,token,null));
          changed();
        } else {
          phase='searching'; discover(); state();
        }
        return true;
      } catch (e) {
        if (attempt===generation) { reset(); state(); report(e.message || '房间网络初始化失败'); }
        return false;
      }
    }
    function host(name) { return setup(true,name); }
    function discover() { lastSearch=now(); message({address:BROADCAST,port:PORT},'find'); }
    function search() {
      if (phase==='searching') { discover(); return Promise.resolve(true); }
      return setup(false);
    }
    function requestJoin() { message(remote,'join',{id:selfId,k:token,name:selfName}); }
    function join(id) {
      const room=rooms.get(id);
      if (phase!=='searching' || !room || room.count>=4 || room.phase!=='lobby') return false;
      roomId=id; roomName=room.name; remote={address:room.address,port:room.port};
      phase='joining'; joinedAt=now(); lastHost=joinedAt; lastPulse=joinedAt;
      requestJoin(); state(); return true;
    }
    function cancelLoading() {
      phase='lobby'; matchId=''; epoch=0; config=null; clearRound(); changed();
    }
    function start(settings={}) {
      if (!isHost || phase!=='lobby') return false;
      refreshPresence();
      const online=members().filter(p=>p.connected);
      if (online.length<2 || online.length>4) return false;
      for (const p of [...peers.values()]) if (!p.connected) { message(p.endpoint,'denied',{reason:'房间已进入对局'}); peers.delete(p.id); }
      clearRound(); config=settings; result=null; matchId=uid();
      epoch=(Math.random()*4294967295 >>> 0) || 1; loadAt=now(); phase='loading'; changed();
      emit('loading',{config,matchId}); return true;
    }
    function attemptStart() {
      if (phase!=='loading') return;
      const ps=[...peers.values()];
      if (ps.length<2 || ps.some(p=>!p.connected || !p.ready)) return;
      const t=now();
      if (countdownEnd!==null && t<countdownEnd) return;
      if (countdownEnd===null || ps.some(p=>p.id!==selfId && p.countdownAck!==countdownId)) {
        // If a device never received the countdown, announce a fresh deadline
        // to everyone instead of letting the host enter a match by itself.
        countdownId=uid(); countdownEnd=t+COUNTDOWN; changed(); return;
      }
      startedAt=t; phase='playing'; changed(); emit('start',{config,matchId});
    }
    function ready() {
      if (phase!=='loading') return false;
      localReady=true;
      if (isHost) {
        const p=peers.get(selfId);
        if (!p.ready) { p.ready=true; changed(); }
        attemptStart();
      } else message(remote,'ready',{id:selfId,k:token,matchId});
      return true;
    }
    function sendPending() {
      if (!pending.length && !pendingAim) return;
      lastInputAt=now();
      // Do not cross the practical datagram MTU. Send separately for larger inputs.
      let batch=[], chars=0;
      for (const cmd of pending.slice(0,12)) {
        if (batch.length && chars+cmd.bytes>850) { sendBatch(); }
        batch.push([cmd.seq,cmd.input]); chars+=cmd.bytes;
      }
      if (batch.length || pendingAim) sendBatch();
      function sendBatch() {
        message(remote,'input',{id:selfId,k:token,matchId,commands:batch,aim:pendingAim});
        batch=[]; chars=0;
      }
    }
    function sendInput(input) {
      if (phase!=='playing') return false;
      if (isHost) { emit('input',{playerId:selfId,slot:mySlot(),input}); return true; }
      // Drag samples describe the desired position now. A lost move must never
      // delay a later turn or make a player replay old finger positions.
      if (input && Object.keys(input).length===1 && Array.isArray(input.targets)
          && input.targets.length>0 && input.targets.length<=2
          && input.targets.every(p=>p && Number.isFinite(p.x) && Number.isFinite(p.y))) {
        const first = !pendingAim;
        pendingAim={seq:++aimSeq,targets:input.targets.map(p=>({x:p.x,y:p.y}))};
        if (first || now()-lastInputAt>=24) sendPending();
        return true;
      }
      const serialized=JSON.stringify(input);
      if (typeof serialized!=='string' || serialized.length>1400 || pending.length>=128) return false;
      pending.push({seq:nextInput++,input,bytes:utf8(serialized).length+12});
      if (now()-lastInputAt>=25 || pending.length===1) sendPending();
      return true;
    }
    function publishFrame(frame) {
      if (!isHost || phase!=='playing' || now()-lastFrameAt<63) return false;
      lastFrameAt=now();
      let packets;
      try { packets=framePackets(frame,epoch,++frameSeq); } catch(e) { report(e.message); return false; }
      for (const p of peers.values()) if (p.connected && p.id!==selfId) for (const packet of packets) sendData(p.endpoint,packet);
      return true;
    }
    function finish(value) {
      if (!isHost || phase!=='playing') return false;
      result=value; lastCompleted={matchId,result}; phase='results'; changed(); emit('result',result); return true;
    }
    function returnToLobby() {
      if (!isHost || phase!=='results') return false;
      for (const [id,p] of peers) if (!p.connected || p.forfeited) peers.delete(id);
      phase='lobby'; config=null; result=null; matchId=''; epoch=0; clearRound(); changed(); return true;
    }
    function leave() {
      if (bound && isHost) for (const p of peers.values()) if (p.endpoint) {
        for (let n=0;n<2;n++) message(p.endpoint,'bye');
      }
      if (bound && !isHost && remote) for (let n=0;n<2;n++) message(remote,'leave',{id:selfId,k:token});
      const active=phase!=='idle';
      reset(); if (active) state();
    }
    function departed(p) {
      if (p.forfeited) return;
      p.connected=false; p.forfeited=true; p.ready=false;
      const note={playerId:p.id,id:p.id,slot:p.slot};
      if (phase==='lobby' || phase==='loading') peers.delete(p.id);
      if (phase==='loading') cancelLoading();
      else changed();
      emit('departed',note);
    }
    function acceptJoin(m,src) {
      if (!validId(m.id) || !validId(m.k) || m.id===selfId) return;
      const p=peers.get(m.id);
      if (p) {
        if (p.secret===m.k && !p.forfeited && now()-p.seen>=GRACE) departed(p);
        if (p.secret!==m.k || p.forfeited) { message(src,'denied',{reason:'原席位已失效'}); return; }
        p.endpoint=src; p.seen=now();
        if (!p.connected) { p.connected=true; changed(); } else hostState(src);
        return;
      }
      if (phase!=='lobby' || peers.size>=4) {
        message(src,'denied',{reason:phase==='lobby'?'房间已满':'对局已经开始'}); return;
      }
      const used=new Set(members().map(x=>x.slot)), slot=[1,2,3].find(x=>!used.has(x));
      if (slot===undefined) return;
      peers.set(m.id,makePeer(m.id,m.name,slot,m.k,src)); changed();
    }
    function hostReceive(m,src) {
      if (m.t==='find') {
        message(src,'offer',{name:roomName,count:peers.size,capacity:4,phase}); return;
      }
      if (m.r!==roomId) return;
      if (m.t==='join') { acceptJoin(m,src); return; }
      const p=peers.get(m.id);
      if (!p || p.id===selfId || p.secret!==m.k || p.forfeited || !at(p.endpoint,src)) return;
      if (now()-p.seen>=GRACE) { departed(p); message(src,'denied',{reason:'原席位已失效'}); return; }
      p.seen=now();
      if (m.t==='leave') { departed(p); return; }
      if (!p.connected) { p.connected=true; changed(); }
      if (m.t==='ping') { message(src,'pong',{revision}); return; }
      if (m.matchId!==matchId) return;
      if (m.t==='ready' && phase==='loading') {
        if (!p.ready) { p.ready=true; changed(); }
        attemptStart();
      } else if (m.t==='countAck' && phase==='loading' && countdownId && m.countdownId===countdownId) {
        p.countdownAck=countdownId;
      } else if (m.t==='input' && phase==='playing' && Array.isArray(m.commands)) {
        const aim=m.aim;
        if (aim && Number.isSafeInteger(aim.seq) && aim.seq>p.aimSeq && Array.isArray(aim.targets)
            && aim.targets.length>0 && aim.targets.length<=2 && aim.targets.every(point=>point && Number.isFinite(point.x) && Number.isFinite(point.y))) {
          p.aimSeq=aim.seq;
          emit('input',{playerId:p.id,slot:p.slot,input:{targets:aim.targets}});
        }
        for (const c of m.commands.slice(0,12)) {
          if (Array.isArray(c) && c.length===2 && Number.isInteger(c[0]) && c[0]>p.inputSeq && c[0]<=p.inputSeq+128) p.waiting.set(c[0],c[1]);
        }
        while (p.waiting.has(p.inputSeq+1)) {
          const seq=++p.inputSeq, input=p.waiting.get(seq);
          p.waiting.delete(seq); emit('input',{playerId:p.id,slot:p.slot,input});
        }
        message(src,'ack',{matchId,seq:p.inputSeq,aim:p.aimSeq});
      }
    }
    function backToSearch(reason) {
      roomId=''; roomName=''; remote=null; peers.clear(); matchId=''; epoch=0; config=null; result=null;
      clearRound(); phase='searching'; lastRevision=-1; discover(); state(); report(reason);
    }
    function receiveCountdown(m) {
      if (phase!=='loading' || m.matchId!==matchId || !validId(m.countdownId) ||
          !Number.isFinite(m.countdownMs) || m.countdownMs<0 || m.countdownMs>COUNTDOWN) return;
      // Relative bounds avoid comparing wall clocks across phones. A later,
      // slower duplicate cannot move the observed deadline further into the future.
      const estimate=now()+m.countdownMs;
      countdownEnd=countdownId===m.countdownId && countdownEnd!==null ? Math.min(countdownEnd,estimate) : estimate;
      countdownId=m.countdownId;
      message(remote,'countAck',{id:selfId,k:token,matchId,countdownId});
    }
    function applyState(m) {
      if (m.revision===lastRevision && phase==='loading') { receiveCountdown(m); return; }
      if (!Number.isInteger(m.revision) || m.revision<=lastRevision || !Array.isArray(m.players) ||
          m.players.length<1 || m.players.length>4 || !['lobby','loading','playing','results'].includes(m.phase)) return;
      const own=m.players.find(p=>p.id===selfId);
      if (!own) return;
      if (own.forfeited) { closed('重连时限已过，已离开本局'); return; }
      const previousPhase=phase, previousMatch=matchId;
      // A quick rematch can overtake a lost results announcement. The following
      // revision also carries the previous result for players of that match.
      if (m.lastCompleted && previousMatch && previousMatch===m.lastCompleted.matchId && reportedMatch!==previousMatch) {
        reportedMatch=previousMatch; emit('result',m.lastCompleted.result);
      }
      const departedPlayers=m.players.filter(p=>p.forfeited && !peers.get(p.id)?.forfeited);
      if (m.matchId!==matchId || m.phase==='lobby' && phase!=='lobby') clearRound();
      lastRevision=m.revision; phase=m.phase; matchId=m.matchId; epoch=m.epoch; roomName=m.name;
      config=m.config; result=m.result;
      peers.clear(); for (const p of m.players) peers.set(p.id,p);
      receiveCountdown(m); state();
      if (phase==='loading' && (previousPhase!=='loading' || previousMatch!==matchId)) emit('loading',{config,matchId});
      if (phase==='playing' && (previousPhase!=='playing' || previousMatch!==matchId)) emit('start',{config,matchId});
      if (phase==='results' && reportedMatch!==matchId) { reportedMatch=matchId; emit('result',result); }
      for (const p of departedPlayers) emit('departed',{playerId:p.id,id:p.id,slot:p.slot});
    }
    function remoteReceive(m,src) {
      if (m.t==='offer' && phase==='searching' && validId(m.r)) {
        const old=rooms.get(m.r);
        const entry={id:m.r,name:label(m.name,'房间'),count:m.count,capacity:4,address:src.address,port:src.port,phase:m.phase,last:now()};
        if (!Number.isInteger(m.count) || m.count<1 || m.count>4 || !['lobby','loading','playing','results'].includes(m.phase)) return;
        if (!old && rooms.size>=48) return;
        rooms.set(m.r,entry);
        if (!old || old.count!==entry.count || old.phase!==entry.phase || old.name!==entry.name) state();
        return;
      }
      if (!remote || !at(src,remote) || m.r!==roomId) return;
      lastHost=now();
      if (m.t==='bye') { closed('房主已关闭房间'); return; }
      if (m.t==='denied') {
        if (phase==='joining') backToSearch(m.reason||'无法加入房间');
        else closed(m.reason||'重连时限已过');
        return;
      }
      if (m.t==='state') applyState(m);
      if (m.t==='ack' && m.matchId===matchId && Number.isInteger(m.seq)) {
        pending=pending.filter(c=>c.seq>m.seq);
        if(pendingAim && m.aim===pendingAim.seq) pendingAim=null;
      }
    }
    transport.onMessage(({address,port,data})=>{
      const bytes=asBytes(data);
      if (!bound || !bytes?.length || typeof address!=='string' || !Number.isInteger(port)) return;
      const src={address,port};
      if (bytes[0]===215) {
        if (isHost || phase!=='playing' || !at(src,remote)) return;
        let item;
        try { item=readShard(bytes,shards,epoch,lastFrameSeq,now()); } catch (_) { return; }
        if (item) {
          lastHost=now(); lastFrameSeq=item.seq; frames.push(item); if (frames.length>2) frames.shift();
          emit('frame',item.frame);
        }
        return;
      }
      if (bytes[0]!==123 || bytes.length>12000) return;
      let m;
      try { m=JSON.parse(fromUtf8(bytes)); } catch (_) { return; }
      if (!m || m.v!==VERSION || typeof m.t!=='string') return;
      if (isHost) hostReceive(m,src); else remoteReceive(m,src);
    });
    if (transport.onError) transport.onError(e=>{
      if (bound && now()-lastErrorAt>1800) {
        lastErrorAt=now(); report((e && (e.errMsg||e.message)) || '局域网通信中断，请检查 Wi-Fi 与本地网络权限');
      }
    });
    function refreshPresence() {
      const t=now();
      for (const p of [...peers.values()]) {
        if (p.id===selfId || p.forfeited) continue;
        const age=t-p.seen;
        if (age>=GRACE) { departed(p); continue; }
        if (age>=DROP_AFTER && p.connected) {
          p.connected=false; p.ready=false;
          if (phase==='loading') cancelLoading();
          else changed();
        }
      }
    }
    function tick() {
      if (!bound) return;
      const t=now();
      if (phase==='searching') {
        let removed=false;
        for (const [id,room] of rooms) if (t-room.last>3800) { rooms.delete(id); removed=true; }
        if (removed) state();
        if (t-lastSearch>=700) discover();
        return;
      }
      if (isHost) {
        refreshPresence();
        if (phase==='loading') {
          if (t-loadAt>=LOAD_LIMIT) { cancelLoading(); report('有设备未完成开局同步，已返回房间'); }
          else attemptStart();
        }
        const pulse=phase==='playing' && t-startedAt<1500 ? 120 : phase==='loading' ? 280 : 750;
        if (t-lastPulse>=pulse) broadcastState();
        return;
      }
      if (!remote) return;
      if (phase==='joining' && t-joinedAt>4300) { backToSearch('房间未响应，请刷新后再试'); return; }
      if (t-lastHost>=GRACE+2000) { closed('与房主失去连接'); return; }
      if (t-lastPulse>=(phase==='joining' || phase==='loading'?275:550)) {
        lastPulse=t;
        if (phase==='joining' || t-lastHost>DROP_AFTER-300) requestJoin();
        else if (phase==='loading' && localReady) message(remote,'ready',{id:selfId,k:token,matchId});
        else message(remote,'ping',{id:selfId,k:token});
      }
      if (phase==='playing' && (pending.length || pendingAim) && t-lastInputAt>=55) sendPending();
    }
    return {host,search,join,start,ready,sendInput,publishFrame,finish,returnToLobby,leave,tick,getState,getFrames,on};
  }
  return {createLanRoom,createWxTransport,DISCOVERY_PORT:PORT};
})();
if (typeof module!=='undefined' && module.exports) module.exports=LanRoom;
