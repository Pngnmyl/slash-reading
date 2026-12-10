// オフラインでも開けるように、アプリのファイルを保存しておく（サービスワーカー）
// 保存場所（キャッシュ）の名前。配信するファイルが変わったら番号を上げる（上げると、各端末が新しい版を取り込み直す）
const V = 'slr-v43';
// オフラインで使うために保存するファイル。アプリのファイルを増やしたら、ここにも加える（tests/offline.spec.ts で確かめている）
const FILES = [
  './',
  'index.html',
  'css/style.css',
  'js/main.js',
  'js/util.js',
  'js/state.js',
  'js/reader.js',
  'js/importer.js',
  'js/library.js',
  'js/google.js',
  'js/sync.js',
  'js/history.js',
  'js/icons.js',
  'js/bookmarks.js',
  'js/ask.js',
  'js/excel.js',
  'manifest.webmanifest',
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
];

// 入れ替え時は、ブラウザのキャッシュ（GitHub Pagesは約10分）を使わず、サーバーから最新を取り込む
self.addEventListener('install', e => {
  e.waitUntil(
    caches
      .open(V)
      .then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

// 新しい版が動き始めたら、古い版の保存場所を消し、開いている画面もすぐ新しい版の管理下に置く
self.addEventListener('activate', e => {
  e.waitUntil(
    caches
      .keys()
      .then(k => Promise.all(k.filter(n => n !== V).map(n => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

// アプリのファイルを、まとめて最新にする。1つでも取れなければ入れ替えない
// （新しい index.html と古い js/sync.js のように、版が混ざって動かなくなるのを防ぐ）
let refreshing = null; // 確認中なら、その処理（同時に何度も取りに行かない）
function refreshAll() {
  if (refreshing) return refreshing;
  refreshing = Promise.all(
    FILES.map(u =>
      fetch(u, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
        // エラーの応答や、ログイン画面などへの転送を、アプリのファイルとして保存しない
        if (!r.ok || r.redirected) throw new Error(u);
        return [u, r];
      }),
    ),
  )
    .then(list => caches.open(V).then(c => Promise.all(list.map(([u, r]) => c.put(u, r)))))
    .catch(() => {}) // 通信できないときは、保存済みの版のまま使う
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

// 画面を開くとき：保存済みのものをすぐ返し、裏で全ファイルをまとめて確認する（次に開いたときに新しい版になる）
// それ以外（js・css・画像など）：保存済みのものを返す。なければサーバーから取って保存する
self.addEventListener('fetch', e => {
  const req = e.request;
  // Googleとの通信（ログイン・Drive・スプレッドシート）は扱わない（保存すると、古い内容を返してしまうため）
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.waitUntil(refreshAll());
    e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
    return;
  }
  e.respondWith(
    caches.match(req).then(
      hit =>
        hit ||
        fetch(req).then(r => {
          if (r.ok && !r.redirected) {
            const cp = r.clone(); // 応答は1回しか読めないので、保存用に写しを作る
            e.waitUntil(caches.open(V).then(c => c.put(req, cp)));
          }
          return r;
        }),
    ),
  );
});
