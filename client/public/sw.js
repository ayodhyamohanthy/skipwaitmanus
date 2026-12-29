const VERSION='skipwait-shell-__SW_BUILD__';
const BUILD_ASSETS=[]/*__SW_ASSETS__*/;
const SHELL=['/offline','/manifest.webmanifest','/brand/favicon.svg','/brand/icon-192.png','/brand/icon-512.png','/brand/icon-maskable.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(VERSION).then(cache=>cache.addAll(SHELL.concat(BUILD_ASSETS).map(url=>new Request(url,{cache:'reload'}))))));
self.addEventListener('message',event=>{if(event.data&&event.data.type==='SKIP_WAITING')self.skipWaiting()});
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>{
  // DEPLOY-asset-prune (30 Dec 2026): a deploy stops serving the build it replaces, so a page open across it
  // asks for a chunk URL that now answers 404. Wiping every other cache on activate also took away the chunks
  // that page had already fetched and had been served from. Keep the one previous shell cache so an open page
  // can still finish from its own build; every older cache is deleted, and the next activate retires it.
  const keep=keys.filter(key=>key!==VERSION&&key.indexOf('skipwait-shell-')===0).slice(0,1);
  return Promise.all(keys.filter(key=>key!==VERSION&&keep.indexOf(key)===-1).map(key=>caches.delete(key)));
}).then(()=>caches.open(VERSION)).then(cache=>cache.keys().then(requests=>Promise.all(requests.map(request=>cache.match(request).then(response=>response&&!response.ok?cache.delete(request):undefined))))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);if(url.origin!==location.origin)return;
  if(event.request.mode==='navigate')event.respondWith(fetch(event.request,{cache:'no-store'}).catch(async()=>url.pathname==='/offline'?await caches.match('/offline'):Response.redirect('/offline?from='+encodeURIComponent(url.pathname+url.search),302)));
  else if(url.pathname==='/manifest.webmanifest')event.respondWith(fetch(event.request,{cache:'no-store'}).then(response=>{const copy=response.clone();caches.open(VERSION).then(cache=>cache.put(event.request,copy));return response}).catch(()=>caches.match(event.request)));
  else if(url.pathname.startsWith('/assets/')||['/brand/favicon.svg','/brand/icon-192.png','/brand/icon-512.png','/brand/icon-maskable.png'].includes(url.pathname))event.respondWith(caches.match(event.request).then(cached=>cached&&cached.ok?cached:fetch(event.request).then(response=>{if(response.ok){const copy=response.clone();caches.open(VERSION).then(cache=>cache.put(event.request,copy));}return response})));
});
// PUSH-web (D-427/D-435): zero-body wake -> same-origin credentialed safe preview.
// No payload is read from the push event; no private identifier, count or link is
// rendered. Opaque subscription id/generation bookkeeping lives in IndexedDB.
const PUSH_DB='skipwait-push';
const PUSH_STORE='binding';
const PUSH_KEY='current';
const PUSH_FALLBACK_BODY='Open SkipWait to check your updates.';
function readPushBinding(){
  return new Promise(resolve=>{
    try{
      if(typeof indexedDB==='undefined'){resolve(null);return;}
      const request=indexedDB.open(PUSH_DB,1);
      request.onupgradeneeded=function(){try{request.result.createObjectStore(PUSH_STORE);}catch(error){}};
      request.onerror=function(){resolve(null);};
      request.onsuccess=function(){
        try{
          const transaction=request.result.transaction(PUSH_STORE,'readonly');
          const get=transaction.objectStore(PUSH_STORE).get(PUSH_KEY);
          get.onerror=function(){resolve(null);};
          get.onsuccess=function(){
            const value=get.result;
            if(value&&typeof value.subscriptionId==='string'&&Number.isInteger(value.generation)&&value.generation>0)resolve({subscriptionId:value.subscriptionId,generation:value.generation});
            else resolve(null);
          };
        }catch(error){resolve(null);}
      };
    }catch(error){resolve(null);}
  });
}
function safeCompanyLabel(value){
  return typeof value==='string'&&value.length>0&&value.length<=160&&value.trim()===value&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(value)&&!/(https?:\/\/|www\.)/i.test(value)&&!/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value);
}
function safePreview(value){
  if(!value||typeof value!=='object'||value.version!==1)return null;
  if(value.kind==='seeker_update')return {kind:'seeker_update'};
  if(value.kind==='generic')return {kind:'generic'};
  if(value.kind==='referrer_request'&&safeCompanyLabel(value.companyLabel))return {kind:'referrer_request',companyLabel:value.companyLabel};
  return null;
}
function pushCopy(preview){
  if(preview&&preview.kind==='referrer_request')return {title:'New referral request at '+preview.companyLabel,body:PUSH_FALLBACK_BODY,destination:'/queue'};
  if(preview&&preview.kind==='seeker_update')return {title:'Update on your referral request',body:PUSH_FALLBACK_BODY,destination:'/alerts'};
  return {title:'SkipWait',body:PUSH_FALLBACK_BODY,destination:'/alerts'};
}
function safeDestination(value){return value==='/queue'?'/queue':'/alerts';}
self.addEventListener('push',event=>{
  event.waitUntil((async function(){
    let preview=null;
    try{
      const binding=await readPushBinding();
      if(binding){
        const controller=typeof AbortController==='function'?new AbortController():null;
        const timer=controller?setTimeout(function(){controller.abort();},4000):null;
        try{
          const init={method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:1,subscriptionId:binding.subscriptionId,generation:binding.generation})};
          if(controller)init.signal=controller.signal;
          const response=await fetch('/api/push/preview',init);
          if(response.ok)preview=safePreview(await response.json());
        }catch(error){}finally{if(timer!==null)clearTimeout(timer);}
      }
    }catch(error){}
    const copy=pushCopy(preview);
    await self.registration.showNotification(copy.title,{body:copy.body,icon:'/brand/icon-192.png',badge:'/brand/icon-192.png',tag:'skipwait-push',data:{destination:copy.destination}});
  })());
});
self.addEventListener('notificationclick',event=>{
  try{event.notification.close();}catch(error){}
  const data=event.notification&&event.notification.data;
  const destination=safeDestination(data&&data.destination);
  event.waitUntil((async function(){
    try{
      const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
      for(const client of windows){
        try{
          if(new URL(client.url).origin!==location.origin)continue;
          await client.focus();
          if(typeof client.navigate==='function')await client.navigate(destination);
          else await self.clients.openWindow(destination);
          return;
        }catch(error){}
      }
      await self.clients.openWindow(destination);
    }catch(error){try{await self.clients.openWindow(destination);}catch(ignored){}}
  })());
});
