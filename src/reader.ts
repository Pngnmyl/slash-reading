// 本の画面：描画、分割・ドラッグ・再結合、元に戻す・やり直す、ページめくり、検索モード、効果音、設定
import { pushLayer } from './history.js';
import { settings, ST, limitDepths, saveBook } from './state.js';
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
/** ドラッグで深さを1段変える横の移動量（px） */
const DEPTH_STEP_PX = 30;
/** 案内の文を消すまでの時間（ミリ秒） */
const NOTE_MS = 4000;
/** 端末の設定を保存する場所（localStorage のキー） */
export const SETTINGS_KEY = 'slr-opt';

/** 保存された設定の形（保存データやほかのタブから来るため、値は確かめてから使う） */
type SavedSettings = { snd?: unknown; fx?: unknown; ind?: unknown; fs?: unknown };

// ---- 最後に読んだ文 ----

/** i 番目の文を、最後に読んだ文として記録する */
export function markLastRead(i: number) {
  ST.lastSentence = i;
  ST.lastSentenceAt = Date.now();
}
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
  limitDepths(x.blocks);
  const after = JSON.stringify(x.blocks);
  if (before !== after) {
    ST.undoStack.push([{ index: s, text: x.text, before, after }]);
    if (ST.undoStack.length > UNDO_LIMIT) ST.undoStack.shift();
    ST.redoStack = [];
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
    if (!x || x.text !== c.text || JSON.stringify(x.blocks) !== c[from]) continue;
    x.blocks = JSON.parse(c[to]);
    x.blocksAt = now;
    x.page = 0;
    if (!x.open) {
      x.open = true;
      x.openAt = now;
    }
    changed.push(c.index);
  }
  return changed;
}
export function undo() {
  const entry = ST.undoStack.pop();
  if (!entry) return;
  const changed = applyHistory(entry, 'after', 'before');
  if (changed.length) ST.redoStack.push(entry);
  else showNote('ほかの端末で変更されたため、戻せませんでした');
  renderSentences(changed);
}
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
    if (!(ST.bookSaveFailed || ST.itemsSaveFailed)) updateFindUi();
  }, NOTE_MS);
}

// ---- 文のHTML ----

/** ページめくりのボタン（step：1 なら次の列、-1 なら前の列） */
export const pageButton = (i: number, step: number) => {
  const x = ST.sentences[i],
    page = x.page || 0,
    disabled = step > 0 ? page >= x.columns.length : page <= 0;
  return `<button class="page-button" data-sentence="${i}" data-step="${step}" aria-label="${step > 0 ? '次の列' : '前の列'}"${disabled ? ' disabled' : ''}>${step > 0 ? '▶' : '◀'}</button>`;
};
/** ページめくり中の文（x.page が1以上）の、列の内容 */
export const columnHtml = (x: Sentence) => {
  const i = ST.sentences.indexOf(x),
    page = x.page!,
    heading = ST.cfg.head[page - 1] || '列' + page;
  return (
    `<div class="column-heading">${escapeHtml(heading)}　${page + 1} / ${x.columns.length + 1}</div>` +
    `<p class="column-text">${escapeHtml(x.columns[page - 1] || '（空）')}</p>` +
    `<button class="back-to-english" data-sentence="${i}">元の英文に戻る</button>`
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

export const sentenceHtml = (x: Sentence, i: number) => {
  const cls =
    'sentence' +
    (x.open ? ' open' : '') +
    (x.page ? ' paging' : '') +
    (x.open && x.columns.length ? ' has-columns' : '') +
    (ST.lastSentenceAt && i === ST.lastSentence ? ' last-read' : '');
  const toggle = `<button class="toggle" data-sentence="${i}" aria-label="${x.open ? '折りたたむ' : '展開する'}">${x.open ? '⊖' : '⊕'}</button>`;
  const body = x.page ? columnHtml(x) : x.open ? blocksHtml(x, i) : flatHtml(x);
  return (
    `<article class="${cls}">${toggle}${x.page ? pageButton(i, -1) : ''}<div class="sentence-body">${body}</div>` +
    (x.open && x.columns.length ? pageButton(i, 1) : '') +
    '</article>'
  );
};
export const dictionaryUrl = (word: string) =>
  'https://www.oxfordlearnersdictionaries.com/search/english/?q=' +
  encodeURIComponent(word.replace(/[^A-Za-z'’-]/g, '').toLowerCase());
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
  if (ST.press && !ST.press.dragging) cancelPress();
  ST.sentences.forEach(x => {
    if (!x.open) x.page = 0;
  });
  listEl.innerHTML = ST.sentences.map(sentenceHtml).join('');
  applyDepths(listEl);
  afterRender();
}
/** 描き直したあとに、フォーカスを置くボタン（描き直す前にフォーカスがあったボタンに対応するもの） */
function focusTarget(active: HTMLElement) {
  if (active.classList.contains('toggle')) return '.toggle';
  if (active.classList.contains('page-button')) return `.page-button[data-step="${active.dataset.step}"]`;
  if (active.classList.contains('back-to-english')) return '.page-button[data-step="1"]';
  return null;
}
/** 指定した文だけを描き直す（多数ある場合や、画面と文の数が合わないときは全体を描き直す） */
export function renderSentences(indexes: number[]) {
  indexes = [...new Set(indexes)].filter(i => ST.sentences[i]);
  if (indexes.length > PARTIAL_RENDER_LIMIT || listEl.children.length !== ST.sentences.length) return render();
  const rendered = indexes.map(i => {
    const x = ST.sentences[i],
      old = listEl.children[i],
      active = document.activeElement as HTMLElement,
      focus = old.contains(active) ? focusTarget(active) : null;
    if (!x.open) x.page = 0;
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
/** 描き直したあと：ボタンの状態、ガイド線、保存と同期 */
export function afterRender(rendered?: HTMLElement[]) {
  $('#undo').disabled = !ST.undoStack.length;
  $('#redo').disabled = !ST.redoStack.length;
  fitGuides(rendered);
  saveBook();
  schedulePush();
}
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
      };
    measured.push([sn, blocks[0], middle(blocks[blocks.length - 1]), middle(blocks[0]) <= 63]);
  });
  measured.forEach(([sn, first, guide, near]) => {
    sn.style.setProperty('--guide-length', guide + 'px');
    first.classList.toggle('near', near);
  });
}
/** 指を離すまで描き直しを待つ（最長約6秒）。ドラッグ中に同期が届いても、動かしているブロックが消えないように */
export function renderWhenIdle(tries = 0) {
  if (ST.press && tries < 15) setTimeout(() => renderWhenIdle(tries + 1), 400);
  else render();
}

// ---- 効果音と、切れ目の効果 ----

/** 効果音。再生部品がOSに止められていたら（アプリが裏に回った、着信があった など）、再開してから鳴らす */
export function playSound() {
  try {
    ST.audio = ST.audio || new AudioContext();
    if (ST.audio.state !== 'running') {
      ST.audio.resume().then(beep, () => {});
      return;
    }
    beep();
  } catch (e) {}
}
/** 紙を切るような短い音（雑音を帯域フィルターに通して、すぐ消える音にする） */
export function beep() {
  const SECONDS = 0.14;
  try {
    const ac = ST.audio!,
      now = ac.currentTime,
      length = ac.sampleRate * SECONDS,
      buffer = ac.createBuffer(1, length, ac.sampleRate),
      samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = ac.createBufferSource(),
      filter = ac.createBiquadFilter(),
      gain = ac.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(7000, now);
    filter.frequency.exponentialRampToValueAtTime(1800, now + SECONDS);
    gain.gain.setValueAtTime(0.5, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + SECONDS);
    source.connect(filter).connect(gain).connect(ac.destination);
    source.start();
  } catch (e) {}
}
/** 切った位置に縦線を一瞬出し、新しいブロックを動きで見せる */
export function showCutEffect(rect: DOMRect, s: number, k: number) {
  const line = document.createElement('i');
  line.className = 'cut';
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
  const rect = el.getBoundingClientRect();
  markLastRead(s);
  editBlocks(s, () => ST.sentences[s].blocks.splice(k, 1, { s: b.s, e: i, d: b.d }, { s: i, e: b.e, d: b.d + 1 }));
  if (settings.effect) showCutEffect(rect, s, k + 1);
  if (settings.sound) playSound();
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
function onPointerDown(e: PointerEvent) {
  if (ST.press) cancelPress();
  const el = (e.target as Element).closest<HTMLElement>('.block');
  if (!el || e.button > 0) return;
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
    direction: 0,
    merging: false,
  });
  // タッチでは長押しでドラッグを始める（先頭のブロックは動かせない）
  press.timer = setTimeout(() => {
    if (ST.press !== press || press.block === 0) return;
    startDrag(press);
    navigator.vibrate?.(12);
  }, LONG_PRESS_MS);
}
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
  const r = prevEl.getBoundingClientRect();
  press.merging = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  let direction = dx <= -DEPTH_STEP_PX ? -1 : dx >= DEPTH_STEP_PX ? 1 : 0;
  const depth = cur.d + direction;
  if (depth < 0 || depth > prev.d + 1) direction = 0; // 浅すぎ・深すぎ（直前より2段以上深い）は動かさない
  press.direction = press.merging ? 0 : direction;
  press.el.style.transform = `translate(${dx}px,${dy}px)`;
  const hint = press.merging ? '再結合' : press.direction < 0 ? '下へ' : press.direction > 0 ? 'インデント' : '';
  if (hint) press.el.dataset.hint = hint;
  else delete press.el.dataset.hint;
}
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
      b.splice(k - 1, 2, { s: b[k - 1].s, e: b[k].e, d: b[k - 1].d });
    });
  else if (press.direction)
    // 動かしたブロックと、その子（後ろに続く、より深いブロック）をまとめて動かす
    editBlocks(s, () => {
      const b = ST.sentences[s].blocks,
        base = b[k].d;
      for (let j = k; j < b.length && (j === k || b[j].d > base); j++) b[j].d += press.direction;
    });
  else renderSentences([s]);
}

// ---- 設定（この端末のブラウザにだけ保存し、同期はしない） ----

export function saveSettings() {
  const saved: SavedSettings = {
    snd: settings.sound,
    fx: settings.effect,
    ind: settings.indent,
    fs: settings.fontSize,
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
  } catch (e) {}
}
export function setIndent(px: number) {
  settings.indent = px;
  document.documentElement.style.setProperty('--indent', px + 'px');
}
export function setFontSize(px: number) {
  settings.fontSize = px;
  document.documentElement.style.setProperty('--font-size', px + 'px');
}
/** 保存された設定を当てはめる（壊れた値は、範囲内に直すか既定値にする） */
export function applySettings(saved: SavedSettings | null | undefined) {
  const o: SavedSettings = saved && typeof saved === 'object' ? saved : {};
  const inRange = (v: unknown, min: number, max: number, fallback: number) =>
    Number.isFinite(+(v as number)) && v !== null && v !== '' ? Math.min(max, Math.max(min, +(v as number))) : fallback;
  settings.sound = o.snd !== false;
  settings.effect = o.fx !== false;
  setIndent(inRange(o.ind, 12, 48, 24));
  setFontSize(inRange(o.fs, 14, 32, 18));
  $('#setting-sound').checked = settings.sound;
  $('#setting-effect').checked = settings.effect;
  $('#setting-indent').value = String(settings.indent);
  $('#setting-font-size').value = String(settings.fontSize);
}
function loadSettings() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
  } catch (e) {}
  applySettings(saved);
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

function onListClick(e: MouseEvent) {
  const target = e.target as Element;
  const pager = target.closest<HTMLButtonElement>('.page-button,.back-to-english');
  if (pager && !pager.disabled) {
    const i = +pager.dataset.sentence!,
      x = ST.sentences[i];
    x.page = pager.classList.contains('back-to-english')
      ? 0
      : Math.max(0, Math.min(x.columns.length, (x.page || 0) + +pager.dataset.step!));
    renderSentences([i]);
    return;
  }
  const toggle = target.closest<HTMLElement>('.toggle');
  if (toggle) {
    const i = +toggle.dataset.sentence!,
      x = ST.sentences[i];
    x.open = !x.open;
    x.openAt = Date.now();
    if (x.open) markLastRead(i);
    renderSentences([i]);
    return;
  }
  // 検索モードで単語（辞書へのリンク）を押したら、検索モードを終える
  if (settings.findMode && target.closest('a.word')) {
    settings.findMode = false;
    setTimeout(() => {
      updateFindUi();
      render();
    }, 0);
  }
}
/** Ctrl+Z（Mac は ⌘Z）で戻す、Ctrl+Shift+Z・Ctrl+Y でやり直す。文字の入力中はブラウザの操作に任せる */
function onKeyDown(e: KeyboardEvent) {
  const typing = (e.target as Element).closest('#import,textarea,select,input[type=text],input[type=url]');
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
export function init() {
  listEl.addEventListener('click', onListClick);
  listEl.addEventListener('pointerdown', onPointerDown);
  listEl.addEventListener('pointermove', onPointerMove);
  listEl.addEventListener('pointerup', onPointerUp);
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
  addEventListener('resize', () => fitGuides());
  document.addEventListener('keydown', onKeyDown);
}
