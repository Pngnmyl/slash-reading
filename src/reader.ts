// 本の画面：描画、分割・ドラッグ・再結合、元に戻す・やり直す、ページめくり、検索モード、効果音、設定
import { askAi } from './ask.js';
import { bookmarkOf, goToPendingBookmark, toggleBookmark, updateBookmarkMarks } from './bookmarks.js';
import { pushLayer } from './history.js';
import {
  CARD_MAX_CHARS,
  INDEX_SEPARATOR,
  customIcons,
  isAiService,
  settings,
  ST,
  limitDepths,
  saveBook,
} from './state.js';
import { schedulePush } from './sync.js';
import type { Press, Sentence, UndoEntry } from './types.js';
import { $, listEl, escapeHtml } from './util.js';

/** 元に戻す履歴の上限（操作の数） */
const UNDO_LIMIT = 200;
/** これより多くの文が変わったときは、1文ずつではなく全体を描き直す */
const PARTIAL_RENDER_LIMIT = 40;
/** 長押しと判定するまでの時間（ミリ秒）。タッチでドラッグを始めるとき */
const LONG_PRESS_MS = 350;
/** マウスでドラッグを始める移動量（px） */
const MOUSE_DRAG_START_PX = 5;
/** 長押しの判定中に、これ以上指が動いたらスクロールと見なして取りやめる（px） */
const TOUCH_SCROLL_PX = 14;
/** ドラッグで深さを1段変える横の移動量（px）。これの何倍動かしたかで、何段変えるかが決まる */
const DEPTH_STEP_PX = 30;
/** 効果音の長さ（秒）：分割の音と、展開・折りたたみの音 */
const CUT_SOUND_SECONDS = 0.14,
  PAGE_SOUND_SECONDS = 0.26;
/**
 * 効果音の音量。ページをめくる音は、分割の音と同じ大きさに聞こえるように、実際に鳴らした音の大きさを測って合わせた値
 * （いちばん大きい50ミリ秒の大きさをそろえる。tests/reader.spec.ts で差が小さいことを確かめている）。
 * 分割の音は、いつも同じ雑音を使うようにしたとき、それまでの平均より約0.75dB小さかったので、0.5 から少し上げた
 */
const CUT_SOUND_VOLUME = 0.54,
  PAGE_SOUND_VOLUME = 0.42;
/** 案内の文を消すまでの時間（ミリ秒） */
const NOTE_MS = 4000;
/** スラッシュしたときの画像を、⊕⊖ の代わりに出しておく時間（ミリ秒。切った位置の縦線の効果と同じ長さ） */
const CUT_ICON_MS = 500;
/** コピーボタンを「済み」の見た目（✓）にしておく時間（ミリ秒） */
const COPIED_MARK_MS = 1500;
/** ブックマークのボタンの絵（しおり）。付いているときは塗りつぶす（CSSで aria-pressed を見て塗る） */
const BOOKMARK_ICON =
  '<svg class="bookmark-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
  '<path d="M4 2.5h8v11l-4-3-4 3z"/></svg>';
/**
 * コピーボタンの絵（2枚重なった紙）。文字の記号（⧉ など）は端末によって表示できないことがあるので、図で描く。
 * 色は文字の色（currentColor）に合わせ、読み上げはボタンの aria-label を使う
 */
const COPY_ICON =
  '<svg class="copy-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
  '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M3.5 10.5h-1v-8h8v1"/></svg>';
/** 端末の設定を保存する場所（localStorage のキー） */
export const SETTINGS_KEY = 'slr-opt';

/** 保存された設定の形（保存データやほかのタブから来るため、値は確かめてから使う） */
type SavedSettings = { snd?: unknown; fx?: unknown; ind?: unknown; fs?: unknown; ai?: unknown };

// ---- 最後に読んだ文 ----

/** i 番目の文を、最後に読んだ文として記録する */
export function markLastRead(i: number) {
  ST.lastSentence = i;
  ST.lastSentenceAt = Date.now();
}
/** 最後に読んだ文が画面の上に来るように動かす（本を開いたとき、続きから読めるように） */
export function scrollToLastRead() {
  const el = document.querySelectorAll('.sentence')[ST.lastSentence];
  if (ST.lastSentenceAt && el) el.scrollIntoView({ block: 'start' });
}

// ---- ブロックの変更と、元に戻す・やり直す ----
// 履歴には、1回の操作で変わった文だけを、変更前と変更後のブロック列（JSON）として記録する。
// 戻すときは、文が変更後のままのときだけ戻す（ほかの端末から届いた変更は戻さない）

/** s 番目の文のブロックを change で変え、変わっていれば履歴に記録して、その文を描き直す */
export function editBlocks(s: number, change: () => void) {
  const x = ST.sentences[s],
    before = JSON.stringify(x.blocks);
  change();
  // 動かした結果、直前より2段以上深くなったブロックがあれば直す（ガイド線がつながらなくなるため）
  limitDepths(x.blocks);
  const after = JSON.stringify(x.blocks);
  if (before !== after) {
    ST.undoStack.push([{ index: s, text: x.text, before, after }]);
    if (ST.undoStack.length > UNDO_LIMIT) ST.undoStack.shift();
    ST.redoStack = [];
    // ほかの端末・タブと合わせるとき、この時刻の新しいほうを採用する
    x.blocksAt = Date.now();
  }
  renderSentences([s]);
}
/** 履歴の1操作を当てはめる（from の状態のままの文だけを to に変える）。変えた文の番号を返す */
export function applyHistory(entry: UndoEntry, from: 'before' | 'after', to: 'before' | 'after'): number[] {
  const now = Date.now(),
    changed: number[] = [];
  for (const c of entry) {
    const x = ST.sentences[c.index];
    // 取り込み直しで文が入れ替わった、またはほかの端末・タブが先に変えた文は、触らない（相手の変更を消さないため）
    if (!x || x.text !== c.text || JSON.stringify(x.blocks) !== c[from]) continue;
    x.blocks = JSON.parse(c[to]);
    x.blocksAt = now;
    // 戻した結果が見えるように、英文の表示に戻して展開する
    x.page = 0;
    if (!x.open) {
      x.open = true;
      x.openAt = now;
    }
    changed.push(c.index);
  }
  return changed;
}
/** 元に戻す（戻せなかった操作は、やり直しの履歴に積まない） */
export function undo() {
  const entry = ST.undoStack.pop();
  if (!entry) return;
  const changed = applyHistory(entry, 'after', 'before');
  if (changed.length) ST.redoStack.push(entry);
  else showNote('ほかの端末で変更されたため、戻せませんでした');
  renderSentences(changed);
}
/** やり直す */
export function redo() {
  const entry = ST.redoStack.pop();
  if (!entry) return;
  const changed = applyHistory(entry, 'before', 'after');
  if (changed.length) ST.undoStack.push(entry);
  else showNote('ほかの端末で変更されたため、やり直せませんでした');
  renderSentences(changed);
}
/** 画面の下に案内を出し、しばらくしたら元の表示に戻す */
export function showNote(message: string) {
  clearTimeout(ST.noteTimer);
  $('#book-message').textContent = message;
  ST.noteTimer = setTimeout(() => {
    // 保存に失敗しているあいだは、その警告を出したままにする
    if (!(ST.bookSaveFailed || ST.itemsSaveFailed)) updateFindUi();
  }, NOTE_MS);
}

// ---- 文のHTML ----

// カード：1枚目は英文、続いて表示用の列（和訳など）、最後尾はメモ。折りたたんだままでも、展開していてもめくれる

/** 文のカードの枚数（英文・表示用の列・メモ） */
const cardCount = (x: Sentence) => x.columns.length + 2;
/** カードの位置 page が、最後尾のメモか */
const isMemoPage = (x: Sentence, page: number) => page === x.columns.length + 1;
/** i 番目の文のカードを書き換え中なら、その書き換え（文が入れ替わっていたら、書き換え中ではない） */
const cardEditOf = (i: number) => {
  const edit = ST.cardEdit;
  return edit && edit.index === i && edit.text === ST.sentences[i]?.text ? edit : null;
};
/** カードの見出し（列の見出し。最後尾は「メモ」） */
const cardHeading = (x: Sentence, page: number) => (isMemoPage(x, page) ? 'メモ' : columnHeading(page - 1));
/** 表示用の列（k 番目。0から）の見出し（見出しがなければ「列1」など） */
export const columnHeading = (k: number) => ST.cfg.head[k] || '列' + (k + 1);
/** カードの中身（表示用の列の値、またはメモ） */
const cardValue = (x: Sentence, page: number) => (isMemoPage(x, page) ? x.memo : x.columns[page - 1] || '');

/** ページめくりのボタン（step：1 なら次のカード、-1 なら前のカード。カードの書き換え中は押せない） */
export const pageButton = (i: number, step: number) => {
  const x = ST.sentences[i],
    page = x.page || 0,
    disabled = !!cardEditOf(i) || (step > 0 ? page >= cardCount(x) - 1 : page <= 0);
  return `<button class="page-button" data-sentence="${i}" data-step="${step}" aria-label="${step > 0 ? '次のカード' : '前のカード'}"${disabled ? ' disabled' : ''}>${step > 0 ? '▶' : '◀'}</button>`;
};
/** めくった先のカード（x.page が1以上）：見出し、中身（書き換え中なら書く欄）、ボタン */
export const cardHtml = (x: Sentence, i: number) => {
  const page = x.page!,
    memo = isMemoPage(x, page),
    heading = cardHeading(x, page),
    value = cardValue(x, page),
    edit = cardEditOf(i),
    head = `<div class="column-heading">${escapeHtml(heading)}　${page + 1} / ${cardCount(x)}</div>`;
  if (edit && edit.page === page)
    return (
      head +
      `<textarea class="card-editor" data-sentence="${i}" maxlength="${CARD_MAX_CHARS}" rows="4" aria-label="${escapeHtml(heading)}を書き換える">${escapeHtml(edit.draft)}</textarea>` +
      `<div class="card-actions"><button class="card-save" data-sentence="${i}">保存</button>` +
      `<button class="card-cancel" data-sentence="${i}">取消</button></div>`
    );
  return (
    head +
    // 空のときは、空だと分かる文字を薄く出す
    `<p class="column-text${value ? '' : ' empty'}">${escapeHtml(value || (memo ? '（メモはまだありません）' : '（空）'))}</p>` +
    `<div class="card-actions"><button class="back-to-english" data-sentence="${i}">元の英文に戻る</button>` +
    `<button class="card-edit" data-sentence="${i}">${memo && !value ? 'メモを書く' : '編集'}</button></div>`
  );
};
/** 展開した文の、ブロックの並び */
const blocksHtml = (x: Sentence, i: number) =>
  x.blocks
    .map(
      (b, k) =>
        `<div class="block" data-sentence="${i}" data-block="${k}" data-depth="${b.d}">` +
        x.words
          .slice(b.s, b.e)
          .map((w, j) => wordHtml(w, b.s + j))
          .join(' ') +
        '</div>',
    )
    .join('');
/** 折りたたんだ文（1行の英文。検索モードでは単語ごとのリンク） */
const flatHtml = (x: Sentence) =>
  `<p class="flat">${x.words.map((w, j) => (settings.findMode ? wordHtml(w, j) : escapeHtml(w))).join(' ')}</p>`;

/**
 * 1文のHTML：左上のブックマークのボタンとインデックス、⊕/⊖ のボタン、本文（折りたたみ＝1行の英文、展開＝ブロックの並び、
 * カードをめくった先＝そのカード）、ページめくりのボタン（右上の ▶ はいつも、左の ◀ はめくった先だけ）、左下のコピーボタン。
 * 文字はすべて escapeHtml を通す（取り込んだ表にタグが入っていても、実行されないように）
 */
export const sentenceHtml = (x: Sentence, i: number) => {
  const cls =
    'sentence' +
    (x.open ? ' open' : '') +
    (x.page ? ' paging' : '') +
    (ST.lastSentenceAt && i === ST.lastSentence ? ' last-read' : '') +
    (x.id ? ' has-index' : '') +
    (bookmarkOf(i) ? ' bookmarked' : '');
  // ⊕⊖ の代わりの画像があれば、印（icon-open / icon-closed）を付け、CSSで画像を出す（記号は隠し、読み上げは aria-label）
  const icon = x.open ? (customIcons.open ? ' icon-open' : '') : customIcons.closed ? ' icon-closed' : '';
  const toggle = `<button class="toggle${icon}" data-sentence="${i}" aria-label="${x.open ? '折りたたむ' : '展開する'}">${x.open ? '⊖' : '⊕'}</button>`;
  const body = x.page ? cardHtml(x, i) : x.open ? blocksHtml(x, i) : flatHtml(x);
  return (
    `<article class="${cls}">${bookmarkButtonHtml(i)}${indexHtml(x)}${toggle}${x.page ? pageButton(i, -1) : ''}<div class="sentence-body">${body}</div>` +
    pageButton(i, 1) +
    copyButtonHtml(i) +
    '</article>'
  );
};
/** 文の左上（インデックスの左）に置く、ブックマークのボタン。メモがあれば、マウスを乗せると出す */
const bookmarkButtonHtml = (i: number) => {
  const mark = bookmarkOf(i);
  return (
    `<button class="bookmark-button" type="button" data-sentence="${i}" aria-pressed="${!!mark}" aria-label="ブックマーク"` +
    ` title="${escapeHtml(mark?.note || (mark ? 'ブックマークを外す' : 'ブックマークする'))}">${BOOKMARK_ICON}</button>`
  );
};
/** 文の左下に置く、英文をコピーするボタン（折りたたみ・展開・ページめくり中のどれでも、コピーするのは英文） */
const copyButtonHtml = (i: number) =>
  `<button class="copy-sentence" type="button" data-sentence="${i}" aria-label="英文をコピー" title="英文をコピー">${COPY_ICON}</button>` +
  // コピーボタンの右：AIに渡すプロンプトをコピーして、AIのページを開く（ask.ts）
  `<button class="ask-ai" type="button" data-sentence="${i}" aria-label="AIに聞く（プロンプトをコピー）" title="AIに聞く（プロンプトをコピー）">AI</button>`;
/** インデックスの列の見出し（古いデータには見出しがないので、1列の「ID」とする） */
const indexNames = () => ST.cfg.idxHead || (ST.cfg.id >= 0 ? ['ID'] : []);
/** 文のインデックスの [値, 列名] の並び（値が空の列は除く） */
export const indexPairs = (x: Sentence): [string, string][] => {
  const names = indexNames();
  return x.id
    .split(INDEX_SEPARATOR)
    .map((value, j): [string, string] => [value.trim(), names[j] || 'インデックス'])
    .filter(([value]) => value);
};
/**
 * 文の左上に小さく出すインデックス（例「2 - 15」）。値が空の列は出さない。
 * マウスを乗せる・タップすると、列名（例「章 - 番号」）を出す（data-names の文字をCSSで表示する）
 */
export const indexHtml = (x: Sentence) => {
  const pairs = indexPairs(x);
  if (!pairs.length) return '';
  const values = pairs.map(p => p[0]).join(' - '),
    columnNames = pairs.map(p => p[1]).join(' - ');
  return (
    `<button class="sentence-index" type="button" data-names="${escapeHtml(columnNames)}"` +
    ` aria-label="${escapeHtml(columnNames + '：' + values)}">${escapeHtml(values)}</button>`
  );
};
/** 単語の辞書（Oxford Learner's Dictionaries）の検索URL。前後の記号は除き、小文字にする */
export const dictionaryUrl = (word: string) =>
  'https://www.oxfordlearnersdictionaries.com/search/english/?q=' +
  encodeURIComponent(word.replace(/[^A-Za-z'’-]/g, '').toLowerCase());
/**
 * 1単語のHTML。data-word は文の中での単語の番号（タップした位置で分割するのに使う）。
 * 検索モードでは辞書へのリンク（別のタブで開き、開いた先からこのページを操作させない）
 */
export const wordHtml = (word: string, i: number) =>
  settings.findMode
    ? `<a class="word" href="${dictionaryUrl(word)}" target="_blank" rel="noopener noreferrer" data-word="${i}">${escapeHtml(word)}</a>`
    : `<span class="word" data-word="${i}">${escapeHtml(word)}</span>`;

// ---- 描画 ----

/** ブロックの深さ（インデント）を、HTMLのstyle属性ではなくJSから指定する（CSPでstyle属性を禁止しているため） */
export function applyDepths(root: ParentNode) {
  root.querySelectorAll<HTMLElement>('.block').forEach(e => e.style.setProperty('--depth', e.dataset.depth!));
}
/** すべての文を描き直す */
export function render() {
  // 押している途中のブロックは描き直すと消えるので、押していることを取りやめる（ドラッグ中なら呼ぶ側が待つ）
  if (ST.press && !ST.press.dragging) cancelPress();
  // カードを書いている途中なら、描き直したあとも書く欄にフォーカスを戻す（同期などで描き直しても、書き続けられるように）
  const writing = document.activeElement?.classList.contains('card-editor')
    ? (document.activeElement as HTMLTextAreaElement)
    : null;
  const caret = writing ? [writing.selectionStart, writing.selectionEnd] : null;
  updateBookmarkMarks(); // 文ごとのブックマークを調べてから描く
  listEl.innerHTML = ST.sentences.map(sentenceHtml).join('');
  applyDepths(listEl);
  if (caret) {
    const editor = listEl.querySelector<HTMLTextAreaElement>('.card-editor');
    editor?.focus();
    editor?.setSelectionRange(caret[0], caret[1]);
  }
  afterRender();
}
/** 描き直したあとに、フォーカスを置くボタン（描き直す前にフォーカスがあったボタンに対応するもの） */
function focusTarget(active: HTMLElement) {
  if (active.classList.contains('toggle')) return '.toggle';
  if (active.classList.contains('page-button')) return `.page-button[data-step="${active.dataset.step}"]`;
  if (active.classList.contains('back-to-english')) return '.page-button[data-step="1"]';
  if (active.classList.contains('card-editor')) return '.card-editor';
  if (active.classList.contains('card-edit')) return '.card-edit';
  if (active.classList.contains('copy-sentence')) return '.copy-sentence';
  if (active.classList.contains('ask-ai')) return '.ask-ai';
  if (active.classList.contains('bookmark-button')) return '.bookmark-button';
  return null;
}
/** 指定した文だけを描き直す（多数ある場合や、画面と文の数が合わないときは全体を描き直す） */
export function renderSentences(indexes: number[]) {
  indexes = [...new Set(indexes)].filter(i => ST.sentences[i]);
  if (indexes.length > PARTIAL_RENDER_LIMIT || listEl.children.length !== ST.sentences.length) return render();
  updateBookmarkMarks();
  // 1文ずつ作り直して差し替える（全体を描き直すと、長い本では遅く、スクロール位置やフォーカスも失われるため）
  const rendered = indexes.map(i => {
    const x = ST.sentences[i],
      old = listEl.children[i],
      active = document.activeElement as HTMLElement,
      focus = old.contains(active) ? focusTarget(active) : null;
    const tpl = document.createElement('template');
    tpl.innerHTML = sentenceHtml(x, i);
    const el = tpl.content.firstElementChild as HTMLElement;
    applyDepths(el);
    listEl.replaceChild(el, old);
    if (focus) {
      // そのボタンが押せなくなっていたら（最後の列の ▶ など）、ほかのボタンへ
      let btn = el.querySelector<HTMLButtonElement>(focus);
      if (!btn || btn.disabled) btn = el.querySelector('.page-button:not(:disabled)') || el.querySelector('.toggle');
      btn?.focus();
    }
    return el;
  });
  updateLastReadMark();
  afterRender(rendered);
}
/** 最後に読んだ文の印を、いまの文だけに付ける */
export function updateLastReadMark() {
  const last = ST.lastSentenceAt && listEl.children[ST.lastSentence];
  listEl.querySelectorAll('.sentence.last-read').forEach(e => {
    if (e !== last) e.classList.remove('last-read');
  });
  if (last && !last.classList.contains('last-read')) last.classList.add('last-read');
}
/** 描き直したあと：ボタンの状態、ガイド線、保存と同期、待っているブックマークの文への移動 */
export function afterRender(rendered?: HTMLElement[]) {
  $('#undo').disabled = !ST.undoStack.length;
  $('#redo').disabled = !ST.redoStack.length;
  fitGuides(rendered);
  saveBook();
  schedulePush();
  goToPendingBookmark(); // ブックマーク一覧から開いた本の中身が、同期で届いたとき
}
/** 検索ボタンの押された状態と、検索モードの案内を、いまの設定に合わせる */
export function updateFindUi() {
  $('#find').setAttribute('aria-pressed', String(settings.findMode));
  $('#book-message').textContent = settings.findMode ? '単語をタップすると、辞書で検索します' : '';
}
/**
 * 展開した文の、左のガイド線の長さを、最後のブロックの高さに合わせる。
 * 先頭のブロックが ⊖ ボタンの近くにあるときは印（near）を付ける（見た目の調整用）
 */
export function fitGuides(sentences?: HTMLElement[]) {
  // 先に位置をすべて測ってから書き込む（測ると書くを交互にすると、そのたびに配置の計算が走って遅い）
  const measured: [HTMLElement, HTMLElement, number, boolean][] = [];
  (sentences || document.querySelectorAll<HTMLElement>('.sentence.open')).forEach((sn: HTMLElement) => {
    if (!sn.classList.contains('open')) return;
    const blocks = sn.querySelectorAll<HTMLElement>('.block');
    if (!blocks.length) return;
    const top = sn.getBoundingClientRect().top,
      middle = (e: Element) => {
        const r = e.getBoundingClientRect();
        return r.top + r.height / 2 - top;
      },
      toggleBottom = sn.querySelector('.toggle')!.getBoundingClientRect().bottom - top;
    // 先頭のブロックの中心が ⊖ ボタンの下端（の6px下）より上なら、⊖ ボタンと同じ行にある（線の引き方を変える）
    measured.push([sn, blocks[0], middle(blocks[blocks.length - 1]), middle(blocks[0]) <= toggleBottom + 6]);
  });
  measured.forEach(([sn, first, guide, near]) => {
    sn.style.setProperty('--guide-length', guide + 'px');
    first.classList.toggle('near', near);
  });
}
/** 指を離すまで描き直しを待つ（最長約6秒）。ドラッグ中に同期が届いても、動かしているブロックが消えないように */
export function renderWhenIdle(tries = 0) {
  // 400ミリ秒ごとに15回まで待つ。それでも離さなければ描き直す（同期の内容を表示しないままにしないため）
  if (ST.press && tries < 15) setTimeout(() => renderWhenIdle(tries + 1), 400);
  else render();
}

// ---- 効果音と、切れ目の効果 ----

/** 効果音の種類：分割（紙を切る音）、展開・折りたたみ（ページをめくる音） */
export type SoundKind = 'cut' | 'open' | 'close';

/** 効果音を鳴らす。再生部品がOSに止められていたら（アプリが裏に回った、着信があった など）、再開してから鳴らす */
export function playSound(kind: SoundKind = 'cut') {
  const play = () => (kind === 'cut' ? cutSound(ST.audio!) : pageTurnSound(ST.audio!, kind === 'open'));
  try {
    // 再生部品は、利用者の操作（タップ）の中で作る必要があるため、初めて鳴らすときに作る
    ST.audio = ST.audio || new AudioContext();
    if (ST.audio.state !== 'running') {
      ST.audio.resume().then(play, () => {});
      return;
    }
    play();
  } catch (e) {
    // 音が出せない環境でも、操作は続ける
  }
}
/**
 * 雑音を、帯域フィルター（周波数 from → to へ動かす）を通して鳴らす。どの効果音もこの組み立て。
 * samples は雑音の波形（長さで音の長さが決まる）。高い周波数ほど「シャッ」、低いほど「ザッ」に聞こえる。
 * 音の大きさの変化（ふくらみ・消え方）は、すべて波形 samples の中に作っておく。
 * 音量（gain）の時間変化で作ると、ブラウザが音を鳴らし始めるまでのわずかな遅れ（0〜十数ミリ秒。毎回ちがう）の分だけ
 * 音量の変化が先に進んでしまい、押すたびに大きさがばらつくため（鳴り始めに素早く小さくなる分割の音で、最大8dBほど）
 */
function playNoise(
  ac: AudioContext,
  samples: Float32Array,
  band: { from: number; to: number; q: number },
  sound: { volume: number; highpass?: number },
) {
  const now = ac.currentTime,
    seconds = samples.length / ac.sampleRate,
    buffer = ac.createBuffer(1, samples.length, ac.sampleRate);
  buffer.getChannelData(0).set(samples);
  const source = ac.createBufferSource(),
    filter = ac.createBiquadFilter(),
    gain = ac.createGain();
  source.buffer = buffer;
  filter.type = 'bandpass';
  filter.Q.value = band.q;
  filter.frequency.setValueAtTime(band.from, now);
  filter.frequency.exponentialRampToValueAtTime(band.to, now + seconds);
  // 音量は最後まで同じにし、終わりだけ素早く絞る（波形の終わりで「プツッ」と鳴らないように。
  // 波形はもう十分に小さくなっているので、ここが遅れても大きさは変わらない）
  gain.gain.setValueAtTime(sound.volume, now);
  gain.gain.setValueAtTime(sound.volume, now + seconds * 0.9);
  gain.gain.linearRampToValueAtTime(0, now + seconds);
  let chain: AudioNode = source.connect(filter);
  // 低い音（机に響くような音）を除くと、紙らしい軽い音になる
  if (sound.highpass) {
    const low = ac.createBiquadFilter();
    low.type = 'highpass';
    low.frequency.setValueAtTime(sound.highpass, now);
    chain = chain.connect(low);
  }
  chain.connect(gain).connect(ac.destination);
  source.start();
}
/** 分割の音の雑音の種（いつも同じ雑音にして、押すたびに大きさが変わらないようにする） */
const CUT_SOUND_SEED = 20261211;
/** 分割の音の波形（サンプリング周波数ごとに1回だけ作り、使い回す） */
const cutSamples = new Map<number, Float32Array>();
/**
 * 種から作る、決まった雑音（-1〜1）。でたらめに作ると、雑音ごとに帯域フィルターを通ったあとの大きさが
 * 少しずつちがう（30回で1.3dBほど）ので、同じ種からいつも同じ雑音を作る（mulberry32 という小さな乱数の作り方）
 */
function seededNoise(length: number, seed: number): Float32Array {
  const noise = new Float32Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    noise[i] = ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  }
  return noise;
}
/**
 * 紙を切るような短い音：だんだん小さくなる雑音を、高い音から低い音へ素早く下げる（「シュッ」）。
 * 消え方（鳴り始めから素早く小さくなる）は波形の中に作る：直線で0へ下げる形と、
 * 鳴らし終わりまでに 1/1000（-60dB）まで下がる指数の形を掛け合わせる（以前、音量の時間変化で作っていた形と同じ）
 */
export function cutSound(ac: AudioContext) {
  try {
    let samples = cutSamples.get(ac.sampleRate);
    if (!samples) {
      const length = Math.floor(ac.sampleRate * CUT_SOUND_SECONDS),
        LAST_LEVEL = 0.001;
      samples = seededNoise(length, CUT_SOUND_SEED);
      for (let i = 0; i < length; i++) samples[i] *= (1 - i / length) * Math.pow(LAST_LEVEL, i / length);
      cutSamples.set(ac.sampleRate, samples);
    }
    playNoise(ac, samples, { from: 7000, to: 1800, q: 1.2 }, { volume: CUT_SOUND_VOLUME });
  } catch (e) {}
}
/**
 * ページをめくるような音（「パラッ」）：紙がこすれるざらついた音が膨らんで消え、最後に紙が落ち着く「パサッ」が付く。
 * 展開（opening）は低い音から高い音へ、折りたたみは高い音から低い音へ動かし、開く・閉じるを聞き分けられるようにする
 */
export function pageTurnSound(ac: AudioContext, opening: boolean) {
  try {
    const length = Math.floor(ac.sampleRate * PAGE_SOUND_SECONDS),
      samples = new Float32Array(length);
    // ざらつき：雑音の大きさを、短い区切り（約1.5ミリ秒）ごとにでたらめに揺らす
    const GRAIN = Math.max(1, Math.round(ac.sampleRate / 700));
    let grain = 1;
    for (let i = 0; i < length; i++) {
      const p = i / length; // 音の中の位置（0〜1）
      if (i % GRAIN === 0) grain = 0.5 + Math.random() * 0.5;
      const swell = Math.sin(Math.PI * Math.min(1, p * 1.15)), // ふくらんで消える山（後半の15%は0）
        settle = p > 0.78 ? 1.6 * Math.exp(-(p - 0.78) * 40) : 0; // 最後の「パサッ」
      samples[i] = (Math.random() * 2 - 1) * grain * (0.7 * swell + settle);
    }
    const band = opening ? { from: 1500, to: 5000, q: 0.7 } : { from: 5000, to: 1600, q: 0.7 };
    playNoise(ac, samples, band, { volume: PAGE_SOUND_VOLUME, highpass: 500 });
  } catch (e) {}
}
/** 切った位置に縦線を一瞬出し、新しいブロックを動きで見せる */
export function showCutEffect(rect: DOMRect, s: number, k: number) {
  const line = document.createElement('i');
  line.className = 'cut-line';
  // 位置と高さは切った単語に合わせる（CSPで禁止しているのはHTMLのstyle属性で、JSから指定するのはかまわない）
  line.style.cssText = `left:${rect.left - 2}px;top:${rect.top - 8}px;height:${rect.height + 16}px`;
  document.body.append(line);
  setTimeout(() => line.remove(), 500);
  listEl.querySelector(`[data-sentence="${s}"][data-block="${k}"]`)?.classList.add('appearing');
}

// ---- 分割（単語のタップ） ----

/** s 番目の文の k 番目のブロックを、i 番目の単語の前で分ける（後ろは1段深くなる）。el は押した単語 */
export function splitAt(s: number, k: number, i: number, el: Element) {
  const b = ST.sentences[s].blocks[k];
  if (settings.findMode) return;
  if (i <= b.s) return; // ブロックの先頭の単語では分けない
  const rect = el.getBoundingClientRect(); // 描き直す前に、効果を出す位置を測っておく
  markLastRead(s);
  editBlocks(s, () => ST.sentences[s].blocks.splice(k, 1, { s: b.s, e: i, d: b.d }, { s: i, e: b.e, d: b.d + 1 }));
  if (settings.effect) showCutEffect(rect, s, k + 1);
  if (settings.sound) playSound('cut');
  showCutIcon(s);
}
/**
 * スラッシュしたときの画像が指定してあれば、その文の ⊕⊖ を少しのあいだその画像に切り替える（指定がなければ何もしない）。
 * 画像の指定は利用者が選んだものなので、「分割の効果」の設定とは別に動かす
 */
function showCutIcon(s: number) {
  if (!customIcons.cut) return;
  const toggle = listEl.children[s]?.querySelector('.toggle');
  if (!toggle) return;
  toggle.classList.add('icon-cut');
  // 時間内に描き直されたら、新しいボタンには印がないので、そのまま元の画像に戻る（古いボタンから外すだけで害はない）
  setTimeout(() => toggle.classList.remove('icon-cut'), CUT_ICON_MS);
}

// ---- ドラッグ（左右で深さを変える、直前のブロックに重ねて再結合する） ----

/** 押している状態を取りやめる（ドラッグ中だったなら、描き直して元の位置に戻す） */
function cancelPress(redraw = false) {
  if (!ST.press) return;
  clearTimeout(ST.press.timer);
  const wasDragging = ST.press.dragging;
  ST.press = null;
  if (redraw || wasDragging) render();
}
/** ドラッグを始める（ブロックを浮き上がらせ、指が外へ出ても動きを受け取れるようにする） */
function startDrag(press: Press) {
  clearTimeout(press.timer);
  press.dragging = true;
  press.el.classList.add('lifted');
  try {
    press.el.setPointerCapture(press.pointerId);
  } catch (e) {}
}
/**
 * ブロックを押したとき：押した位置と単語を記録する。このあとの動きで、タップ（分割）・ドラッグ・スクロールを見分ける
 * （クリックではなく pointer の操作で受けるのは、タッチとマウスを同じ処理で扱い、長押しも判定するため）
 */
function onPointerDown(e: PointerEvent) {
  if (ST.press) cancelPress();
  const el = (e.target as Element).closest<HTMLElement>('.block');
  if (!el || e.button > 0) return; // 右クリックなどは無視
  const press: Press = (ST.press = {
    el,
    sentence: +el.dataset.sentence!,
    block: +el.dataset.block!,
    startX: e.clientX,
    startY: e.clientY,
    pointerId: e.pointerId,
    dragging: false,
    isMouse: e.pointerType === 'mouse',
    word: (e.target as Element).closest<HTMLElement>('.word'),
    depthChange: 0,
    merging: false,
  });
  // タッチでは長押しでドラッグを始める（先頭のブロックは動かせない）
  press.timer = setTimeout(() => {
    if (ST.press !== press || press.block === 0) return;
    startDrag(press);
    navigator.vibrate?.(12);
  }, LONG_PRESS_MS);
}
/**
 * 横に動かした量 dx から、深さを何段変えるか（DEPTH_STEP_PX ごとに1段。大きく動かせば何段でも続けて変わる）。
 * 動ける範囲は、浅い側は0段まで、深い側は直前のブロックの1段下まで（木の形を保つため）。行き過ぎた分は、動ける端で止める
 */
export function depthChangeFor(dx: number, depth: number, previousDepth: number): number {
  const steps = Math.trunc(dx / DEPTH_STEP_PX); // 30px 未満は0段（少し揺れただけでは変えない）
  return Math.max(-depth, Math.min(previousDepth + 1 - depth, steps));
}
/** 押したまま動かしたとき：ドラッグを始めるか、スクロールと見なして取りやめる。ドラッグ中は、動かした先に応じて深さ・再結合を決める */
function onPointerMove(e: PointerEvent) {
  const press = ST.press;
  if (!press) return;
  const dx = e.clientX - press.startX,
    dy = e.clientY - press.startY,
    moved = Math.hypot(dx, dy);
  if (!press.dragging) {
    if (press.isMouse && press.block > 0 && moved > MOUSE_DRAG_START_PX) startDrag(press);
    else {
      if (moved > TOUCH_SCROLL_PX) cancelPress();
      return;
    }
  }
  const blocks = ST.sentences[press.sentence]?.blocks,
    cur = blocks?.[press.block],
    prev = blocks?.[press.block - 1],
    prevEl = listEl.querySelector(`[data-sentence="${press.sentence}"][data-block="${press.block - 1}"]`);
  // 同期などで文が変わり、動かしているブロックがなくなった
  if (!cur || !prev || !prevEl) return cancelPress();
  // 直前のブロックの上に重ねていれば再結合。そうでなければ、横に動かした量で深さを変える
  const r = prevEl.getBoundingClientRect();
  press.merging = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  press.depthChange = press.merging ? 0 : depthChangeFor(dx, cur.d, prev.d);
  // 指に付いてくるように動かし、離したら何が起きるかを表示する（data-hint の文字はCSSで出す）
  press.el.style.transform = `translate(${dx}px,${dy}px)`;
  const steps = Math.abs(press.depthChange),
    count = steps > 1 ? `（${steps}段）` : '', // 2段以上動くときは、段数も出す
    hint = press.merging ? '再結合' : press.depthChange < 0 ? '下へ' + count : steps ? 'インデント' + count : '';
  if (hint) press.el.dataset.hint = hint;
  else delete press.el.dataset.hint;
}
/** 指を離したとき：動かしていなければタップ（その単語の前で分割）、ドラッグしていれば再結合か深さの変更 */
function onPointerUp() {
  const press = ST.press;
  if (!press) return;
  clearTimeout(press.timer);
  ST.press = null;
  const { sentence: s, block: k } = press;
  if (!press.dragging) {
    if (press.word) splitAt(s, k, +press.word.dataset.word!, press.word);
    return;
  }
  if (press.merging)
    editBlocks(s, () => {
      const b = ST.sentences[s].blocks;
      // 2つのブロックを1つにする（深さは前のブロックに合わせる）
      b.splice(k - 1, 2, { s: b[k - 1].s, e: b[k].e, d: b[k - 1].d });
    });
  else if (press.depthChange)
    // 動かしたブロックと、その子（後ろに続く、より深いブロック）を、同じ段数だけまとめて動かす（1回の「戻す」で戻る）
    editBlocks(s, () => {
      const b = ST.sentences[s].blocks,
        base = b[k].d;
      for (let j = k; j < b.length && (j === k || b[j].d > base); j++) b[j].d += press.depthChange;
    });
  else renderSentences([s]); // 何も変わらないときも、浮かせたブロックを元の位置に戻す
}

// ---- 設定（この端末のブラウザにだけ保存し、同期はしない） ----

/** 設定を保存する（保存データの項目名は、古い版との互換のため短いまま） */
export function saveSettings() {
  const saved: SavedSettings = {
    snd: settings.sound,
    fx: settings.effect,
    ind: settings.indent,
    fs: settings.fontSize,
    ai: settings.aiService,
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
  } catch (e) {}
}
/** インデント1段の幅を変える（CSSの変数 --indent で、すべてのブロックの位置が変わる） */
export function setIndent(px: number) {
  settings.indent = px;
  document.documentElement.style.setProperty('--indent', px + 'px');
}
/** 文字の大きさを変える（CSSの変数 --font-size） */
export function setFontSize(px: number) {
  settings.fontSize = px;
  document.documentElement.style.setProperty('--font-size', px + 'px');
}
/** 保存された設定を当てはめる（壊れた値は、範囲内に直すか既定値にする） */
export function applySettings(saved: SavedSettings | null | undefined) {
  const o: SavedSettings = saved && typeof saved === 'object' ? saved : {};
  const inRange = (v: unknown, min: number, max: number, fallback: number) =>
    Number.isFinite(+(v as number)) && v !== null && v !== '' ? Math.min(max, Math.max(min, +(v as number))) : fallback;
  // 効果音と効果は、明示的に切っていない限りオン（初めて使うときと、古い版の保存データのため）
  settings.sound = o.snd !== false;
  settings.effect = o.fx !== false;
  setIndent(inRange(o.ind, 12, 48, 24));
  setFontSize(inRange(o.fs, 14, 32, 18));
  // 開くAIのページ：知らない値（壊れた値・選択肢からなくなったAI）は既定の Claude にする
  settings.aiService = isAiService(o.ai) ? o.ai : 'claude';
  $('#setting-sound').checked = settings.sound;
  $('#setting-effect').checked = settings.effect;
  $('#setting-indent').value = String(settings.indent);
  $('#setting-font-size').value = String(settings.fontSize);
  $('#setting-ai-service').value = settings.aiService;
}
/** 保存された設定を読み込んで当てはめる（読めなければ既定値） */
function loadSettings() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
  } catch (e) {}
  applySettings(saved);
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/**
 * 文の並びの中のボタン（ページめくり・元の英文に戻る・⊕/⊖・辞書へのリンク）。
 * 文は何度も描き直すので、ボタンごとではなく、並び全体で1つの受け付けにしている
 */
function onListClick(e: MouseEvent) {
  const target = e.target as Element;
  // ブックマークのボタン：付ける・外す
  const bookmark = target.closest<HTMLElement>('.bookmark-button');
  if (bookmark) {
    toggleBookmark(+bookmark.dataset.sentence!);
    return;
  }
  // AIに聞く：プロンプトをコピーして、AIのページを開く
  const ask = target.closest<HTMLElement>('.ask-ai');
  if (ask) {
    askAi(+ask.dataset.sentence!);
    return;
  }
  // コピーボタン：その文の英文をクリップボードへ
  const copy = target.closest<HTMLButtonElement>('.copy-sentence');
  if (copy) {
    copySentence(copy);
    return;
  }
  // インデックス：タップで列名を出す・しまう（スマホにはマウスを乗せる操作がないため）
  const index = target.closest('.sentence-index');
  if (index) {
    const show = !index.classList.contains('popped');
    hideIndexNames();
    index.classList.toggle('popped', show);
    return;
  }
  // カードの編集・保存・取消
  const cardButton = target.closest<HTMLButtonElement>('.card-edit,.card-save,.card-cancel');
  if (cardButton) {
    const i = +cardButton.dataset.sentence!;
    if (cardButton.classList.contains('card-edit')) startCardEdit(i);
    else if (cardButton.classList.contains('card-save')) finishCardEdit(i, true);
    else finishCardEdit(i, false);
    return;
  }
  const pager = target.closest<HTMLButtonElement>('.page-button,.back-to-english');
  if (pager && !pager.disabled) {
    const i = +pager.dataset.sentence!,
      x = ST.sentences[i];
    x.page = pager.classList.contains('back-to-english')
      ? 0
      : Math.max(0, Math.min(cardCount(x) - 1, (x.page || 0) + +pager.dataset.step!));
    renderSentences([i]);
    return;
  }
  const toggle = target.closest<HTMLElement>('.toggle');
  if (toggle) {
    const i = +toggle.dataset.sentence!,
      x = ST.sentences[i];
    x.open = !x.open;
    x.openAt = Date.now();
    // カードを見ていたら英文に戻す（⊕⊖ は英文の展開・折りたたみ）。書き換え中のカードはそのまま
    if (!cardEditOf(i)) x.page = 0;
    if (x.open) markLastRead(i);
    renderSentences([i]);
    // ⊕/⊖ を押したときだけ鳴らす（元に戻す操作や、ほかの端末から届いた変更で開いたときは鳴らさない）
    if (settings.sound) playSound(x.open ? 'open' : 'close');
    return;
  }
  // 検索モードで単語（辞書へのリンク）を押したら、検索モードを終える
  if (settings.findMode && target.closest('a.word')) {
    settings.findMode = false;
    // リンクを開く処理が終わってから描き直す（先に描き直すと、押したリンクが消えて辞書が開かない）
    setTimeout(() => {
      updateFindUi();
      render();
    }, 0);
  }
}
/**
 * 文字をクリップボードに入れる。ふつうはクリップボードの機能（navigator.clipboard）を使い、
 * 使えない・断られたとき（古いブラウザ、許可のない環境）は、選択してコピーする昔の方法で試す。どちらもだめなら失敗
 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch (e) {}
  if (!copyBySelection(text)) throw new Error('copy failed');
}
/**
 * 選択してコピーする昔の方法（すぐに結果が分かる。コピーできたら true）。
 * 画面の外に置いた入力欄の文字を選んでコピーし、すぐ取り除く。フォーカスも元に戻す
 */
export function copyBySelection(text: string): boolean {
  const area = document.createElement('textarea'),
    active = document.activeElement as HTMLElement | null;
  area.value = text;
  area.setAttribute('readonly', ''); // スマホで、キーボードが出ないように
  area.className = 'copy-buffer';
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length); // iPhone では select() だけでは全部が選ばれないため
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch (e) {}
  area.remove();
  active?.focus();
  return copied;
}
/** コピーボタンを押したとき：英文をコピーし、ボタンを少しのあいだ「済み」の見た目にして、画面の下でも知らせる */
async function copySentence(button: HTMLButtonElement) {
  const x = ST.sentences[+button.dataset.sentence!];
  if (!x) return;
  try {
    await copyText(x.text);
  } catch (e) {
    showNote('コピーできませんでした');
    return;
  }
  showNote('英文をコピーしました');
  // 描き直しでボタンが作り直されていれば、新しいボタンには印を付けない（すぐ元の見た目に戻るだけなので問題ない）
  button.classList.add('copied');
  setTimeout(() => button.classList.remove('copied'), COPIED_MARK_MS);
}
/** i 番目の文の、いま見ているカードを書き換え始める（今の内容を入れた欄を出し、すぐ書けるようにする） */
function startCardEdit(i: number) {
  const x = ST.sentences[i],
    page = x?.page || 0;
  if (!x || !page) return;
  // ほかの文を書き換え中なら、その書きかけは取りやめる（同時に書き換えるのは1枚だけ）
  const other = ST.cardEdit?.index;
  ST.cardEdit = { index: i, text: x.text, page, draft: cardValue(x, page) };
  renderSentences(other !== undefined && other !== i ? [other, i] : [i]);
  const editor = listEl.children[i]?.querySelector<HTMLTextAreaElement>('.card-editor');
  editor?.focus();
  editor?.setSelectionRange(editor.value.length, editor.value.length); // 書き足しやすいよう、最後に置く
}
/**
 * カードの書き換えを終える（save：true なら保存、false なら取消）。
 * 保存すると、書き換えた時刻を記録する（ほかの端末・タブとは、この時刻で新しいほうを使う）。保存・同期は描き直しのあとで行う
 */
function finishCardEdit(i: number, save: boolean) {
  const edit = cardEditOf(i),
    x = ST.sentences[i];
  if (!edit || !x) return;
  ST.cardEdit = null;
  if (save) {
    const value = edit.draft.replace(/\s+$/, '').slice(0, CARD_MAX_CHARS), // 最後の空白・改行だけ落とす
      now = Date.now();
    if (isMemoPage(x, edit.page)) {
      if (x.memo !== value) {
        x.memo = value;
        x.memoAt = Math.max(now, x.memoAt + 1);
      }
    } else if (x.columns[edit.page - 1] !== value) {
      x.columns[edit.page - 1] = value;
      x.columnsAt = Math.max(now, x.columnsAt + 1);
    }
  }
  renderSentences([i]);
  listEl.children[i]?.querySelector<HTMLButtonElement>('.card-edit')?.focus();
}
/** カードの書く欄に書いたとき：書きかけを覚える（描き直しても消えないように） */
function onCardEditorInput(e: Event) {
  const editor = e.target as HTMLTextAreaElement;
  if (!editor.classList?.contains('card-editor') || !ST.cardEdit) return;
  ST.cardEdit.draft = editor.value;
}
/** カードの書く欄のキー：Escape で取消、Ctrl（Mac は ⌘）+Enter で保存 */
function onCardEditorKey(e: KeyboardEvent) {
  const editor = e.target as HTMLTextAreaElement;
  if (!editor.classList?.contains('card-editor')) return;
  const i = +editor.dataset.sentence!;
  if (e.key === 'Escape') {
    e.preventDefault();
    finishCardEdit(i, false);
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    finishCardEdit(i, true);
  }
}
/** タップで出したインデックスの列名を、しまう */
function hideIndexNames() {
  listEl.querySelectorAll('.sentence-index.popped').forEach(e => e.classList.remove('popped'));
}
/** Ctrl+Z（Mac は ⌘Z）で戻す、Ctrl+Shift+Z・Ctrl+Y でやり直す。文字の入力中はブラウザの操作に任せる */
function onKeyDown(e: KeyboardEvent) {
  const typing = (e.target as Element).closest('#import,#icon-editor,textarea,select,input[type=text],input[type=url]');
  if (!(e.ctrlKey || e.metaKey) || $('#book').hidden || typing) return;
  const key = e.key.toLowerCase();
  if (key === 'z' && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
    e.preventDefault();
    redo();
  }
}
/** 設定の画面：開く・閉じる（「戻る」でも閉じられるよう履歴に記録）と、各設定の変更 */
function initSettingsPanel() {
  const panel = $('#settings'),
    button = $('#settings-button');
  const setOpen = (open: boolean) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  button.onclick = () => {
    setOpen(Boolean(panel.hidden));
    if (!panel.hidden) pushLayer('settings');
  };
  // 設定の外を押したら閉じる
  document.addEventListener('pointerdown', e => {
    if (!panel.hidden && !panel.contains(e.target as Node) && !button.contains(e.target as Node)) setOpen(false);
  });
  loadSettings();
  $('#setting-sound').onchange = () => {
    settings.sound = $('#setting-sound').checked;
    saveSettings();
  };
  $('#setting-ai-service').onchange = () => {
    const value = $('#setting-ai-service').value;
    if (isAiService(value)) settings.aiService = value;
    saveSettings();
  };
  $('#setting-effect').onchange = () => {
    settings.effect = $('#setting-effect').checked;
    saveSettings();
  };
  $('#setting-indent').oninput = () => {
    setIndent(+$('#setting-indent').value);
    saveSettings();
    // 動かしている間は、描き直しを1コマに1回にまとめる
    if (!ST.indentFrame)
      ST.indentFrame = requestAnimationFrame(() => {
        ST.indentFrame = 0;
        render();
      });
  };
  $('#setting-font-size').oninput = () => {
    setFontSize(+$('#setting-font-size').value);
    saveSettings();
    fitGuides();
  };
}
/** 本の画面の操作の受け付けを登録する */
export function init() {
  listEl.addEventListener('click', onListClick);
  listEl.addEventListener('input', onCardEditorInput);
  listEl.addEventListener('keydown', onCardEditorKey);
  listEl.addEventListener('pointerdown', onPointerDown);
  listEl.addEventListener('pointermove', onPointerMove);
  listEl.addEventListener('pointerup', onPointerUp);
  // ブラウザが操作を横取りした（スクロールを始めた など）・ほかのアプリに切り替えた：ドラッグをやめて元に戻す
  listEl.addEventListener('pointercancel', () => cancelPress(true));
  listEl.addEventListener('lostpointercapture', () => {
    if (ST.press?.dragging) cancelPress();
  });
  addEventListener('blur', () => cancelPress(true));
  // ドラッグ中は画面をスクロールさせない
  listEl.addEventListener(
    'touchmove',
    e => {
      if (ST.press?.dragging) e.preventDefault();
    },
    { passive: false },
  );
  // 長押しでメニューが出ないようにする
  listEl.addEventListener('contextmenu', e => {
    if ((e.target as Element).closest('.block')) e.preventDefault();
  });
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  $('#find').onclick = () => {
    settings.findMode = !settings.findMode;
    updateFindUi();
    render();
  };
  initSettingsPanel();
  // 画面の幅が変わると、英文の折り返しが変わり、ガイド線の長さも変わる
  addEventListener('resize', () => fitGuides());
  document.addEventListener('keydown', onKeyDown);
  // インデックスの外を押したら、出していた列名をしまう
  document.addEventListener('pointerdown', e => {
    if (!(e.target as Element).closest?.('.sentence-index')) hideIndexNames();
  });
}
