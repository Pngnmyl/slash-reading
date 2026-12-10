// 同期：Googleドライブ（アプリ専用領域）との読み書きと、端末間・タブ間の合わせ込み
//
// ・Driveには、一覧（index.json）と、本ごとのファイル（b-ID.json）を置く
// ・各端末は約20秒ごと（と、画面を開き直したとき）にDriveを確認し、変わっていれば合わせる
// ・本は、取り込みの新しいほうを丸ごと採用する。取り込みが同じなら、文ごとに新しい変更（時刻 u・v）を採用する
// ・一覧は、項目ごとに新しい変更（時刻 ts）を採用する（library.ts の mergeItems）
// ・⊕⊖ の画像のライブラリと指定は icons.json、ブックマークは bookmarks.json に置く（SharedFile。
//   合わせ方は icons.ts の mergeIconSettings、bookmarks.ts の mergeBookmarks）
import { NEED_LOGIN, SUPERSEDED, forgetToken, getToken, hasToken, loadSavedToken } from './google.js';
import { receiveBookmarks } from './bookmarks.js';
import { hasIconSettings, receiveIconSettings } from './icons.js';
import { afterItemsChanged, repairParents, mergeItems, saveItems } from './library.js';
import {
  SETTINGS_KEY,
  applySettings,
  fitGuides,
  updateLastReadMark,
  renderWhenIdle,
  render,
  renderSentences,
  scrollToLastRead,
} from './reader.js';
import {
  ITEMS_KEY,
  ST,
  iconSettings,
  SAMPLE_EN,
  SYNC_KEY,
  TOKEN_KEY,
  bookKey,
  makeSentence,
  saveBook,
  validBlocks,
} from './state.js';
import type {
  Collection,
  Entry,
  IndexDoc,
  Payload,
  PayloadSentence,
  SavedBook,
  SavedSentence,
  Sentence,
  SentenceSource,
  Snapshot,
} from './types.js';

/** 本のデータの上限（文字数）。端末の保存容量に合わせた値 */
export const MAX_PAYLOAD_CHARS = 2000000;
/** 変更してから送るまでの待ち時間（ミリ秒）。続けて操作したときに、まとめて1回で送る */
const PUSH_DELAY_MS = 800;
/** Driveを確認する間隔（ミリ秒） */
const POLL_MS = 20000;
/** 本を開いてから、この時間（ミリ秒）たっても読み込めなければ知らせる */
const CONNECT_WARN_MS = 10000;
/** ログイン窓が閉じられたあと、自動ではログイン窓を開かない時間（ミリ秒） */
const NO_AUTO_LOGIN_MS = 300000;
/**
 * ログインの期限がこれより近づいたら、画面を押したついでにログインし直して延ばしておく（ミリ秒。10分）。
 * 使い続けているあいだに期限が切れて、同期が止まらないように
 */
const RENEW_BEFORE_MS = 600000;
/** Driveの一覧のファイル名（.json は付けない） */
const ITEMS_FILE = 'index';
/** ⊕⊖ の画像のライブラリと指定のDriveファイル名（icons.json） */
const ICONS_FILE = 'icons';
/** ブックマークのDriveファイル名（bookmarks.json） */
const BOOKMARKS_FILE = 'bookmarks';
/** 本のDriveのファイル名（.json は付けない）。一覧がなかった古い版の本（main）は library */
export const bookFileName = (id: string) => (id === 'main' ? 'library' : 'b-' + id);

// ---- 表示 ----

/** 同期の状態を表示する（一覧の画面と設定の画面の両方に出す） */
export const setSyncStatus = (text: string) =>
  document.querySelectorAll('.sync-status').forEach(e => {
    e.textContent = '同期：' + text;
  });
/** 同期ボタン（一覧の画面と設定の画面）の文字を変える */
export const setSyncButtons = (text: string) =>
  document.querySelectorAll('.sync-button').forEach(e => {
    e.textContent = text;
  });
/**
 * 同期の失敗を表示する。ログインが必要なときは、どうすれば再ログインできるかを案内する
 * （ログイン窓を閉じられた直後は自動では開かないので、同期ボタンを押してもらう）
 */
export const showSyncError = (e: unknown) =>
  setSyncStatus(
    e && (e as Error).message === NEED_LOGIN
      ? Date.now() < ST.noAutoLoginUntil
        ? '再ログインが必要です（設定または一覧画面の同期ボタンを押してください）'
        : '再ログインが必要です（画面を1回タップしてください）'
      : '同期エラー（通信を確認してください）',
  );

// ---- 本を送る ----

/** 開いている本が、手を付けていないサンプルのままか */
export const isSample = () =>
  ST.sentences.length === SAMPLE_EN.length && ST.sentences.every((x, i) => x.text === SAMPLE_EN[i]);
/** Driveに送る本の内容 */
export function bookPayload(): Payload {
  // 取り込み時刻のない本（サンプル以外）は、いまを取り込み時刻にする（ほかの端末との比べ方をそろえるため）
  if (!ST.importedAt && !isSample()) {
    ST.importedAt = Date.now();
    saveBook();
  }
  return {
    lu: ST.importedAt,
    cfg: ST.cfg,
    lib: ST.sentences.map(
      (x): PayloadSentence => ({
        t: x.text,
        id: x.id,
        x: x.columns,
        b: x.blocks,
        u: x.blocksAt,
        o: x.open,
        v: x.openAt,
        m: x.memo,
        xw: x.columnsAt,
        mw: x.memoAt,
      }),
    ),
    ls: ST.lastSentence,
    lt: ST.lastSentenceAt,
  };
}
/** 少し待ってから本を送る（待つ間にまた変われば、待ち直す） */
export function schedulePush() {
  clearTimeout(ST.pushTimer);
  ST.pushTimer = null;
  // 同期先の内容をまだ読んでいないうちは送らない（読む前に送ると、ほかの端末の新しい内容を古い内容で上書きするため）
  if (!ST.bookDoc || !ST.bookReady) return;
  ST.pushTimer = setTimeout(pushBook, PUSH_DELAY_MS);
}
/** 本を送る（前に送った内容と同じなら送らない） */
export async function pushBook() {
  ST.pushTimer = null;
  // 文が1つもない＝この端末にまだ中身がない本。空の本を送って、ほかの端末の中身を消さない
  if (!ST.bookDoc || !ST.bookReady || !ST.sentences.length) return;
  const payload = JSON.stringify(bookPayload());
  if (payload === ST.bookSent) return;
  // 大きすぎる本は送らない（この端末には保存してあるので、内容は失われない）
  if (payload.length > MAX_PAYLOAD_CHARS) {
    setSyncStatus('データが大きすぎて同期できません');
    return;
  }
  // 送り終わる前に印を付けておく（送っている間に同じ内容をもう一度送らないように）。失敗したら外して、次に送り直す
  ST.bookSent = payload;
  try {
    await ST.bookDoc.set(JSON.parse(payload));
    setSyncStatus('同期済み');
  } catch (e) {
    ST.bookSent = '';
    showSyncError(e);
  }
}
/** 送る待ちがあれば、すぐに送る（アプリが裏に回る・閉じるとき。スマホは裏に回るとすぐ処理が止まるため） */
export function flushPush() {
  if (!ST.pushTimer) return;
  clearTimeout(ST.pushTimer);
  pushBook();
}

// ---- ほかの端末・タブの本を合わせる ----

/** 押している・ドラッグ中のブロックを手放す（その文が外から変わるとき）。sentence を省けば、どの文でも */
function dropPress(sentence?: number) {
  if (!ST.press || (sentence !== undefined && ST.press.sentence !== sentence)) return;
  clearTimeout(ST.press.timer);
  ST.press = null;
}
/** 保存データ・同期データの1文から、文を作る（ブロックは確かめてから使う） */
function sentenceFrom(r: SentenceSource & { b: unknown }, open: unknown) {
  const s = makeSentence(r);
  s.blocks = validBlocks(r.b, s.words.length);
  s.blocksAt = r.u || 0;
  s.open = !!open;
  s.openAt = r.v || 0;
  return s;
}
/** ほかの端末の本を丸ごと採用する */
function adoptRemoteBook(d: Payload, payload: string) {
  dropPress();
  // 文が入れ替わるので、この端末の戻す・やり直す履歴は使えなくなる
  ST.sentences = d.lib.map(r => sentenceFrom(r, r.o));
  ST.cfg = d.cfg;
  ST.importedAt = d.lu || 0;
  ST.undoStack = [];
  ST.redoStack = [];
  ST.bookSent = payload; // 受け取った内容と同じなので、送り返さない
  setSyncStatus('同期済み');
  render();
}
/**
 * ほかの端末・タブのカードのほうが新しく書き換えられていれば、それを使う。使ったら true。
 * 表示用の列とメモは別々に比べる（同じ文の訳とメモを別々の端末で書き換えても、両方残るように）。
 * 書き換え中のカードの書きかけは消さない（state.cardEdit に別に持っている）
 */
function takeNewerCards(s: Sentence, r: SentenceSource): boolean {
  const theirs = makeSentence({ t: s.text, x: r.x, m: r.m, xw: r.xw, mw: r.mw });
  let taken = false;
  if (theirs.columnsAt > s.columnsAt) {
    s.columns = theirs.columns;
    s.columnsAt = theirs.columnsAt;
    taken = true;
  }
  if (theirs.memoAt > s.memoAt) {
    s.memo = theirs.memo;
    s.memoAt = theirs.memoAt;
    taken = true;
  }
  return taken;
}
/**
 * 取り込みが同じ本を、文ごとに合わせる（新しいほうを採用）。
 * この端末のほうが新しい文があれば、送り直す（ほかの端末が古い内容で上書きしても、この端末の変更が消えたままにならないように）
 */
function mergeRemoteSentences(d: Payload) {
  let mineIsNewer = false;
  d.lib.forEach((r, i) => {
    const s = ST.sentences[i];
    if (!s || s.text !== r.t) return; // 同じ取り込みなら文の並びは同じはずだが、念のため英文でも確かめる
    if ((r.u || 0) > s.blocksAt) {
      dropPress(i);
      s.blocks = validBlocks(r.b, s.words.length);
      s.blocksAt = r.u;
    }
    const theirsOpenAt = r.v || 0,
      mineOpenAt = s.openAt || 0;
    // 展開の時刻が同じなら、展開しているほうにそろえる
    if (theirsOpenAt > mineOpenAt || (theirsOpenAt === mineOpenAt && r.o && !s.open)) {
      s.open = !!r.o;
      s.openAt = theirsOpenAt;
    }
    takeNewerCards(s, r); // 描き直しは最後にまとめて行う（renderWhenIdle）
    if (
      s.blocksAt > (r.u || 0) ||
      (s.openAt || 0) > theirsOpenAt ||
      s.columnsAt > (r.xw || 0) ||
      s.memoAt > (r.mw || 0)
    )
      mineIsNewer = true;
  });
  if (mineIsNewer) ST.bookSent = '';
  setSyncStatus('同期済み');
  // 描き直すと送る処理も走る（mineIsNewer なら、ここで送り直す）
  renderWhenIdle();
}
/** Driveの本が変わったとき（中身の形は送る側で決まっているが、古い版や壊れたデータもあり得るので、値ごとに確かめる） */
export function onRemoteBook(snap: Snapshot<Payload>) {
  // hasPendingWrites：この端末の書き込みがまだ届いていない通知（DriveDoc からは来ないが、通知の形として確かめておく）
  if (snap.metadata.hasPendingWrites) return;
  if (!snap.exists) {
    ST.bookReady = true;
    if (!ST.sentences.length) {
      // 一覧には届いたが、本の中身はまだ（元の端末からの送信が終わっていない、失敗した など）。届くまで待つ
      setSyncStatus('このリーディングリストの中身は、まだ届いていません（元の端末で同期すると届きます）');
      return;
    }
    setSyncStatus('同期済み');
    schedulePush();
    return;
  }
  const d = snap.data();
  // 中身が壊れている、または空（古い版のアプリが送った空の本など）なら採用せず、この端末の内容で直す
  if (!Array.isArray(d.lib) || (!d.lib.length && ST.sentences.length)) {
    ST.bookReady = true;
    ST.bookSent = '';
    schedulePush();
    return;
  }
  // bookPayload と同じ項目の並びで文字列にする（自分が送った内容なら、ST.bookSent とちょうど同じ文字列になる）
  const payload = JSON.stringify({ lu: d.lu, cfg: d.cfg, lib: d.lib, ls: d.ls, lt: d.lt });
  // 最後に読んだ文は、新しいほう
  if ((d.lt || 0) > ST.lastSentenceAt) {
    ST.lastSentence = d.ls || 0;
    ST.lastSentenceAt = d.lt;
    // 開いた直後なら、ほかの端末で最後に読んだ文へ移動する（描き終わってから）
    if (!ST.bookReady) setTimeout(scrollToLastRead, 60);
  }
  ST.bookReady = true;
  if (payload === ST.bookSent) return; // 自分が送った内容
  // 取り込み時刻が新しいほうの本を採用する（取り込み直すと文が入れ替わるため、文ごとには合わせられない）
  const theirs = d.lu || 0;
  // サンプルのままの本は、内容が違えば相手を採用する（初めての端末のサンプルで、本物を上書きしないように）
  const sampleDiffers =
    isSample() && !(d.lib.length === ST.sentences.length && d.lib.every((r, i) => ST.sentences[i].text === r.t));
  if (theirs > ST.importedAt || !ST.sentences.length || sampleDiffers) adoptRemoteBook(d, payload);
  else if (theirs < ST.importedAt) {
    // こちらの取り込みのほうが新しい：送り直す
    ST.bookSent = '';
    schedulePush();
  } else mergeRemoteSentences(d);
}
/** 同じ端末のほかのタブが保存した本を合わせる。取り込みが新しければ丸ごと採用、同じなら文ごとに新しいほう */
export function mergeFromTab(saved: SavedBook | null) {
  if (!saved || !Array.isArray(saved.S)) return;
  // 合わせ方は onRemoteBook と同じ（取り込み時刻 → 文ごとの時刻）。ただし同じ端末なので、送り直しはしない
  const lastReadChanged = (saved.LT || 0) > ST.lastSentenceAt;
  if (lastReadChanged) {
    ST.lastSentence = saved.LS || 0;
    ST.lastSentenceAt = saved.LT;
  }
  const theirs = saved.LU || 0;
  if (theirs > ST.importedAt) {
    dropPress();
    ST.sentences = saved.S.map((r: SavedSentence) => sentenceFrom(r, r.open));
    ST.cfg = saved.CFG || ST.cfg;
    ST.importedAt = saved.LU;
    ST.undoStack = [];
    ST.redoStack = [];
    render();
    return;
  }
  if (theirs < ST.importedAt) {
    if (lastReadChanged) updateLastReadMark();
    return;
  }
  const changed: number[] = [];
  saved.S.forEach((r, i) => {
    const s = ST.sentences[i];
    if (!s || !r || s.text !== r.t) return;
    let c = false;
    if ((r.u || 0) > s.blocksAt) {
      dropPress(i);
      s.blocks = validBlocks(r.b, s.words.length);
      s.blocksAt = r.u;
      c = true;
    }
    if ((r.v || 0) > (s.openAt || 0)) {
      s.open = !!r.open;
      s.openAt = r.v;
      c = true;
    }
    if (takeNewerCards(s, r)) c = true;
    if (c) changed.push(i);
  });
  if (changed.length) renderSentences(changed);
  else if (lastReadChanged) updateLastReadMark();
}

// ---- 一覧 ----

/** 一覧を送る（前に送った内容と同じなら送らない） */
export function pushItems() {
  if (!ST.itemsDoc || !ST.itemsReady) return;
  const json = JSON.stringify(ST.items);
  if (json === ST.itemsSent) return;
  ST.itemsSent = json;
  // JSON.parse(json)：送る途中で一覧が変わっても、送る内容が変わらないように写しを送る
  ST.itemsDoc.set({ books: JSON.parse(json) }).catch(() => {
    ST.itemsSent = '';
  });
}
/** 2つの一覧が同じ内容か（項目の並び順や、項目の中の値の並び順の違いは無視する） */
export function sameItems(a: Entry[], b: Entry[]) {
  // 項目ごとに、値の名前を並べ替えて文字列にし、さらに項目を並べ替えてつなぐ
  const key = (items: Entry[]) =>
    items
      .map(e => JSON.stringify(e, Object.keys(e).sort()))
      .sort()
      .join('\n');
  return key(a) === key(b);
}
/** 削除済みなのにDriveに残っている本のファイルを片付ける（起動して最初の1回だけ） */
function cleanUpDeletedBooks() {
  if (ST.cleanedUp) return;
  ST.cleanedUp = true;
  for (const b of ST.items.filter(b => b.del && b.k !== 'f' && !b.gone))
    ST.drive!.doc(bookFileName(b.id))
      .delete()
      .then(() => {
        b.gone = true;
        saveItemsLocally();
      })
      .catch(() => {});
}
/** 一覧をこの端末にだけ保存する（同期先から受け取った内容なので、saveItems のように送り返さない） */
function saveItemsLocally() {
  try {
    localStorage.setItem(ITEMS_KEY, JSON.stringify(ST.items));
  } catch (e) {}
}
/** Driveの一覧が変わったとき */
/** 端末どうしで合わせる小さな設定ファイルの、中身の扱い方（中身ごとのファイルが渡す） */
interface SharedContent {
  /** いまの内容（Driveへ送る内容） */
  current: () => unknown;
  /** 送る中身があるか（一度も使っていなければ、Driveにファイルを作らない） */
  hasContent: () => boolean;
  /** 届いた内容と合わせる。合わせた結果が、届いた内容と同じなら true（送り返す必要がない） */
  receive: (remote: unknown) => boolean;
}
/**
 * 端末どうしで合わせる、小さな設定のファイル（⊕⊖ の画像、ブックマーク）。
 * ・最初にDriveを読み終えるまでは送らない（読む前に送ると、ほかの端末の内容を消してしまう）
 * ・届いた内容は、この端末の内容と合わせる。合わせた結果が同期先と違えば（この端末だけが知っている変更があれば）送る
 * ・同じ内容は送らない（端末どうしで送り合い続けないように）
 */
export class SharedFile {
  /** Driveのファイル名（.json は付けない） */
  declare name: string;
  /** 中身の扱い方 */
  declare content: SharedContent;
  /** Driveのファイル（同期を始めると作る） */
  declare doc: DriveDoc | null;
  /** 最初の読み込みが済んだ */
  declare ready: boolean;
  /** 最後に送った（または同期先と同じだと分かった）内容のJSON */
  declare sent: string;
  constructor(name: string, content: SharedContent) {
    this.name = name;
    this.content = content;
    this.doc = null;
    this.ready = false;
    this.sent = '';
  }
  /** 同期を始める：ファイルを見張り、届いたら合わせる */
  start(drive: Collection) {
    this.doc = drive.doc(this.name);
    this.ready = false;
    this.doc.watch((snap: Snapshot<unknown>) => this.onRemote(snap), showSyncError);
  }
  /** いまの内容を送る（読み終える前・中身がない・前に送った内容と同じなら送らない） */
  push() {
    if (!this.doc || !this.ready || !this.content.hasContent()) return;
    const json = JSON.stringify(this.content.current());
    if (json === this.sent) return;
    this.sent = json;
    // JSON.parse(json)：送る途中で内容が変わっても、送る内容が変わらないように写しを送る
    this.doc.set(JSON.parse(json)).catch(() => {
      this.sent = '';
    });
  }
  /** 「今すぐ同期」：前に送った内容を忘れて、送り直す（読み直しは呼ぶ側が先に済ませる） */
  resend() {
    this.sent = '';
    this.push();
  }
  /** Driveの内容が届いたとき（ファイルがまだなければ、この端末の内容を送る） */
  onRemote(snap: Snapshot<unknown>) {
    if (snap.metadata.hasPendingWrites) return;
    this.ready = true;
    if (snap.exists) this.sent = this.content.receive(snap.data()) ? JSON.stringify(this.content.current()) : '';
    this.push();
  }
}
/** ⊕⊖ の画像のライブラリと指定（icons.json。合わせ方は icons.ts の mergeIconSettings） */
export const iconsFile = new SharedFile(ICONS_FILE, {
  current: () => iconSettings,
  hasContent: () => hasIconSettings(),
  receive: remote => receiveIconSettings(remote),
});
/** ブックマーク（bookmarks.json。合わせ方は bookmarks.ts の mergeBookmarks） */
export const bookmarksFile = new SharedFile(BOOKMARKS_FILE, {
  current: () => ST.bookmarks,
  hasContent: () => ST.bookmarks.length > 0,
  receive: remote => receiveBookmarks(remote),
});
/** 同期を始めるときに一緒に見張る、小さな設定のファイル */
const sharedFiles = [iconsFile, bookmarksFile];
/** ⊕⊖ の画像の設定を送る（変えたときに icons.ts から呼ぶ） */
export const pushIcons = () => iconsFile.push();
/** ブックマークを送る（変えたときに bookmarks.ts から呼ぶ） */
export const pushBookmarks = () => bookmarksFile.push();
export function onRemoteItems(snap: Snapshot<IndexDoc>) {
  if (snap.metadata.hasPendingWrites) return;
  ST.itemsReady = true;
  setSyncStatus('同期済み');
  const remote = snap.exists ? snap.data().books : null;
  if (Array.isArray(remote)) {
    mergeItems(remote);
    repairParents();
    // 合わせた結果が同期先の内容と違えば（この端末だけが知っている変更があれば）送る。同じなら送らない。
    // ほかの端末が古い一覧で上書きしても、この端末の変更（削除など）が同期先から消えたままにならないように
    ST.itemsSent = sameItems(ST.items, remote) ? JSON.stringify(ST.items) : '';
    cleanUpDeletedBooks();
    // ほかの端末で削除された本の、この端末のデータを消す（開いている本は、閉じるときに消す）
    for (const b of ST.items.filter(b => b.del && b.id !== ST.curBook))
      try {
        localStorage.removeItem(bookKey(b.id));
      } catch (e) {}
    saveItemsLocally();
    afterItemsChanged();
  }
  pushItems();
}

// ---- Driveのファイル ----

/** Google Drive のAPI（ファイルの一覧・作成・削除・読み取り）と、中身の書き込み用のAPI */
export const DRIVE_API = 'https://www.googleapis.com/drive/v3/',
  DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/';
/** 見張っているファイルの確認（「今すぐ同期」で全部を呼ぶ） */
export const pollers: (() => Promise<void>)[] = [];
/** DriveのAPIを呼ぶ。トークンがない・切れたときは NEED_LOGIN、うまくいかなければ「Drive 状態番号」の失敗にする */
export async function driveFetch(
  url: string,
  opt: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> {
  // 期限まで30秒を切ったトークンは使わない（送っている途中で切れないように）
  if (!hasToken(30000)) throw new Error(NEED_LOGIN);
  const r = await fetch(url, {
    ...opt,
    headers: { Authorization: 'Bearer ' + ST.token, ...(opt.headers || {}) },
  });
  if (r.status === 401) {
    forgetToken(); // 期限前でも無効になっていた（ログアウト、権限の取り消し など）。保存したものも使わない
    throw new Error(NEED_LOGIN);
  }
  if (!r.ok) throw new Error('Drive ' + r.status);
  return r;
}
const NOT_FOUND = 'Drive 404';
/** 名前ごとに1つずつ作る、Driveのファイルの窓口 */
export const driveDocs = new Map<string, DriveDoc>();
/** Driveのアプリ専用領域にある、1つのJSONファイル */
export class DriveDoc {
  /** ファイル名 */
  declare fileName: string;
  /** DriveのファイルID（まだ分からなければ null） */
  declare id: string | null;
  /** 最後に読んだ・書いた版（同じ版なら読み直さない） */
  declare version: string | null;
  /** 最後に知らせた状態（'e'：ある、'n'：ない） */
  declare lastState: 'e' | 'n' | null;
  /** 書き込みの順番待ち */
  declare queue: Promise<unknown>;
  /** name：ファイル名（.json は付けない） */
  constructor(name: string) {
    this.fileName = name + '.json';
    this.id = null;
    this.version = null;
    this.lastState = null;
    this.queue = Promise.resolve();
  }
  /** ファイルIDを調べる。同名ファイルが複数あるときは、いちばん古いものを使う（どの端末も同じファイルを選ぶため） */
  async fileId(): Promise<string | null> {
    if (this.id) return this.id;
    const query = encodeURIComponent("name='" + this.fileName + "' and trashed=false");
    const r = await (
      await driveFetch(
        DRIVE_API +
          'files?spaces=appDataFolder&pageSize=10&orderBy=createdTime&fields=files(id,createdTime)&q=' +
          query,
      )
    ).json();
    return (this.id = r.files?.[0]?.id || null);
  }
  /** 書き込む。書き込みは1件ずつ順番に実行する（同時実行による二重作成と、古い内容の上書きを防ぐ） */
  set(data: unknown): Promise<void> {
    // 前の書き込みが失敗しても、次の書き込みは実行する。順番待ちの列は失敗で止めない
    const run = () => this.write(data),
      done = this.queue.then(run, run);
    this.queue = done.catch(() => {});
    return done;
  }
  /** 書き込む（ファイルがなければ作る。ほかの端末に消されていたら、作り直して1回だけやり直す） */
  async write(data: unknown, retry = true): Promise<void> {
    const body = JSON.stringify(data);
    let id = await this.fileId();
    try {
      if (!id) {
        const created = await (
          await driveFetch(DRIVE_API + 'files?fields=id', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: this.fileName, parents: ['appDataFolder'] }),
          })
        ).json();
        id = this.id = created.id;
      }
      const written = await (
        await driveFetch(DRIVE_UPLOAD_API + 'files/' + id + '?uploadType=media&fields=id,version', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
      ).json();
      this.id = written.id;
      this.version = String(written.version);
    } catch (e) {
      if (retry && (e as Error).message === NOT_FOUND) {
        this.id = null;
        this.version = null;
        return this.write(data, false);
      }
      throw e;
    }
  }
  /** ファイルを消す（書き込み待ちが済んでから） */
  async delete() {
    await this.queue.catch(() => {});
    const id = await this.fileId();
    if (!id) return;
    await driveFetch(DRIVE_API + 'files/' + id, { method: 'DELETE' });
    this.id = null;
  }
  /** 読む。ファイルがなければ null、前に読んだ・書いた版のままなら 'same' */
  async read(): Promise<unknown> {
    const id = await this.fileId();
    if (!id) return null;
    // 先に版の番号だけを読み、変わっていなければ中身は読まない（約20秒ごとに読むので、通信量を減らす）
    let meta;
    try {
      meta = await (await driveFetch(DRIVE_API + 'files/' + id + '?fields=version')).json();
    } catch (e) {
      if ((e as Error).message !== NOT_FOUND) throw e;
      this.id = null;
      this.version = null;
      return null;
    }
    if (String(meta.version) === this.version) return 'same';
    const data = await (await driveFetch(DRIVE_API + 'files/' + id + '?alt=media')).json();
    this.version = String(meta.version);
    return data;
  }
  /**
   * ファイルを見張る：すぐと、約20秒ごと、画面を開き直したときに読み、変わっていれば onChange に渡す。
   * 見張りをやめる関数を返す
   */
  watch<T>(onChange: (s: Snapshot<T>) => void, onError?: (e: unknown) => void): () => void {
    let active = true;
    // 見張りを始めたら、前に読んだ版に関係なく、最初の1回は必ず知らせる
    this.version = null;
    this.lastState = null;
    const check = async () => {
      if (!active) return;
      try {
        const data = await this.read();
        if (data === 'same') return;
        if (!data && this.lastState === 'n') return; // ないままなら、知らせ直さない
        this.lastState = data ? 'e' : 'n';
        onChange({ exists: !!data, data: () => data as T, metadata: { hasPendingWrites: false } });
        // 失敗は onError に知らせるだけで、見張りは続ける（通信が戻れば、次の確認で読める）
      } catch (e) {
        onError?.(e);
      }
    };
    // スマホでアプリに戻ってきたときは、20秒を待たずにすぐ確認する（ほかの端末で読んでいた続きを見せるため）
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    const interval = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    pollers.push(check);
    check();
    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      const i = pollers.indexOf(check);
      if (i >= 0) pollers.splice(i, 1);
    };
  }
}

// ---- 同期の開始 ----

/** 開いている本の見張りを始める */
export function watchBook() {
  if (!ST.drive || !ST.curBook) return;
  ST.bookDoc = ST.drive.doc(bookFileName(ST.curBook));
  setSyncStatus('接続中…');
  ST.unwatchBook = ST.bookDoc.watch(onRemoteBook, showSyncError);
  // しばらくたっても最初の読み込みが済まなければ（通信が遅い・切れている）、そのことを表示する
  setTimeout(() => {
    if (!ST.bookReady && ST.bookDoc) setSyncStatus('同期先に届いていません');
  }, CONNECT_WARN_MS);
}
/** 同期を始める（一覧と、開いている本の見張り） */
export function startSync() {
  if (ST.drive) return;
  // 同じ名前のファイルは同じ窓口を使う（書き込みの順番待ちと、読んだ版の記録を共有するため）
  ST.drive = {
    doc: (name: string) => {
      let doc = driveDocs.get(name);
      if (!doc) {
        doc = new DriveDoc(name);
        driveDocs.set(name, doc);
      }
      return doc;
    },
  };
  ST.itemsDoc = ST.drive.doc(ITEMS_FILE);
  ST.itemsReady = false;
  ST.itemsDoc.watch(onRemoteItems, showSyncError);
  for (const file of sharedFiles) file.start(ST.drive);
  if (ST.curBook) watchBook();
}
/** 今すぐ同期：先にDriveを読んで合わせてから送る（読む前に送ると、ほかの端末の新しい変更を古い内容で上書きしてしまう） */
export function syncNow() {
  Promise.all(pollers.slice().map(check => check())).finally(() => {
    ST.bookSent = '';
    schedulePush();
    ST.itemsSent = '';
    pushItems();
    for (const file of sharedFiles) file.resend();
  });
}
/** ログインできたので、同期を始める（始まっていれば、今すぐ同期） */
export function beginSync() {
  ST.syncWanted = false;
  ST.noAutoLoginUntil = 0;
  // 次に開いたときも同期を再開できるように覚えておく
  try {
    localStorage.setItem(SYNC_KEY, '1');
  } catch (e) {}
  ST.syncOn = true;
  if (ST.drive) syncNow();
  else startSync();
  setSyncButtons('今すぐ同期');
}
/** ログインが完了したとき（late：待ち時間の上限を過ぎた、または打ち切ったあとの完了） */
export function onLateToken(late?: boolean) {
  if (ST.syncWanted) beginSync();
  else if (late && ST.syncOn) {
    ST.noAutoLoginUntil = 0;
    syncNow();
  }
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** 同じ端末のほかのタブが保存したとき（一覧、開いている本、設定） */
function onStorage(e: StorageEvent) {
  if (!e.newValue) return; // 削除された（ほかのタブで本を削除した など）ときは、一覧の変更のほうで扱う
  let value;
  try {
    value = JSON.parse(e.newValue);
  } catch (x) {
    return;
  }
  if (e.key === ITEMS_KEY && Array.isArray(value)) {
    if (mergeItems(value)) {
      repairParents();
      // 合わせた結果を保存し直す（変わったときだけ。タブどうしで保存を送り合い続けないように）
      saveItems();
      afterItemsChanged();
    }
  } else if (ST.curBook && e.key === bookKey(ST.curBook)) mergeFromTab(value);
  // ほかのタブがログインし直した：同じトークンを使う。このタブの同期が止まっていたら、すぐ同期する
  else if (e.key === TOKEN_KEY) {
    const wasMissing = !hasToken();
    if (loadSavedToken() && wasMissing && ST.syncOn) syncNow();
  } else if (e.key === SETTINGS_KEY) {
    applySettings(value);
    if (ST.curBook) renderWhenIdle();
    else fitGuides();
  }
}
/** 同期ボタン：必要ならログインしてから、同期を始める（または今すぐ同期） */
async function onSyncButton() {
  // ログイン窓を閉じずに放置してから、あとでログインが完了した場合にも同期を始められるよう、押されたことを覚えておく
  ST.syncWanted = true;
  try {
    if (!hasToken()) await getToken(true);
    if (ST.syncWanted) beginSync();
  } catch (e) {
    const message = (e as Error).message;
    if (message !== SUPERSEDED) setSyncStatus(message || 'ログインできませんでした');
  }
}
/**
 * 同期中にログインが切れていたら、または期限が近づいていたら（残り10分未満）、画面のどこかを押したときに
 * 自動でログインし直す（ブラウザは、利用者の操作のときしかログイン窓を開かせないため）。
 * ログイン関係のボタンは、それぞれの処理に任せる
 */
function renewOnTap(e: MouseEvent) {
  if (!ST.syncOn || ST.renewing || hasToken(RENEW_BEFORE_MS) || Date.now() < ST.noAutoLoginUntil) return;
  const target = e.target as Element;
  if (target.closest?.('#sheet-login,.sync-button,#sheet-list,#sheet-load,#sheet-reload')) return;
  const expired = !hasToken(); // 切れている（同期が止まっている）か、まだ使える（先に延ばすだけ）か
  ST.renewing = true;
  getToken(false, !expired)
    .then(() => {
      ST.renewing = false;
      if (expired) syncNow();
    })
    .catch(err => {
      ST.renewing = false;
      if (err.message === SUPERSEDED) return;
      // 窓を閉じられた・失敗した：しばらくは自動で開かない（押すたびに窓が出て、操作の邪魔にならないように）
      ST.noAutoLoginUntil = Date.now() + NO_AUTO_LOGIN_MS;
      // まだ使えるあいだは、同期は止まっていないので案内しない（切れたら、同期の失敗として案内が出る）
      if (expired) showSyncError({ message: NEED_LOGIN });
    });
}
/** 同期の受け付けを登録する */
export function init() {
  // スマホは、アプリが裏に回るとすぐ処理が止まるので、待たずに送る
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPush();
  });
  addEventListener('pagehide', flushPush);
  addEventListener('storage', onStorage);
  document.querySelectorAll<HTMLElement>('.sync-button').forEach(button => (button.onclick = onSyncButton));
  // true：ほかの処理より先に受け取る（押したボタンの処理で画面が変わっても、確実に再ログインを始められるように）
  document.addEventListener('click', renewOnTap, true);
}
