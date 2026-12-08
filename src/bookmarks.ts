// ブックマーク：文の左上のボタンで付け外しし、ブックマーク一覧で見る・メモを書く・削除する・その文へ移動する。
// 一覧は2通り：1冊の分（本の設定の「この本のブックマーク…」、またはリーディングリスト一覧の本の行のしおりのボタン）と、
// すべての本の分（リーディングリスト一覧の同期ボタンの下の「すべての本のブックマーク…」。本ごとに並べる）。この端末に保存し、同期中は Drive の bookmarks.json で、ほかの端末と合わせる（送るのは sync.ts）
//
// ・文は、英文とブックマークしたときの文の番号で探す（types.ts の Bookmark）
// ・端末どうしで内容がちがうときは、ブックマークごとに新しい変更を使い、どちらかで削除していれば削除する
import { pushLayer } from './history.js';
import { findItem, openBook } from './library.js';
import { renderSentences, showNote } from './reader.js';
import { INDEX_SEPARATOR, ST } from './state.js';
import { pushBookmarks } from './sync.js';
import type { Bookmark, Sentence } from './types.js';
import { $, escapeHtml, listEl } from './util.js';

/** ブックマークの保存場所（localStorage のキー） */
export const BOOKMARKS_KEY = 'slr-marks';
/** メモの長さの上限（文字数）。一覧で読める長さにし、保存容量も使いすぎない */
export const NOTE_MAX_CHARS = 200;
/** 保存・同期された英文の長さの上限（壊れた値で保存容量を使い切らないように。ふつうの文は届かない） */
const MAX_TEXT_CHARS = 5000;
/** 保存するブックマーク（削除の印を含む）の数の上限（壊れた値への備え） */
const MAX_BOOKMARKS = 5000;
/** 削除ボタンの確認の表示を、元に戻すまでの時間（ミリ秒。本の一覧の削除と同じ） */
const DELETE_CONFIRM_MS = 3000;
/** 移動した先の文を、目立たせておく時間（ミリ秒） */
const TARGET_MARK_MS = 2000;

/** 開いている本の、文の番号ごとのブックマーク（描くたびに作り直す。同じ文に2つ以上付くこともある） */
let marksBySentence = new Map<number, Bookmark[]>();
/** 一覧に出す範囲：book＝1冊の分（listBook の本）、all＝すべての本の分 */
type BookmarkScope = 'book' | 'all';
/** いま開いている一覧の範囲 */
let listScope: BookmarkScope = 'book';
/** 範囲が book のときの本のID（本の設定から開けば読んでいる本、一覧の本の行から開けばその本） */
let listBook: string | null = null;
/** メモを書いている途中に、ほかの端末から変更が届いた（書き終えたら、一覧を描き直す） */
let listOutdated = false;

// ---- 形の確かめと、合わせ方 ----

/** 番号として使える文字列か（でたらめに作った英数字。壊れた値を画面のHTMLに入れないため） */
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,60}$/.test(id);
/** 時刻として使える数か */
const validTime = (ts: unknown): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts >= 0;
/** 長さの上限つきの文字列（文字列でなければ空） */
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

/** 保存・同期されたブックマークを確かめて、決まった形にする（使えなければ null） */
function normalizeBookmark(raw: unknown): Bookmark | null {
  const b = (raw ?? {}) as Partial<Record<keyof Bookmark, unknown>>;
  if (!validId(b.id) || !validTime(b.ts)) return null;
  // 削除の印には中身を持たせない（容量を空ける）
  if (b.del === true)
    return { id: b.id, book: '', text: '', position: 0, label: '', note: '', created: 0, ts: b.ts, del: true };
  if (!validId(b.book) || typeof b.text !== 'string' || !b.text || b.text.length > MAX_TEXT_CHARS) return null;
  return {
    id: b.id,
    book: b.book,
    text: b.text,
    position: Number.isInteger(b.position) && (b.position as number) >= 0 ? (b.position as number) : 0,
    label: text(b.label, 200),
    note: text(b.note, NOTE_MAX_CHARS),
    created: validTime(b.created) ? b.created : b.ts,
    ts: b.ts,
  };
}
/** 保存・同期されたブックマークの一覧を確かめて、決まった形（番号の順）にする（JSONの文字列どうしで比べられるように） */
export function normalizeBookmarks(raw: unknown): Bookmark[] {
  const seen = new Set<string>(),
    list: Bookmark[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const b = normalizeBookmark(item);
    if (!b || seen.has(b.id)) continue;
    seen.add(b.id);
    list.push(b);
  }
  list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return list.slice(0, MAX_BOOKMARKS);
}
/** b が a より新しいか（同じ時刻なら、内容の文字列の大小で決める。どの端末で合わせても同じ結果にするため） */
const isNewer = (b: Bookmark, a: Bookmark) => b.ts > a.ts || (b.ts === a.ts && JSON.stringify(b) > JSON.stringify(a));
/**
 * ほかの端末・タブのブックマーク other を、target に合わせ込む。変わったら true。
 * 知らないブックマークは加え、どちらかで削除していれば削除する（削除したものを生き返らせない）。
 * どちらにもあれば、新しい変更（メモなど）のほうを使う
 */
export function mergeBookmarks(target: Bookmark[], other: Bookmark[]): boolean {
  let changed = false;
  const known = new Map(target.map((b, i) => [b.id, i]));
  for (const b of other) {
    const i = known.get(b.id);
    if (i === undefined) {
      target.push({ ...b });
      changed = true;
    } else if (b.del ? !target[i].del : !target[i].del && isNewer(b, target[i])) {
      target[i] = { ...b };
      changed = true;
    }
  }
  if (changed) target.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return changed;
}
/** 2つのブックマークの一覧が同じ内容か（並び順や項目の順のちがいは無視する） */
export const sameBookmarks = (a: unknown, b: unknown) =>
  JSON.stringify(normalizeBookmarks(a)) === JSON.stringify(normalizeBookmarks(b));

// ---- 保存と読み込み ----

/** 保存してあるブックマークを読み込む（壊れた値は使わない） */
export function loadBookmarks() {
  let saved: unknown = null;
  try {
    saved = JSON.parse(localStorage.getItem(BOOKMARKS_KEY) ?? 'null');
  } catch (e) {}
  ST.bookmarks = normalizeBookmarks(saved);
}
/** ブックマークを保存する。保存できなければ（容量がいっぱい など）false */
function saveBookmarks(): boolean {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(ST.bookmarks));
    return true;
  } catch (e) {
    return false;
  }
}
/**
 * ほかの端末（Drive）・タブのブックマークを受け取って合わせる。変わったら保存して、画面に反映する。
 * 合わせた結果が、受け取った内容と同じなら true（送り返す必要がない）
 */
export function receiveBookmarks(raw: unknown): boolean {
  const other = normalizeBookmarks(raw);
  if (mergeBookmarks(ST.bookmarks, other)) {
    saveBookmarks(); // 保存できなくても、この画面では使える（次に開いたときは、同期でまた届く）
    showBookmarkChanges();
  }
  return sameBookmarks(ST.bookmarks, other);
}
/** ブックマークを変えたとき：保存して、同期中ならDriveへ送り、画面に反映する */
function afterBookmarksChanged() {
  if (!saveBookmarks()) showNote('ブックマークを保存できませんでした（この端末の保存容量がいっぱいかもしれません）');
  pushBookmarks();
  showBookmarkChanges();
}
/** ブックマークの変更を、開いている本のボタンと一覧に反映する */
function showBookmarkChanges() {
  if (ST.curBook) {
    // 文ごとのブックマークの中身（付いているか・メモ）を、変える前と後で比べる
    const snapshot = () => new Map([...marksBySentence].map(([i, marks]) => [i, JSON.stringify(marks)])),
      before = snapshot();
    updateBookmarkMarks();
    const after = snapshot();
    // 変わった文だけ描き直す（全部を描き直すと、長い本ではスクロール位置などが乱れるため）
    const changed = [...new Set([...before.keys(), ...after.keys()])].filter(i => before.get(i) !== after.get(i));
    if (changed.length) renderSentences(changed);
  }
  if (!$('#bookmarks').hidden) renderBookmarkList();
}

// ---- 本の中の文との対応 ----

/** 文のインデックスの値（例「2 - 15」。インデックスの列がなければ空） */
const indexLabel = (x: Sentence) =>
  x.id
    .split(INDEX_SEPARATOR)
    .map(value => value.trim())
    .filter(Boolean)
    .join(' - ');
/** いま使える（削除していない）ブックマーク */
const liveBookmarks = () => ST.bookmarks.filter(b => !b.del);
/**
 * ブックマークの付いている文の番号を、開いている本の文から探す（英文が同じ文のうち、番号のいちばん近いもの）。
 * 見つからなければ -1（取り込み直しで、その文がなくなった など）
 */
function findSentence(b: Bookmark, byText: Map<string, number[]>): number {
  const candidates = byText.get(b.text);
  if (!candidates) return -1;
  return candidates.reduce((best, i) => (Math.abs(i - b.position) < Math.abs(best - b.position) ? i : best));
}
/** 英文ごとの、文の番号（同じ英文の文が何回もあることもある） */
function sentencesByText(): Map<string, number[]> {
  const byText = new Map<string, number[]>();
  ST.sentences.forEach((x, i) => {
    const list = byText.get(x.text);
    if (list) list.push(i);
    else byText.set(x.text, [i]);
  });
  return byText;
}
/** 開いている本の、文ごとのブックマークを調べ直す（文を描く前に、reader.ts から呼ぶ） */
export function updateBookmarkMarks() {
  marksBySentence = new Map();
  if (!ST.curBook) return;
  const byText = sentencesByText();
  for (const b of liveBookmarks()) {
    if (b.book !== ST.curBook) continue;
    const i = findSentence(b, byText);
    if (i < 0) continue;
    const list = marksBySentence.get(i);
    if (list) list.push(b);
    else marksBySentence.set(i, [b]);
  }
}
/** i 番目の文のブックマーク（なければ undefined。2つ以上あれば最初のもの） */
export const bookmarkOf = (i: number): Bookmark | undefined => marksBySentence.get(i)?.[0];

/**
 * 文のブックマークを付ける・外す（文の左上のボタン）。
 * 外すときは、その文に付いているものをすべて削除の印にする（別々の端末で同じ文に付けた分も）
 */
export function toggleBookmark(i: number) {
  const x = ST.sentences[i];
  if (!x || !ST.curBook) return;
  const marks = marksBySentence.get(i),
    now = Date.now();
  if (marks) {
    for (const b of marks) {
      const index = ST.bookmarks.indexOf(b);
      ST.bookmarks[index] = normalizeBookmark({ id: b.id, ts: Math.max(now, b.ts + 1), del: true })!;
    }
    showNote('ブックマークを外しました');
  } else {
    ST.bookmarks.push({
      id: crypto.randomUUID().replace(/-/g, '').slice(0, 16),
      book: ST.curBook,
      text: x.text,
      position: i,
      label: indexLabel(x),
      note: '',
      created: now,
      ts: now,
    });
    showNote('ブックマークしました');
  }
  afterBookmarksChanged();
}

// ---- ブックマークへの移動 ----

/**
 * 移動を待っているブックマークの文が、開いている本にあれば、そこへスクロールして少しのあいだ目立たせる。
 * 本の中身がまだ届いていなければ待つ（描き直すたびに reader.ts から呼ぶ）
 */
export function goToPendingBookmark() {
  const b = ST.bookmarks.find(m => m.id === ST.pendingBookmark);
  if (!b || b.del || b.book !== ST.curBook) return;
  const i = findSentence(b, sentencesByText()),
    el = listEl.children[i] as HTMLElement | undefined;
  if (!el) return;
  ST.pendingBookmark = null;
  el.scrollIntoView({ block: 'center' });
  el.classList.add('bookmark-target');
  setTimeout(() => el.classList.remove('bookmark-target'), TARGET_MARK_MS);
}
/** 一覧の「移動」：ブックマークの本を開いて（開いていなければ）、その文へ移動する */
function goToBookmark(id: string) {
  const b = ST.bookmarks.find(m => m.id === id);
  if (!b || b.del) return;
  const item = findItem(b.book);
  if (!item || item.del) {
    $('#bookmark-message').textContent = 'このリーディングリストは、この端末にありません。';
    return;
  }
  $('#bookmarks').hidden = true;
  if (b.book === ST.curBook) {
    ST.pendingBookmark = id;
    goToPendingBookmark();
    return;
  }
  // 本を開いたあと（前回の続きへの移動の代わりに）ブックマークの文へ移動する
  openBook(b.book, goToPendingBookmark);
  ST.pendingBookmark = id;
}

// ---- ブックマーク一覧の画面 ----

/**
 * 一覧に出すブックマークを、本ごとにまとめる（本の名前の順、本の中は文の順）。
 * 範囲が book ならその本の分だけ。削除した本の分は出さない
 */
function bookmarksByBook(): [string, Bookmark[]][] {
  const groups = new Map<string, Bookmark[]>();
  for (const b of liveBookmarks()) {
    if (listScope === 'book' && b.book !== listBook) continue;
    const item = findItem(b.book);
    if (item?.del) continue; // 削除した本のブックマークは出さない
    const list = groups.get(b.book);
    if (list) list.push(b);
    else groups.set(b.book, [b]);
  }
  const name = (book: string) => findItem(book)?.name ?? '';
  return [...groups.entries()]
    .sort(([a], [b]) => name(a).localeCompare(name(b), 'ja'))
    .map(([book, list]) => [book, list.sort((a, b) => a.position - b.position || a.created - b.created)]);
}
/** ブックマーク一覧を描く（メモを書いている途中なら、書き終えるまで待つ：描き直すと書いている欄が消えるため） */
export function renderBookmarkList() {
  const active = document.activeElement;
  if (active?.classList.contains('bookmark-note') && $('#bookmark-list').contains(active)) {
    listOutdated = true;
    return;
  }
  listOutdated = false;
  const groups = bookmarksByBook(),
    bookName = (book: string) => findItem(book)?.name ?? '（この端末にないリーディングリスト）';
  // 1冊の分のときは、本の名前は画面の見出しに出すので、本ごとの見出しは付けない
  $('#bookmarks-title').textContent =
    listScope === 'book' && listBook ? `「${bookName(listBook)}」のブックマーク` : 'すべての本のブックマーク';
  $('#bookmark-list').innerHTML = groups.length
    ? groups
        .map(
          ([book, list]) =>
            (listScope === 'all' ? `<h3 class="bookmark-book">${escapeHtml(bookName(book))}</h3>` : '') +
            list
              .map(
                b =>
                  `<div class="bookmark-row">` +
                  `<button class="bookmark-go" data-go-bookmark="${escapeHtml(b.id)}">` +
                  (b.label ? `<span class="bookmark-label">${escapeHtml(b.label)}</span>` : '') +
                  `<span class="bookmark-text">${escapeHtml(b.text)}</span></button>` +
                  `<input class="bookmark-note" data-bookmark-note="${escapeHtml(b.id)}" maxlength="${NOTE_MAX_CHARS}"` +
                  ` placeholder="メモ" aria-label="メモ" value="${escapeHtml(b.note)}">` +
                  `<button class="bookmark-delete" data-delete-bookmark="${escapeHtml(b.id)}">削除</button>` +
                  `</div>`,
              )
              .join(''),
        )
        .join('')
    : `<p class="hint">${listScope === 'book' ? 'この本には' : ''}ブックマークはまだありません。文の左上のボタンで付けられます。</p>`;
}
/** 削除ボタン：1回目は確認の表示に変え、しばらく押されなければ元に戻す。確認中にもう1回押すと削除する */
function onDeleteButton(button: HTMLElement) {
  if (button.dataset.confirming) {
    const index = ST.bookmarks.findIndex(b => b.id === button.dataset.deleteBookmark);
    if (index < 0) return;
    const b = ST.bookmarks[index];
    ST.bookmarks[index] = normalizeBookmark({ id: b.id, ts: Math.max(Date.now(), b.ts + 1), del: true })!;
    afterBookmarksChanged();
    return;
  }
  button.dataset.confirming = '1';
  button.textContent = '本当に削除';
  setTimeout(() => {
    if (!button.isConnected) return;
    delete button.dataset.confirming;
    button.textContent = '削除';
  }, DELETE_CONFIRM_MS);
}
/** メモを書き終えたとき（欄から離れた・Enter）：変わっていれば保存して送る */
function onNoteChanged(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.classList.contains('bookmark-note')) return;
  const index = ST.bookmarks.findIndex(m => m.id === input.dataset.bookmarkNote),
    b = ST.bookmarks[index],
    note = input.value.slice(0, NOTE_MAX_CHARS);
  if (!b || b.del || b.note === note) return;
  // 書き換えずに新しい項目に置き換える（変わる前の項目と比べて、描き直す文を決めるため）
  ST.bookmarks[index] = { ...b, note, ts: Math.max(Date.now(), b.ts + 1) };
  afterBookmarksChanged();
}
/**
 * ブックマーク一覧の画面を開く（scope：出す範囲、book：範囲が book のときの本。省けば読んでいる本）。
 * 設定は閉じる。「戻る」でも閉じられるよう履歴に記録する
 */
export function openBookmarks(scope: BookmarkScope, book: string | null = ST.curBook) {
  listScope = scope;
  listBook = book;
  $('#settings').hidden = true;
  $('#settings-button').setAttribute('aria-expanded', 'false');
  $('#bookmark-message').textContent = '';
  renderBookmarkList();
  $('#bookmarks').hidden = false;
  pushLayer('bookmarks');
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** ブックマークの受け付けを登録し、保存してあるブックマークを読み込む */
export function init() {
  loadBookmarks();
  $('#open-bookmarks').onclick = () => openBookmarks('book');
  $('#open-all-bookmarks').onclick = () => openBookmarks('all');
  $('#bookmarks-close').onclick = () => {
    $('#bookmarks').hidden = true;
  };
  $('#bookmark-list').addEventListener('click', e => {
    const target = e.target as Element,
      go = target.closest<HTMLElement>('[data-go-bookmark]'),
      remove = target.closest<HTMLElement>('[data-delete-bookmark]');
    if (go) goToBookmark(go.dataset.goBookmark!);
    else if (remove) onDeleteButton(remove);
  });
  $('#bookmark-list').addEventListener('change', onNoteChanged);
  // Enter で書き終える（欄から離れると change が届く）
  $('#bookmark-list').addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target as Element).classList.contains('bookmark-note'))
      (e.target as HTMLInputElement).blur();
  });
  // メモを書いている途中に届いた変更は、書き終えてから一覧に出す
  $('#bookmark-list').addEventListener('focusout', () => {
    setTimeout(() => {
      if (listOutdated && !$('#bookmarks').hidden) renderBookmarkList();
    }, 0);
  });
  // ほかのタブでブックマークを変えたら、このタブにも合わせる（そのタブが同期で送るので、ここからは送らない）
  addEventListener('storage', e => {
    if (e.key !== BOOKMARKS_KEY || !e.newValue) return;
    try {
      receiveBookmarks(JSON.parse(e.newValue));
    } catch (err) {}
  });
}
