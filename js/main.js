// 起動：各モジュールの操作の受け付けを登録し、保存済みの一覧を表示して、同期を再開する
import * as util from './util.js';
import * as state from './state.js';
import * as reader from './reader.js';
import * as importer from './importer.js';
import * as library from './library.js';
import * as google from './google.js';
import * as sync from './sync.js';
import * as nav from './history.js';
import { ST } from './state.js';
import { boot } from './library.js';
import { setSync, startSync, syncErr, syb } from './sync.js';
// 動作確認用：自分のPCで開いたとき（localhost）だけ、内部の状態と関数をテストから見られるようにする。
// 公開しているページ（github.io）では作らない（ログインのトークンなどを外から読めないようにするため）
if (['localhost', '127.0.0.1'].includes(location.hostname))
    window.SLR = { st: ST, fn: Object.assign({}, util, state, reader, importer, library, google, sync, nav) };
// 画面の操作の受け付けを登録する
for (const m of [reader, importer, sync, library, nav])
    m.init();
// 起動
setSync('この端末のみ');
boot();
try {
    ST.WAS = localStorage.getItem('slr-sync');
}
catch (e) { }
if (ST.WAS === '1') {
    ST.SYNCON = true;
    startSync();
    syncErr({ message: 'NEEDLOGIN' });
    syb('同期を再開する');
}
if ('serviceWorker' in navigator)
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));
