// リーディングリスト一覧：フォルダ、並び順、名前変更、移動、削除、本を開く・閉じる、起動時の準備
import { openBookmarks } from './bookmarks.js';
import { pushLayer } from './history.js';
import { resetImport } from './importer.js';
import { render, scrollToLastRead } from './reader.js';
import {
  ITEMS_KEY,
  ROOT,
  ST,
  bookKey,
  loadBook,
  loadSample,
  saveBook,
  markSaveFailed,
  showSaveFailure,
} from './state.js';
import { MAX_PAYLOAD_CHARS, bookFileName, bookPayload, pushItems, setSyncStatus, watchBook } from './sync.js';
import type { Entry, SavedBook, SortMode } from './types.js';
import { $, escapeHtml } from './util.js';

/** フォルダをたどる深さの上限（壊れたデータで、親が循環していても止まるように） */
const MAX_DEPTH = 60;
/** 一覧の案内を消すまでの時間（ミリ秒） */
const TOP_NOTE_MS = 8000;
/** 「本当に削除」の確認を取り消すまでの時間（ミリ秒） */
const DELETE_CONFIRM_MS = 3000;

// ---- 一覧の保存と、ほかのタブ・端末との合わせ込み ----

/** 一覧をこの端末に保存し、同期先へ送る */
export function saveItems() {
  try {
    localStorage.setItem(ITEMS_KEY, JSON.stringify(ST.items));
    if (ST.itemsSaveFailed) {
      ST.itemsSaveFailed = false;
      showSaveFailure();
    }
  } catch (e) {
    markSaveFailed('items');
  }
  pushItems();
}
/**
 * ほかのタブ・端末の一覧を合わせる。項目ごとに更新時刻（ts）の新しいほうを採用し、
 * 最後に読んだ時刻（rd）は大きいほう、片付けの印（gone）はどちらかにあれば付ける。何か変われば true
 */
export function mergeItems(incoming: Entry[]) {
  const byId = new Map(ST.items.map(b => [b.id, b]));
  let changed = false;
  for (const b of incoming) {
    if (!b || !b.id) continue;
    const mine = byId.get(b.id),
      lastRead = Math.max(mine?.rd || 0, b.rd || 0);
    if (!mine || (b.ts || 0) > (mine.ts || 0)) {
      byId.set(b.id, b);
      changed = true;
    }
    const kept = byId.get(b.id)!;
    if (lastRead && kept.rd !== lastRead) {
      kept.rd = lastRead;
      changed = true;
    }
    // 端末ごとに食い違ったまま、送り合い続けないように
    if ((mine?.gone || b.gone) && !kept.gone) {
      kept.gone = true;
      changed = true;
    }
  }
  ST.items = [...byId.values()];
  return changed;
}
/**
 * 一覧が外（ほかのタブ・端末）から変わったあと：開いている本が削除されていれば、知らせて一覧へ戻す。
 * 名前の入力中・移動先の選択中は、入力が消えないよう描き直さない（保存・取消・移動のときに最新を描く）
 */
export function afterItemsChanged() {
  if (ST.curBook && findItem(ST.curBook)?.del) {
    $('#import').hidden = true;
    resetImport();
    showList();
    showTopNote('開いていたリーディングリストは、ほかの画面で削除されました。');
    return;
  }
  if (!$('#library').hidden) {
    if (!(ST.renaming || ST.moving)) renderList();
  } else {
    const book = findItem(ST.curBook);
    if (book) showBookTitle(book.name);
  }
}
/** 本の画面の見出しに、本のタイトルを出す（1行に収まらない分は … で省くので、全文はポップ用にも入れておく） */
export function showBookTitle(name: string) {
  $('#book-title').textContent = name;
  $('#book-title-full').textContent = name;
}
/** タイトルの全文のポップを出す・しまう（押したとき。マウスを乗せたときは CSS だけで出す） */
function setTitlePopped(popped: boolean) {
  $('#book-title-box').classList.toggle('popped', popped);
  $('#book-title').setAttribute('aria-expanded', String(popped));
}
/** 一覧の画面に案内を出し、しばらくしたら消す */
export function showTopNote(message: string) {
  clearTimeout(ST.topNoteTimer);
  $('#library-note').textContent = message;
  ST.topNoteTimer = setTimeout(() => {
    $('#library-note').textContent = '';
  }, TOP_NOTE_MS);
}

// ---- 一覧の項目とフォルダのたどり方 ----

/** IDで一覧の項目を探す（削除の印が付いたものも見つかる） */
export const findItem = (id: string | null | undefined) => ST.items.find(b => b.id === id);
/** 項目の入っているフォルダ（p がない古いデータは、ルートにあるものとして扱う） */
export const parentOf = (b: Entry) => b.p || ROOT;
/** フォルダの中の項目（削除済みを除く） */
export const childrenOf = (folder: string) => ST.items.filter(b => !b.del && b.id !== ROOT && parentOf(b) === folder);
/** 最後に読んだ時刻。フォルダは、中でいちばん最近に読んだもの */
export const lastReadOf = (b: Entry, depth = 0): number =>
  b.k !== 'f'
    ? b.rd || b.cd || 0
    : depth > 40 // 壊れたデータで親が循環していても、たどり続けないように
      ? b.cd || 0
      : Math.max(b.cd || 0, ...childrenOf(b.id).map(x => lastReadOf(x, depth + 1)));
/** 親が存在しない、削除済み、または循環しているものを、ルートへ戻す（2台で別々に移動したときの対策） */
export function repairParents() {
  const now = Date.now();
  for (const b of ST.items) {
    if (b.id === ROOT || b.del) continue;
    let e: Entry | null | undefined = b,
      depth = 0;
    while (e && parentOf(e) !== ROOT && depth < MAX_DEPTH) {
      e = findItem(parentOf(e));
      depth++;
      if (e?.del) e = null;
    }
    if (!e || depth >= MAX_DEPTH) {
      b.p = ROOT;
      b.ts = now; // 直したことをほかの端末にも伝える（時刻の新しいほうが採用されるため）
    }
  }
}
const COMPARE: Record<SortMode, (x: Entry, y: Entry) => number> = {
  read: (x, y) => lastReadOf(y) - lastReadOf(x),
  date: (x, y) => (y.cd || 0) - (x.cd || 0),
  name: (x, y) => x.name.localeCompare(y.name, 'ja'),
  manual: (x, y) => (x.ord ?? x.cd ?? 0) - (y.ord ?? y.cd ?? 0),
};
/** フォルダの並び順（設定がなければ、最後に読んだ順） */
const sortModeOf = (folder: string): SortMode => findItem(folder)?.so || 'read';
/** フォルダの中の項目を、そのフォルダの並び順で並べる */
export function sortedChildren(folder: string) {
  return childrenOf(folder).sort(COMPARE[sortModeOf(folder)] || (() => 0));
}
/** フォルダの道のり（例：「第1部 / 第2章」） */
export const pathOf = (id: string) => {
  const names: string[] = [];
  let e = findItem(id),
    depth = 0;
  while (e && e.id !== ROOT && depth++ < MAX_DEPTH) {
    names.unshift(e.name);
    e = findItem(parentOf(e));
  }
  return names.join(' / ');
};
/** その項目と、中にあるすべての項目のID */
export function descendantIds(id: string, seen = new Set<string>()): string[] {
  if (seen.has(id)) return [];
  seen.add(id);
  return [id, ...childrenOf(id).flatMap(b => descendantIds(b.id, seen))];
}

// ---- 一覧の描画 ----

/** 手動で並び替え中の行 */
function sortingRowHtml(b: Entry, label: string) {
  const id = escapeHtml(b.id);
  return (
    `<div class="item-row"><div class="item-open"><b>${label}</b></div>` +
    `<button class="item-button" data-move-up="${id}" aria-label="上へ">▲</button>` +
    `<button class="item-button" data-move-down="${id}" aria-label="下へ">▼</button></div>`
  );
}
/** 名前の変更中の行 */
function renamingRowHtml(b: Entry) {
  return (
    `<div class="item-row"><input class="inline-field" id="rename-input" value="${escapeHtml(b.name)}">` +
    `<button class="item-button" data-save-name="${escapeHtml(b.id)}">保存</button><button class="item-button" data-cancel="1">取消</button></div>`
  );
}
/** 移動先の選択中の行（自分自身と、フォルダならその中のフォルダは選べない） */
function movingRowHtml(b: Entry) {
  const excluded = b.k === 'f' ? descendantIds(b.id) : [b.id];
  const targets = [
    [ROOT, 'ルート'],
    ...ST.items
      .filter(x => !x.del && x.k === 'f' && x.id !== ROOT && !excluded.includes(x.id))
      .map(x => [x.id, pathOf(x.id)]),
  ];
  const options = targets
    .map(
      ([v, t]) => `<option value="${escapeHtml(v)}"${v === parentOf(b) ? ' selected' : ''}>${escapeHtml(t)}</option>`,
    )
    .join('');
  return (
    `<div class="item-row"><select class="inline-field" id="move-target">${options}</select>` +
    `<button class="item-button" data-move-to="${escapeHtml(b.id)}">移動</button><button class="item-button" data-cancel="1">取消</button></div>`
  );
}
/** ふつうの行（開く・名前変更・移動・削除） */
function rowHtml(b: Entry, label: string) {
  const id = escapeHtml(b.id),
    folder = b.k === 'f',
    size = folder ? childrenOf(b.id).length + '件' : (b.n || 0) + '文';
  // タイトルの下に、アイコンのボタンを並べる（本だけ、その本のブックマーク一覧を開くボタンがある）
  return (
    `<div class="item-row item-row-with-actions"><button class="item-open" ${folder ? 'data-open-folder' : 'data-open-book'}="${id}"><b>${label}</b><span>${size}</span></button>` +
    '<div class="item-actions">' +
    (folder ? '' : iconButtonHtml('data-open-bookmarks', id, 'この本のブックマーク', 'bookmark')) +
    iconButtonHtml('data-rename', id, '名前変更', 'rename') +
    iconButtonHtml('data-move', id, '移動', 'move') +
    iconButtonHtml('data-delete', id, '削除', 'delete', folder ? ' data-folder="1"' : '') +
    '</div></div>'
  );
}
/**
 * 一覧の行のボタンの絵（16×16 の線画。色は文字の色に合わせる）。
 * しおり＝ブックマーク、えんぴつ＝名前変更、フォルダと矢印＝移動、ごみ箱＝削除
 */
const ROW_ICONS = {
  bookmark: '<path d="M4 2.5h8v11l-4-3-4 3z"/>',
  rename: '<path d="M3 13l.8-3.3 7.4-7.4 2.5 2.5-7.4 7.4z"/><path d="M9.6 3.9l2.5 2.5"/>',
  move: '<path d="M2 4.5h4l1.5 1.5H14v7H2z"/><path d="M6 9.5h4.5M8.8 7.6l1.9 1.9-1.9 1.9"/>',
  delete: '<path d="M2.5 4.5h11M6.5 4.5V2.8h3v1.7M4 4.5l.8 9h6.4l.8-9M6.8 7v4.5M9.2 7v4.5"/>',
};
/** 絵の SVG */
const rowIconSvg = (icon: keyof typeof ROW_ICONS) =>
  `<svg class="item-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">${ROW_ICONS[icon]}</svg>`;
/**
 * 一覧の行の、アイコンのボタン（attr：どのボタンかの印、name：読み上げとマウスを乗せたときの名前）。
 * 絵だけでは分かりにくいときのため、名前を title にも入れる
 */
const iconButtonHtml = (attr: string, id: string, name: string, icon: keyof typeof ROW_ICONS, extra = '') =>
  `<button class="item-button item-${icon}" ${attr}="${id}"${extra} aria-label="${name}" title="${name}">${rowIconSvg(icon)}</button>`;
/** いま開いているフォルダの一覧を描く */
export function renderList() {
  if (ST.curFolder !== ROOT && (!findItem(ST.curFolder) || findItem(ST.curFolder)!.del)) ST.curFolder = ROOT;
  const mode = sortModeOf(ST.curFolder);
  $('#folder-path').hidden = ST.curFolder === ROOT;
  $('#folder-name').textContent = pathOf(ST.curFolder);
  $('#sort-mode').value = mode;
  if (mode !== 'manual') ST.sorting = false;
  $('#manual-sort').hidden = mode !== 'manual';
  $('#manual-sort').textContent = ST.sorting ? '完了' : '手動で並び替え';
  const items = sortedChildren(ST.curFolder);
  $('#items').innerHTML = items.length
    ? items
        .map(b => {
          const label = (b.k === 'f' ? '▸ ' : '') + escapeHtml(b.name); // フォルダには ▸ を付けて見分ける
          if (ST.sorting) return sortingRowHtml(b, label);
          if (ST.renaming === b.id) return renamingRowHtml(b);
          if (ST.moving === b.id) return movingRowHtml(b);
          return rowHtml(b, label);
        })
        .join('')
    : '<p class="hint">ここにはまだ何もありません。「新しいフォルダ」や「新しいリーディングリストを取り込む」で追加してください。</p>';
  if (ST.renaming) $('#rename-input')?.focus();
}
/** 手動の並び順で、項目を1つ上（step = -1）または下（step = 1）へ動かす */
export function moveInOrder(id: string, step: number) {
  const items = sortedChildren(ST.curFolder),
    now = Date.now();
  // いまの並びどおりに、順番の番号を振り直す（番号のない古い項目や、ほかの端末で加えた項目があっても、隣どうしを入れ替えられるように）
  items.forEach((b, k) => {
    if (b.ord !== k) {
      b.ord = k;
      b.ts = now;
    }
  });
  const i = items.findIndex(b => b.id === id),
    j = i + step;
  if (i < 0 || j < 0 || j >= items.length) return;
  items[i].ord = j;
  items[j].ord = i;
  items[i].ts = items[j].ts = now;
  saveItems();
  renderList();
}

// ---- 本を開く・閉じる、削除 ----

/**
 * 本を開く：この端末の保存データを読み、同期中なら同期先の見張りを始めて、本の画面を出す。
 * 同期先を読み終わるまで（bookReady になるまで）は送らない。
 * scrollTarget：描き終わったあとの移動（ふつうは前回の続き。ブックマーク一覧から開いたときは、その文）
 */
export function openBook(id: string, scrollTarget: () => void = scrollToLastRead) {
  ST.renaming = null;
  ST.pendingBookmark = null; // 前に開こうとした本のブックマークへは、もう移動しない
  ST.moving = null;
  if (ST.curBook) saveBook(); // 別の本から直接開いたとき（取り込み直後など）は、前の本を保存してから
  ST.unwatchBook?.();
  ST.unwatchBook = null;
  ST.curBook = id;
  loadBook(id);
  // 戻す・やり直す履歴は、本ごと（ほかの本の操作を戻さないように）
  ST.undoStack = [];
  ST.redoStack = [];
  ST.bookSent = '';
  ST.bookReady = false;
  ST.bookDoc = null;
  if (ST.drive) watchBook();
  else setSyncStatus('この端末のみ');
  const item = findItem(id);
  if (item) {
    item.rd = Date.now(); // 「最後に読んだ順」の並びのため
    saveItems();
  }
  showBookTitle(item ? item.name : '');
  $('#library').hidden = true;
  $('#book').hidden = false;
  $('#toolbar').hidden = false;
  render();
  scrollTo(0, 0);
  setTimeout(scrollTarget, 100); // 描き終わってから、前回の続き（またはブックマークの文）へ移動する
  pushLayer('book');
}
/** 本のデータを、この端末と同期先から消す（同期先のファイルを消せたら、片付けの印を付ける） */
function removeBookData(item: Entry) {
  try {
    localStorage.removeItem(bookKey(item.id));
  } catch (e) {}
  ST.drive
    ?.doc(bookFileName(item.id))
    .delete()
    .then(() => {
      item.gone = true;
    })
    .catch(() => {});
}
/** 開いている本を閉じる：保存して、待たずに同期先へ送る（ほかの画面で削除されていたら、データを片付ける） */
function closeBook() {
  const item = findItem(ST.curBook);
  clearTimeout(ST.pushTimer);
  if (item?.del) {
    removeBookData(item);
    return;
  }
  if (item) {
    item.rd = Date.now();
    saveItems();
  }
  saveBook();
  const doc = ST.bookDoc;
  // 中身のない本（まだ届いていない本）は送らない
  if (doc && ST.bookReady && ST.sentences.length) {
    const payload = JSON.stringify(bookPayload());
    if (payload !== ST.bookSent && payload.length <= MAX_PAYLOAD_CHARS) {
      ST.bookSent = payload;
      doc.set(JSON.parse(payload)).catch(() => {});
    }
  }
}
/** 一覧の画面に戻る（本を開いていれば閉じる） */
export function showList() {
  if (ST.curBook) closeBook();
  ST.pendingBookmark = null;
  setTitlePopped(false);
  ST.unwatchBook?.();
  ST.unwatchBook = null;
  ST.curBook = null;
  ST.bookDoc = null;
  ST.bookReady = false;
  ST.sentences = [];
  ST.undoStack = [];
  ST.redoStack = [];
  $('#book').hidden = true;
  $('#toolbar').hidden = true;
  $('#settings').hidden = true;
  $('#library').hidden = false;
  renderList();
  scrollTo(0, 0);
}
/** 項目を削除する（フォルダなら中身ごと）。ほかの端末に削除を伝えるため、一覧には削除の印を付けて残す */
export function deleteItem(id: string) {
  const now = Date.now();
  for (const i of descendantIds(id)) {
    const item = findItem(i);
    if (!item) continue;
    item.del = true;
    item.ts = now;
    if (item.k !== 'f') removeBookData(item);
  }
  saveItems();
  renderList();
}

// ---- 起動 ----

/** 保存された一覧を読み込んで、一覧の画面を出す（初めてならサンプルを用意する） */
export function boot() {
  let items: Entry[] = [];
  try {
    items = JSON.parse(localStorage.getItem(ITEMS_KEY) ?? 'null') || [];
  } catch (e) {}
  if (!items.length) {
    const now = Date.now();
    // 一覧がなかった古い版（本が1冊だけ）のデータがあれば、引き継ぐ
    let old: SavedBook | null = null;
    try {
      old = JSON.parse(localStorage.getItem('slr1') ?? 'null');
    } catch (e) {}
    if (old?.S?.length) {
      try {
        localStorage.setItem(bookKey('main'), JSON.stringify(old));
      } catch (e) {}
      items = [{ id: 'main', name: '取り込んだリーディングリスト', n: old.S.length, ts: now }];
    } else {
      // 初めて使うとき：操作を試せるサンプルを1冊用意する
      loadSample();
      ST.curBook = 'sample';
      saveBook();
      ST.curBook = null;
      items = [{ id: 'sample', name: 'サンプル（英文3文）', n: ST.sentences.length, ts: now }];
      ST.sentences = [];
    }
  }
  ST.items = items;
  // 作った日付（cd）のない古いデータは、更新時刻で代わりにする（「取り込み日付順」で並べるため）
  for (const b of ST.items) if (b.cd == null) b.cd = b.ts || 0;
  repairParents();
  saveItems();
  showList();
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** 削除ボタン：1回目は確認の表示に変え、しばらく押されなければ元に戻す。確認中にもう1回押すと削除する */
function onDeleteButton(button: HTMLElement) {
  if (button.dataset.confirming) {
    deleteItem(button.dataset.delete!);
    return;
  }
  // 確認中は、絵の代わりに文字で知らせる（アイコンだけでは、もう1回押すと消えることが分からないため）
  const question = button.dataset.folder ? '中身ごと削除？' : '本当に削除';
  button.dataset.confirming = '1';
  button.textContent = question;
  button.setAttribute('aria-label', question);
  setTimeout(() => {
    if (!button.isConnected) return;
    delete button.dataset.confirming;
    button.innerHTML = rowIconSvg('delete');
    button.setAttribute('aria-label', '削除');
  }, DELETE_CONFIRM_MS);
}
/** 一覧の行のボタン（data-○○ の印で、どのボタンかを見分ける） */
const ROW_ACTIONS: [string, (id: string, button: HTMLElement) => void][] = [
  ['data-open-book', id => openBook(id)],
  ['data-open-bookmarks', id => openBookmarks('book', id)],
  [
    'data-open-folder',
    id => {
      ST.curFolder = id;
      ST.sorting = false;
      renderList();
      pushLayer('folder');
    },
  ],
  [
    'data-rename',
    id => {
      ST.renaming = id;
      ST.moving = null;
      renderList();
    },
  ],
  [
    'data-move',
    id => {
      ST.moving = id;
      ST.renaming = null;
      renderList();
    },
  ],
  [
    'data-move-to',
    id => {
      const item = findItem(id);
      if (item) {
        item.p = $('#move-target')!.value;
        item.ts = Date.now();
        repairParents();
        saveItems();
      }
      ST.moving = null;
      renderList();
    },
  ],
  [
    'data-cancel',
    () => {
      ST.renaming = null;
      ST.moving = null;
      renderList();
    },
  ],
  [
    'data-save-name',
    id => {
      const item = findItem(id),
        name = $('#rename-input')!.value.trim();
      if (item && name) {
        item.name = name;
        item.ts = Date.now();
        saveItems();
      }
      ST.renaming = null;
      renderList();
    },
  ],
  ['data-move-up', id => moveInOrder(id, -1)],
  ['data-move-down', id => moveInOrder(id, 1)],
  ['data-delete', (_, button) => onDeleteButton(button)],
];
/** 一覧の画面の操作の受け付けを登録する */
export function init() {
  $('#items').onclick = e => {
    for (const [attr, action] of ROW_ACTIONS) {
      const button = (e.target as Element).closest<HTMLElement>('[' + attr + ']');
      if (button) return action(button.getAttribute(attr)!, button);
    }
  };
  // 名前の入力欄：Enter で保存、Escape で取消
  $('#items').onkeydown = e => {
    if ((e.target as HTMLElement).id !== 'rename-input') return;
    if (e.key === 'Enter') $('#items [data-save-name]')?.click();
    else if (e.key === 'Escape') {
      ST.renaming = null;
      renderList();
    }
  };
  $('#manual-sort').onclick = () => {
    ST.sorting = !ST.sorting;
    ST.renaming = null;
    renderList();
  };
  $('#sort-mode').onchange = () => {
    // ルートの並び順は、一覧の中の特別な項目（id: 'root'）に記録する
    let folder = findItem(ST.curFolder);
    if (!folder) {
      folder = { id: ROOT, k: 'f', name: 'ルート' };
      ST.items.push(folder);
    }
    folder.so = $('#sort-mode').value as SortMode;
    folder.ts = Date.now();
    ST.sorting = false;
    saveItems();
    renderList();
  };
  $('#new-folder').onclick = () => {
    const id = 'f' + Date.now().toString(36),
      now = Date.now();
    ST.items.push({ id, name: '新しいフォルダ', k: 'f', p: ST.curFolder, cd: now, ts: now, so: 'read' });
    saveItems();
    ST.renaming = id;
    ST.moving = null;
    renderList();
  };
  $('#folder-up').onclick = () => {
    const folder = findItem(ST.curFolder);
    ST.curFolder = folder ? parentOf(folder) : ROOT;
    ST.sorting = false;
    renderList();
  };
  $('#toolbar-list').onclick = showList;
  $('#book-back').onclick = showList;
  $('#book-title').onclick = () => setTitlePopped(!$('#book-title-box').classList.contains('popped'));
  $('#book-bookmarks').onclick = () => openBookmarks('book');
  // タイトルの外を押したら・Escape で、全文のポップをしまう
  document.addEventListener('pointerdown', e => {
    if (!(e.target as Element).closest?.('#book-title-box')) setTitlePopped(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') setTitlePopped(false);
  });
}
