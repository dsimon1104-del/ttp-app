/* TTP stable PWA updater, protocol 1. Never caches API/auth/storage requests. */
'use strict';
const SCOPE=new URL(self.registration.scope);
const CACHE='ttp-pwa-verified-shell-v1';
const SHELL=new URL('__ttp_verified_index__',SCOPE).href;
const INDEX=new URL('index.html',SCOPE);
const MANIFEST=new URL('version.json',SCOPE);
const VERSION=/^\d{1,4}\.\d{1,4}\.\d{1,4}[a-z]?$/;
let flight=null;
function compare(a,b){
 const parts=v=>{const m=/^(\d+)\.(\d+)\.(\d+)([a-z]?)$/.exec(v);return [+m[1],+m[2],+m[3],m[4]?m[4].charCodeAt(0):0]};
 const x=parts(a),y=parts(b);
 for(let i=0;i<4;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;
}
async function timed(ms,fn){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),ms);
 try{return await fn(controller.signal)}finally{clearTimeout(timer)}
}
async function readShell(){
 const res=await (await caches.open(CACHE)).match(SHELL);
 if(!res)return null;
 const version=res.headers.get('X-TTP-Version'),sha=res.headers.get('X-TTP-SHA256');
 return VERSION.test(version||'')&&/^[a-f0-9]{64}$/.test(sha||'')?{res,version,sha}:null;
}
async function readRelease(){
 return timed(8000,async signal=>{
  const url=new URL(MANIFEST);url.searchParams.set('check',Math.floor(Date.now()/30000));
  const res=await fetch(url,{cache:'no-store',signal,credentials:'same-origin'});
  if(!res.ok||new URL(res.url||url).origin!==SCOPE.origin)throw Error('manifest');
  const raw=await res.text();if(raw.length>4096)throw Error('manifest-size');
  const d=JSON.parse(raw);
  if(d.schema!==1||typeof d.version!=='string'||!VERSION.test(d.version)||
   typeof d.sha256!=='string'||!/^[a-f0-9]{64}$/.test(d.sha256)||
   !Number.isSafeInteger(d.bytes)||d.bytes<=0||d.bytes>25000000)throw Error('manifest-format');
  return d;
 });
}
async function download(d){
 return timed(30000,async signal=>{
  const url=new URL(INDEX);url.searchParams.set('ttp-release',d.sha256.slice(0,20));
  const res=await fetch(url,{cache:'no-store',signal,credentials:'same-origin'});
  if(!res.ok||new URL(res.url||url).origin!==SCOPE.origin||
   !String(res.headers.get('Content-Type')).toLowerCase().includes('text/html'))throw Error('index');
  const bytes=await res.arrayBuffer();
  if(bytes.byteLength!==d.bytes)throw Error('size-mismatch');
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(sha!==d.sha256)throw Error('hash-mismatch');
  const head=new TextDecoder().decode(bytes.slice(0,8192));
  if(!head.includes('<meta name="ttp-version" content="'+d.version+'">'))throw Error('version-mismatch');
  const headers=new Headers(res.headers);
  for(const key of ['content-encoding','content-length','transfer-encoding','etag','last-modified','vary'])headers.delete(key);
  headers.set('Content-Type','text/html; charset=utf-8');
  headers.set('Cache-Control','no-store');
  headers.set('X-TTP-Version',d.version);headers.set('X-TTP-SHA256',d.sha256);
  return new Response(bytes,{status:200,headers});
 });
}
async function perform(){
 let cached=await readShell();
 try{
  const d=await readRelease();
  if(cached){
   const order=compare(d.version,cached.version);
   if(order<0)return {version:cached.version,status:'older-release'};
   if(order===0){
    if(d.sha256!==cached.sha)return {version:cached.version,status:'publication-mismatch'};
    return {version:cached.version,status:'current'};
   }
  }
  const verified=await download(d);
  cached=await readShell();
  if(cached&&compare(cached.version,d.version)>=0){
   return {version:cached.version,status:cached.sha===d.sha256?'current':'publication-mismatch'};
  }
  await (await caches.open(CACHE)).put(SHELL,verified);
  return {version:d.version,status:'ready'};
 }catch(err){
  if(cached)return {version:cached.version,status:'check-failed'};
  throw err;
 }
}
function sync(){
 if(!flight)flight=perform().finally(()=>{flight=null});
 return flight;
}
self.addEventListener('install',event=>{
 // Only take over after a complete, verified shell has been stored.
 // Taking control does not reload any open page.
 event.waitUntil(sync().then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',event=>{
 if(event.data?.type!=='TTP_CHECK_RELEASE'||!event.ports?.[0])return;
 const port=event.ports[0];
 event.waitUntil(sync().then(result=>port.postMessage(result)).catch(()=>port.postMessage({version:null,status:'check-failed'})));
});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function navigation(work,request){
 let cached;
 try{cached=await readShell()}catch{}
 if(cached){
  await Promise.race([work.catch(()=>{}),pause(1800)]);
  try{return (await readShell())?.res||cached.res}catch{return cached.res}
 }
 try{await work;cached=await readShell();if(cached)return cached.res}catch{}
 // If storage was cleared, allow a normal online navigation; do not cache it unverified.
 return fetch(request);
}
self.addEventListener('fetch',event=>{
 const req=event.request,url=new URL(req.url);
 if(req.method!=='GET'||req.mode!=='navigate'||url.origin!==SCOPE.origin||
  ![SCOPE.pathname,INDEX.pathname].includes(url.pathname))return;
 const work=sync();event.waitUntil(work.catch(()=>{}));
 event.respondWith(navigation(work,req));
});
