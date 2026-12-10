// 起動：各モジュールの操作の受け付けを登録し、保存済みの一覧を表示して、前回使っていた同期を再開する
import * as util from './util.js';
import * as state from './state.js';
import * as reader from './reader.js';
import * as importer from './importer.js';
import * as library from './library.js';
import * as google from './google.js';
import * as sync from './sync.js';
import * as nav from './history.js';
import * as icons from './icons.js';
import * as bookmarks from './bookmarks.js';
import * as ask from './ask.js';
import * as excel from './excel.js';
import { NEED_LOGIN, loadSavedToken } from './google.js';
import { boot } from './library.js';
import { ST, SYNC_KEY } from './state.js';
import { beginSync, setSyncStatus, startSync, showSyncError, setSyncButtons } from './sync.js';

// 動作確認用：自分のPCで開いたとき（localhost）だけ、内部の状態と関数をテストから見られるようにする。
// 公開しているページ（github.io）では作らない（ログインのトークンなどを外から読めないようにするため）
if (['localhost', '127.0.0.1'].includes(location.hostname))
  window.SLR = {
    st: ST,
    fn: Object.assign({}, util, state, reader, importer, library, google, sync, nav, icons, bookmarks, ask, excel),
  };

// 画面の操作の受け付けを登録する
for (const m of [reader, importer, sync, library, nav, icons, bookmarks, ask]) m.init();

// 一覧を表示する
setSyncStatus('この端末のみ');
boot();

// 前回同期を使っていたら、同期を再開する。
// 保存したログインが期限内なら、そのまま再開する。期限が切れていれば、ログイン窓は勝手に開けないので、画面を押してもらうよう案内する
try {
  ST.syncWasOn = localStorage.getItem(SYNC_KEY);
} catch (e) {}
const hasSavedLogin = loadSavedToken();
if (ST.syncWasOn === '1') {
  if (hasSavedLogin) beginSync();
  else {
    ST.syncOn = true;
    startSync();
    showSyncError({ message: NEED_LOGIN });
    setSyncButtons('同期を再開する');
  }
}

// オフラインでも開けるようにする
if ('serviceWorker' in navigator)
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
