'use strict';
// Local browser transport. The first phone still owns the room and runs the game.
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {randomBytes}=require('node:crypto');
const port=Number(process.env.INK_PORT||8787);
const htmlPath=process.argv[2]||path.join(__dirname,'..','墨潮实验室.html');
const page=fs.readFileSync(htmlPath);
const users=new Map();
const id=()=>randomBytes(16).toString('hex');
function json(res,status,body){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));}
function remove(token){const u=users.get(token);if(u){users.delete(token);if(u.stream)u.stream.end();}}
async function game(req,res){
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(page);return;}
  if(!url.pathname.startsWith('/ink/')){res.writeHead(404);res.end();return;}
  if(req.headers.origin){let from;try{from=new URL(req.headers.origin).host;}catch{}if(from!==req.headers.host){json(res,403,{});return;}}
  if(url.pathname==='/ink/status'){json(res,200,{game:'inktide',version:1});return;}
  const token=url.searchParams.get('t');
  if(url.pathname==='/ink/open'&&req.method==='POST'){
    const requested=Number(url.searchParams.get('port'))||0;
    if(users.size>=64||!Number.isInteger(requested)||requested<0||requested>65535){json(res,409,{});return;}
    const token=id(),address=id().slice(0,16),bound=requested||Math.floor(41000+Math.random()*19000);
    users.set(token,{address,port:bound,stream:null,seen:Date.now()});
    json(res,200,{token,address,port:bound});return;
  }
  const user=users.get(token);
  if(!user){json(res,404,{});return;}user.seen=Date.now();
  if(url.pathname==='/ink/listen'&&req.method==='GET'){
    if(user.stream)user.stream.end();
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});
    user.stream=res;res.write(': online\n\n');
    res.on('close',()=>{if(user.stream===res){user.stream=null;user.seen=Date.now();}});return;
  }
  if(url.pathname==='/ink/close'&&req.method==='POST'){remove(token);json(res,200,{});return;}
  if(url.pathname!=='/ink/send'||req.method!=='POST'){json(res,404,{});return;}
  let size=0;const pieces=[];
  for await(const chunk of req){size+=chunk.length;if(size>360000){json(res,413,{});return;}pieces.push(chunk);}
  const datagrams=JSON.parse(Buffer.concat(pieces).toString('utf8'));
  if(!Array.isArray(datagrams)||datagrams.length>200){json(res,400,{});return;}
  const outgoing=new Map();
  for(const d of datagrams){
    if(!Array.isArray(d)||d.length!==3||typeof d[2]!=='string'||d[2].length>6500)continue;
    const [address,destPort,data]=d;
    for(const u of users.values()){
      if(u===user||!u.stream||u.port!==destPort||(address!=='255.255.255.255'&&address!==u.address))continue;
      if(!outgoing.has(u))outgoing.set(u,[]);
      outgoing.get(u).push([user.address,user.port,data]);
    }
  }
  for(const [dest,list] of outgoing){
    if(dest.stream.writableLength<500000)dest.stream.write('data:'+JSON.stringify(list)+'\n\n');
  }
  json(res,200,{});
}
const server=http.createServer((req,res)=>game(req,res).catch(()=>{if(!res.headersSent)json(res,400,{});else res.end();}));
const cleanup=setInterval(()=>{for(const [t,u] of users){if(u.stream){u.stream.write(': pulse\n\n');}else if(Date.now()-u.seen>20000)remove(t);}},8000);cleanup.unref();
server.on('error',err=>{console.error('无法启动局域网服务：'+err.message);process.exitCode=1;});
server.listen(port,process.env.INK_BIND||'0.0.0.0',()=>{
  console.log('墨潮实验室已启动。四部手机连接同一 Wi-Fi，并在浏览器打开同一个地址。');
  console.log('本机  http://127.0.0.1:'+server.address().port);
  if(process.env.INK_BIND==='127.0.0.1')return;
  for(const list of Object.values(os.networkInterfaces()))for(const a of list)if(a.family==='IPv4'&&!a.internal)console.log('手机  http://'+a.address+':'+server.address().port);
});
