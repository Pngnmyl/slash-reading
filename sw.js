const V='slr-v13',FILES=['./','index.html','manifest.webmanifest','icon.svg','icon-192.png','icon-512.png'];
// 入れ替え時は、ブラウザのキャッシュ（GitHub Pagesは約10分）を使わず、サーバーから最新を取り込む
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(FILES.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==V).map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
// 保存済みのものをすぐ返し、裏でサーバーに更新を確認して保存し直す（次に開いたときに新しい版になる）
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  const net=fetch(e.request.url,{cache:'no-cache',credentials:'same-origin'}).then(r=>{
    if(!r.ok||r.redirected)return r;
    const cp=r.clone();
    return caches.open(V).then(c=>c.put(e.request,cp)).then(()=>r,()=>r);
  });
  e.waitUntil(net.catch(()=>{}));
  e.respondWith(caches.match(e.request).then(hit=>hit||net.catch(()=>hit)));
});
