'use strict';
// Run with `node tools/qa-room.cjs`. The deterministic run injects loss and
// reordering. The second run uses four actual Node UDP endpoints over loopback.
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const {createLanRoom,DISCOVERY_PORT} = require('../wechat/lan-room');

function simulatedNetwork() {
  let time=1000, nextPort=41000;
  const endpoints=new Map(), messages=[], blocked=new Set(), refused=new Set();
  const lastFragments=new Set();
  function make(address) {
    let port=0, receiver;
    const transport={
      bind(wanted) {port=wanted||nextPort++; endpoints.set(address,transport); return port;},
      onMessage(fn) {receiver=fn;},
      send(target,toPort,data) {
        for (const [ip,other] of endpoints) {
          if (ip===address || blocked.has(ip) || blocked.has(address) || other.port()!==toPort ||
              (target!=='255.255.255.255' && target!==ip)) continue;
          if (data[0]===123) {
            const m=JSON.parse(Buffer.from(data).toString());
            // Lose the first ready, first start-state, first result-state and
            // first input acknowledgment destined for one guest.
            const key=m.t==='state' ? (m.phase==='loading' && m.countdownId?'countdown':m.t+':'+m.phase) : m.t;
            if ((address==='guest1'&&['ready','countAck'].includes(key) || ip==='guest1'&&
                ['state:playing','state:results','ack','countdown'].includes(key)) && !refused.has(key)) {
              refused.add(key); continue;
            }
          } else if (ip==='guest1' && data[3]===0) {
            const h=new DataView(data.buffer,data.byteOffset,data.byteLength);
            const i=h.getUint16(20), key=h.getUint32(8)+':'+Math.floor(i/6);
            if (i%6===0 && !lastFragments.has(key)) {lastFragments.add(key); continue;}
          }
          const msg={address,port,data:data.slice()};
          messages.push(()=>other.deliver(msg));
        }
      },
      deliver(msg){receiver(msg);},
      port(){return port;},
      close(){endpoints.delete(address); port=0;}
    };
    return transport;
  }
  function flush() {
    let guard=0;
    while (messages.length && guard++<20000) messages.pop()();
    assert.ok(guard<20000);
  }
  const makeRoom = name=>createLanRoom({name,transport:make(name),now:()=>time+(name==='guest1'?1750000:0)});
  const clients = ['host','guest1','guest2','guest3','guest4'].map(makeRoom);
  function advance(ms=200) {
    for (let t=0;t<ms;t+=50) {time+=50; clients.forEach(c=>c.tick()); flush();}
  }
  return {clients,blocked,advance,flush};
}

async function simulate() {
  const {clients,blocked,advance,flush}=simulatedNetwork();
  const [host,a,b,c,d]=clients;
  const hostInputs=[],departed=[],guestFrames=[],errors=[];
  clients.forEach(client=>{
    client.on('error',e=>errors.push(e.message));
    client.on('loading',()=>client.ready());
  });
  host.on('input',e=>hostInputs.push(e)); host.on('departed',e=>departed.push(e));
  a.on('frame',frame=>guestFrames.push(frame));
  assert.ok(await host.host('测试房间')); assert.equal(host.start(),false);
  for (const client of clients.slice(1)) { assert.ok(await client.search()); }
  advance(800);
  const roomId=host.getState().roomId;
  clients.slice(1).forEach(client=>assert.deepEqual(client.getState().rooms.map(r=>r.id),[roomId]));
  assert.ok(a.join(roomId)); flush();
  assert.equal(host.getState().players.length,2);
  a.leave(); flush(); assert.equal(host.start(),false);
  assert.ok(await a.search()); advance(800);
  assert.ok(a.join(roomId)); flush();
  assert.ok(b.join(roomId)); flush();
  assert.ok(c.join(roomId)); flush();
  // d still has its earlier 1/4 offer. Host must reject it independently.
  assert.ok(d.join(roomId)); flush();
  assert.equal(d.getState().phase,'searching'); assert.ok(errors.includes('房间已满'));
  assert.equal(host.getState().players.length,4); assert.equal(a.start(),false);
  assert.ok(host.start({map:'test'}));
  assert.equal(host.getState().countdownMs,null);
  advance(1000);
  const remaining=host.getState().countdownMs;
  assert.ok(remaining>0 && remaining<2000);
  clients.slice(0,4).forEach(client=>{
    assert.equal(client.getState().phase,'loading');
    assert.equal(client.getState().countdownMs,remaining,'countdowns agree even if phone clocks differ');
  });
  c.leave(); flush();
  clients.slice(0,3).forEach(client=>{
    assert.equal(client.getState().phase,'lobby'); assert.equal(client.getState().countdownMs,null);
  });
  advance(2400); assert.equal(host.getState().phase,'lobby','old deadline cannot start cancelled match');
  assert.ok(await c.search()); advance(800); assert.ok(c.join(roomId)); flush();
  departed.length=0;
  assert.ok(host.start({map:'test'})); advance(1400);
  clients.slice(0,4).forEach(client=>assert.equal(client.getState().phase,'loading'));
  advance(1500);
  clients.slice(0,4).forEach(x=>assert.equal(x.getState().phase,'playing'));
  const commands=Array.from({length:18},(_,i)=>({action:'drag',x:i,y:i+1}));
  commands.forEach(m=>a.sendInput(m)); advance(1000);
  assert.deepEqual(hostInputs.map(e=>e.input),commands);
  // The final drag and a gate press survive loss while the queue drops the stale moves.
  blocked.add('guest1');
  for(let i=0;i<60;i++)a.sendInput({targets:[{x:i,y:20}]});
  a.sendInput({gate:true}); advance(100); blocked.delete('guest1'); advance(250);
  const tail=hostInputs.slice(commands.length).map(event=>event.input);
  assert.equal(tail.filter(v=>v.gate).length,1);
  assert.deepEqual(tail.filter(v=>v.targets),[{targets:[{x:59,y:20}]}]);
  const stableA=a.getState().slot;
  const frame={name:'墨测',points:Array.from({length:3900},(_,i)=>[i*19%1603,i*97%799,i%4])};
  assert.ok(JSON.stringify(frame).length>35000);
  assert.ok(host.publishFrame(frame)); flush();
  assert.deepEqual(guestFrames[0],frame);
  assert.equal(host.publishFrame(frame),false);
  advance(100); host.publishFrame({...frame,name:'第二帧'}); flush();
  assert.equal(a.getFrames().length,2); assert.equal(a.getFrames()[1].frame.name,'第二帧');
  blocked.add('guest1'); advance(2200);
  assert.equal(host.getState().players.find(p=>p.slot===stableA).connected,false);
  blocked.delete('guest1'); advance(1100);
  assert.equal(host.getState().players.find(p=>p.slot===stableA).connected,true);
  assert.equal(a.getState().slot,stableA);
  blocked.add('guest2'); advance(5600);
  assert.equal(departed.length,1); assert.equal(departed[0].slot,2);
  assert.ok(host.getState().players.find(p=>p.slot===2).forfeited);
  c.leave(); flush(); assert.equal(departed.length,2);
  assert.ok(host.finish({scores:[10,2,1,0]})); advance(1800);
  assert.equal(a.getState().phase,'results'); assert.deepEqual(a.getState().result,{scores:[10,2,1,0]});
  assert.ok(host.returnToLobby()); flush(); assert.equal(a.getState().phase,'lobby');
  assert.equal(host.getState().players.length,2); assert.ok(host.start()); advance(3100);
  assert.equal(a.getState().phase,'playing');
  host.leave(); flush(); assert.equal(a.getState().phase,'idle');
  assert.ok(await host.host()); assert.ok(await a.search()); advance(850);
  assert.ok(a.join(host.getState().roomId)); flush(); assert.equal(host.getState().players.length,2);
  clients.forEach(x=>x.leave());
  console.log('PASS deterministic five endpoints, 1/2/4 seats, full-room rejection, synchronized countdown/cancellation, reliable control/input, FEC frames, reconnect/forfeit and rematch');
}

function nodeTransport() {
  let socket, receive;
  return {
    onMessage(fn) {receive=fn;},
    bind(port) {
      socket=dgram.createSocket('udp4');
      const local=socket;
      local.on('message',(data,src)=>receive({address:src.address,port:src.port,data}));
      return new Promise((resolve,reject)=>{
        local.once('error',reject);
        local.bind(port,'127.0.0.1',()=>{local.off('error',reject); resolve(local.address().port);});
      });
    },
    send(address,port,data) {socket.send(data,port,address==='255.255.255.255'?'127.0.0.1':address);},
    close() {if (socket) {socket.close(); socket=null;}}
  };
}
async function loopback() {
  const clients=Array.from({length:4},(_,i)=>createLanRoom({name:'UDP'+i,transport:nodeTransport()}));
  const [host,...guests]=clients;
  const pump=setInterval(()=>clients.forEach(c=>c.tick()),30);
  async function wait(test) {
    const end=Date.now()+6500;
    while (!test() && Date.now()<end) await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(test(),'UDP condition timeout');
  }
  try {
    clients.forEach(c=>c.on('loading',()=>c.ready()));
    assert.ok(await host.host('UDP loopback'));
    assert.equal(DISCOVERY_PORT,39137);
    await Promise.all(guests.map(c=>c.search()));
    await wait(()=>guests.every(c=>c.getState().rooms.length));
    guests.forEach(c=>assert.ok(c.join(host.getState().roomId)));
    await wait(()=>host.getState().players.length===4 && guests.every(c=>c.getState().phase==='lobby'));
    assert.ok(host.start({map:'真实四端'}));
    await wait(()=>clients.every(c=>c.getState().phase==='playing'));
    const got=new Set();
    guests.forEach((c,i)=>c.on('frame',f=>{assert.equal(f.values.length,4000);got.add(i);}));
    host.publishFrame({values:Array.from({length:4000},(_,i)=>[i,i%327])});
    await wait(()=>got.size===3);
    host.finish({winner:0}); await wait(()=>guests.every(c=>c.getState().phase==='results'));
    console.log('PASS four real UDP sockets with loopback discovery, four-player launch, ~40 KB snapshot and results');
  } finally {clearInterval(pump);clients.forEach(c=>c.leave());}
}
(async()=>{await simulate();await loopback();})().catch(e=>{console.error(e);process.exitCode=1;});
