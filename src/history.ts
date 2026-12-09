// 「戻る」操作（スマホの戻るボタン、ブラウザの戻る）：画面を開くたびに履歴へ記録し、「戻る」でいちばん上の画面を閉じる。
// ボタンで閉じた画面の履歴は残るので、「戻る」のときに、すでに閉じている分は飛ばして次を閉じる
import { resetImport } from './importer.js';
import { findItem, parentOf, renderList, showList } from './library.js';
import { ROOT, ST } from './state.js';
import { $ } from './util.js';

/** 履歴に記録する画面：取り込み画面、設定、本、フォルダ、⊕⊖の画像の画面、ブックマーク一覧、AIの答えの貼り戻し */
export type Layer = 'import' | 'settings' | 'book' | 'folder' | 'icons' | 'bookmarks' | 'ask';
/** 開いた順の画面（閉じたものも、「戻る」で飛ばすまでは残っている） */
export const openLayers: Layer[] = [];
/** ページを読み込んだ回ごとの印。再読み込みの前に記録した履歴は、この印が違うので見分けて飛ばす */
export const RUN_ID = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** 画面を開いたことを履歴に記録する（「戻る」で、この画面を閉じられるように） */
export function pushLayer(layer: Layer) {
  openLayers.push(layer);
  // slr：この履歴の時点で開いていた画面の数（「戻る」で戻った先の数まで、上の画面を閉じる）
  try {
    history.pushState({ slr: openLayers.length, run: RUN_ID }, '');
  } catch (e) {}
}
/** その画面がいま開いているか（ボタンで閉じた画面は、履歴に残っていても開いていない） */
export function isLayerOpen(layer: Layer): boolean {
  switch (layer) {
    case 'import':
      return !$('#import').hidden;
    case 'settings':
      return !$('#settings').hidden;
    case 'icons':
      return !$('#icon-editor').hidden;
    case 'bookmarks':
      return !$('#bookmarks').hidden;
    case 'ask':
      return !$('#ask-ai').hidden;
    case 'book':
      return !!ST.curBook;
    case 'folder':
      return ST.curFolder !== ROOT;
  }
}
/** その画面を閉じる（フォルダは1つ上の階層へ） */
export function closeLayer(layer: Layer) {
  switch (layer) {
    case 'import':
      $('#import').hidden = true;
      resetImport();
      break;
    case 'settings':
      $('#settings').hidden = true;
      $('#settings-button').setAttribute('aria-expanded', 'false');
      break;
    case 'icons':
      $('#icon-editor').hidden = true;
      break;
    case 'bookmarks':
      $('#bookmarks').hidden = true;
      break;
    case 'ask':
      $('#ask-ai').hidden = true;
      break;
    case 'book':
      showList();
      break;
    case 'folder': {
      const folder = findItem(ST.curFolder);
      ST.curFolder = folder ? parentOf(folder) : ROOT;
      ST.sorting = false;
      ST.renaming = null;
      ST.moving = null;
      renderList();
      break;
    }
  }
}
/** 「戻る」が押されたとき：戻った先より上に記録した画面を閉じる（すでに閉じていれば、さらに1つ戻る） */
function onPopState(e: PopStateEvent) {
  const state = e.state;
  if (!state || state.run !== RUN_ID) {
    history.back(); // 再読み込みの前の履歴は飛ばす
    return;
  }
  const depth = state.slr || 0;
  if (depth >= openLayers.length) return;
  let closed = false;
  while (openLayers.length > depth) {
    const layer = openLayers.pop()!;
    if (isLayerOpen(layer)) {
      closeLayer(layer);
      closed = true;
    }
  }
  if (!closed && openLayers.length) history.back();
}
// 画面の操作の受け付け（main.js から1回だけ呼ぶ）
export function init() {
  addEventListener('popstate', onPopState);
  try {
    history.replaceState({ slr: 0, run: RUN_ID }, '');
  } catch (e) {}
}
