// ⊕⊖ の画像：画像の読み込みと縮小、回転・反転、もう片方のコピー、元の記号に戻す、この端末への保存と表示
//
// ・画像は縮小してPNG（透過を保てる形式）にし、data URL の文字列として localStorage に保存する
// ・表示は、保存した画像から一時的なURL（blob:）を作り、CSSの変数 --icon-open / --icon-closed に入れる。
//   文ごとのHTMLに画像を埋め込むと、長い本では描き直しが重くなるため、変数1つを全部のボタンで使う
// ・回転・反転は、保存してある縮小後の画像に対して行う（90度単位なので、何度くり返しても画質は落ちない）
import { pushLayer } from './history.js';
import { render } from './reader.js';
import { ST, customIcons } from './state.js';
import { $ } from './util.js';

/** 画像の保存場所（localStorage のキー） */
export const ICONS_KEY = 'slr-icons';
/** 縮小後の画像の、長いほうの辺の最大（px）。ボタンは36pxなので、画面の細かい端末（3倍）でもぼやけない大きさ */
export const ICON_MAX_PX = 128;
/** 保存する画像の形式（PNG は透過背景を保てる） */
const PNG_PREFIX = 'data:image/png;base64,';

export type IconSlot = 'open' | 'closed';
const OTHER: Record<IconSlot, IconSlot> = { open: 'closed', closed: 'open' };
/** 画像に行う操作：90度回転（左・右）、反転（左右・上下） */
export type IconTransform = 'rotate-left' | 'rotate-right' | 'flip-horizontal' | 'flip-vertical';

/** 表示に使っている一時的なURL（画像を変えたら、古いURLは解放してメモリを空ける） */
const shownUrls: Partial<Record<IconSlot, string>> = {};

// ---- 画像の変換 ----

/** 画像のデータ（ファイル、または data URL から作った Blob）を、画像の要素として読み込む */
function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob),
      img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('画像を読み込めませんでした。PNG・JPEG・GIF・WebP・SVG などの画像を選んでください。'));
    };
    img.src = url;
  });
}
/** data URL を Blob に戻す（保存した画像を、表示用のURLにしたり、回転・反転したりするため） */
function dataUrlToBlob(dataUrl: string): Blob {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)),
    bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: 'image/png' });
}
/** 画像の大きさ。寸法の書かれていないSVGは 0 になるので、そのときは最大の大きさの正方形とする */
const sizeOf = (img: HTMLImageElement) => ({
  width: img.naturalWidth || ICON_MAX_PX,
  height: img.naturalHeight || ICON_MAX_PX,
});
/**
 * 選んだ画像を、長いほうの辺が ICON_MAX_PX 以下になるよう縮小して、PNG の data URL にする（小さい画像は拡大しない）。
 * 縦横の比は保ち、透過している部分は透過のまま残す
 */
export async function shrinkImage(blob: Blob): Promise<string> {
  const img = await loadImage(blob),
    { width, height } = sizeOf(img),
    scale = Math.min(1, ICON_MAX_PX / Math.max(width, height)),
    canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high'; // 縮小したときに、線がギザギザにならないように
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
/** 保存してある画像を、90度回転、または反転する */
export async function transformImage(dataUrl: string, transform: IconTransform): Promise<string> {
  const img = await loadImage(dataUrlToBlob(dataUrl)),
    { width, height } = sizeOf(img),
    rotate = transform === 'rotate-left' || transform === 'rotate-right',
    canvas = document.createElement('canvas');
  // 回転すると、縦と横の長さが入れ替わる
  canvas.width = rotate ? height : width;
  canvas.height = rotate ? width : height;
  const ctx = canvas.getContext('2d')!;
  // 中心を原点にして回す・裏返す（90度単位なので、画素はそのまま移るだけで、ぼやけない）
  ctx.translate(canvas.width / 2, canvas.height / 2);
  if (transform === 'rotate-right') ctx.rotate(Math.PI / 2);
  else if (transform === 'rotate-left') ctx.rotate(-Math.PI / 2);
  else if (transform === 'flip-horizontal') ctx.scale(-1, 1);
  else ctx.scale(1, -1);
  ctx.drawImage(img, -width / 2, -height / 2, width, height);
  return canvas.toDataURL('image/png');
}

// ---- 保存と表示 ----

/** 画像の設定を、保存してある値から読み込む（壊れた値や、PNG 以外は使わない） */
export function loadIcons() {
  let saved: Partial<Record<IconSlot, unknown>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(ICONS_KEY) ?? 'null') || {};
  } catch (e) {}
  for (const slot of ['open', 'closed'] as const) {
    const value = saved[slot];
    customIcons[slot] = typeof value === 'string' && value.startsWith(PNG_PREFIX) ? value : null;
  }
}
/** 画像の設定を保存する。保存できなければ（容量がいっぱい など）false */
function saveIcons(): boolean {
  try {
    localStorage.setItem(ICONS_KEY, JSON.stringify(customIcons));
    return true;
  } catch (e) {
    return false;
  }
}
/** 画像を、ボタンと画面のプレビューに反映する（CSSの変数を入れ替え、ボタンの描き分けのために本を描き直す） */
export function showIcons() {
  const root = document.documentElement.style;
  for (const slot of ['open', 'closed'] as const) {
    if (shownUrls[slot]) URL.revokeObjectURL(shownUrls[slot]!);
    delete shownUrls[slot];
    const dataUrl = customIcons[slot];
    if (dataUrl) {
      shownUrls[slot] = URL.createObjectURL(dataUrlToBlob(dataUrl));
      root.setProperty('--icon-' + slot, `url("${shownUrls[slot]}")`);
    } else root.removeProperty('--icon-' + slot);
  }
  updateEditor();
  if (ST.curBook) render();
}
/** 画像の画面のボタンを、いまの状態に合わせる（画像がなければ回転などはできない、もう片方がなければコピーできない） */
function updateEditor() {
  document.querySelectorAll<HTMLElement>('#icon-editor .icon-slot').forEach(box => {
    const slot = box.dataset.slot as IconSlot,
      has = !!customIcons[slot];
    box.classList.toggle('has-image', has);
    box.querySelectorAll<HTMLButtonElement>('[data-icon-action]').forEach(button => {
      const action = button.dataset.iconAction;
      button.disabled = action === 'copy' ? !customIcons[OTHER[slot]] : !has;
    });
  });
}
/** 画像の画面の案内（失敗の理由など）。空なら消す */
const showIconMessage = (message: string) => {
  $('#icon-message').textContent = message;
};
/** 画像を変えて、保存・表示する。保存できなければ元に戻して知らせる */
function setIcon(slot: IconSlot, dataUrl: string | null) {
  const before = customIcons[slot];
  customIcons[slot] = dataUrl;
  if (!saveIcons()) {
    customIcons[slot] = before;
    showIconMessage('保存できませんでした（この端末の保存容量がいっぱいかもしれません）。');
    return;
  }
  showIconMessage('');
  showIcons();
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** 画像の画面のボタン（回転・反転・コピー・元に戻す） */
async function onEditorClick(e: MouseEvent) {
  const button = (e.target as Element).closest<HTMLButtonElement>('[data-icon-action]');
  if (!button || button.disabled) return;
  const slot = button.closest<HTMLElement>('.icon-slot')!.dataset.slot as IconSlot,
    action = button.dataset.iconAction!,
    current = customIcons[slot];
  try {
    if (action === 'copy') setIcon(slot, customIcons[OTHER[slot]]);
    else if (action === 'reset') setIcon(slot, null);
    else if (current) setIcon(slot, await transformImage(current, action as IconTransform));
  } catch (err) {
    showIconMessage((err as Error).message);
  }
}
/** 画像のファイルを選んだとき：縮小して使う */
async function onFileChosen(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.classList.contains('icon-file')) return;
  const file = input.files?.[0],
    slot = input.closest<HTMLElement>('.icon-slot')!.dataset.slot as IconSlot;
  input.value = ''; // 同じファイルをもう一度選べるように
  if (!file) return;
  try {
    setIcon(slot, await shrinkImage(file));
  } catch (err) {
    showIconMessage((err as Error).message);
  }
}
/** 画像の画面を開く（設定は閉じる。「戻る」でも閉じられるよう履歴に記録） */
function openEditor() {
  $('#settings').hidden = true;
  $('#settings-button').setAttribute('aria-expanded', 'false');
  showIconMessage('');
  updateEditor();
  $('#icon-editor').hidden = false;
  pushLayer('icons');
}
/** ⊕⊖ の画像の受け付けを登録し、保存してある画像を表示する */
export function init() {
  loadIcons();
  showIcons();
  $('#open-icon-editor').onclick = openEditor;
  $('#icon-editor-close').onclick = () => {
    $('#icon-editor').hidden = true;
  };
  $('#icon-editor').addEventListener('click', onEditorClick);
  $('#icon-editor').addEventListener('change', onFileChosen);
  // ほかのタブで画像を変えたら、このタブにも反映する
  addEventListener('storage', e => {
    if (e.key !== ICONS_KEY) return;
    loadIcons();
    showIcons();
  });
}
