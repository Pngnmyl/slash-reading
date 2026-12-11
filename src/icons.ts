// ⊕⊖ の画像：画像のライブラリ（追加・削除）、⊕⊖ それぞれに使う画像の選択、回転・反転、もう片方のコピー、
// 元の記号に戻す、この端末への保存と表示、ほかの端末・タブの内容との合わせ方
//
// ・画像は縮小してPNG（透過を保てる形式）にし、data URL の文字列でライブラリ（iconSettings.images）に入れる。
//   ⊕⊖ は、ライブラリの画像の番号と向き（回転・反転）を指定する（iconSettings.slots）。元の画像は変えないので、
//   同じ画像を ⊕ と ⊖ で別の向きにして使える
// ・ライブラリと指定は localStorage に保存し、同期中は Drive の icons.json にも送る（送るのは sync.ts）。
//   端末どうしで内容がちがうときは、画像は番号ごとに合わせ（削除が優先）、指定は ⊕⊖ ごとに新しいほうを使う
// ・表示は、向きを済ませた画像から一時的なURL（blob:）を作り、CSSの変数 --icon-open / --icon-closed に入れる。
//   文ごとのHTMLに画像を埋め込むと、長い本では描き直しが重くなるため、変数1つを全部のボタンで使う
import { pushLayer } from './history.js';
import { render } from './reader.js';
import { ST, customIcons, iconSettings } from './state.js';
import { pushIcons } from './sync.js';
import { $, escapeHtml } from './util.js';
import type { IconChoice, IconImage, IconSettings } from './types.js';

/** 画像の保存場所（localStorage のキー） */
export const ICONS_KEY = 'slr-icons';
/** 縮小後の画像の、長いほうの辺の最大（px）。ボタンは36pxなので、画面の細かい端末（3倍）でもぼやけない大きさ */
export const ICON_MAX_PX = 128;
/**
 * ライブラリに置ける画像の数。1枚は最大で約90KB（でたらめな色の写真を128pxにしたPNG）なので、
 * 20枚でも約2MB。端末の保存容量（約5MB）を本の保存のために残し、Driveとのやりとりも重くしすぎない
 */
export const ICON_LIBRARY_MAX = 20;
/** 1枚の画像の data URL の長さの上限（壊れた値や、ほかのアプリが置いた大きな値で保存容量を使い切らないように） */
const MAX_IMAGE_CHARS = 200000;
/** 保存する画像の項目（削除の印を含む）の数の上限（壊れた値への備え。削除の印は小さいので、ふつうは届かない） */
const MAX_IMAGE_ENTRIES = 500;
/** 削除ボタンの確認の表示を、元に戻すまでの時間（ミリ秒。本の一覧の削除と同じ） */
const DELETE_CONFIRM_MS = 3000;
/** 保存する画像の形式（PNG は透過背景を保てる） */
const PNG_PREFIX = 'data:image/png;base64,';
/** ライブラリがいっぱいのときの案内 */
const LIBRARY_FULL = `ライブラリがいっぱいです（最大${ICON_LIBRARY_MAX}枚）。使わない画像を削除してください。`;

export type IconSlot = 'open' | 'closed' | 'cut';
const SLOTS: IconSlot[] = ['open', 'closed', 'cut'];
/**
 * 「〜の画像をコピー」で写す元の欄。⊕ と ⊖ は互いに。スラッシュしたときは ⊖（スラッシュするのは展開した文なので、
 * ⊖ の画像を回したり反転したりして使うと、切り替わったことが分かりやすい）
 */
const OTHER: Record<IconSlot, IconSlot> = { open: 'closed', closed: 'open', cut: 'open' };
/** 画像に行う操作：90度回転（左・右）、反転（左右・上下） */
export type IconTransform = 'rotate-left' | 'rotate-right' | 'flip-horizontal' | 'flip-vertical';
/** 画像の向き：左右反転（flipped）してから、右回りに rotation×90度 */
type Orientation = Pick<IconChoice, 'rotation' | 'flipped'>;

/** ⊕⊖ の表示に使っている一時的なURL（画像を変えたら、古いURLは解放してメモリを空ける） */
const shownUrls: Partial<Record<IconSlot, string>> = {};
/** ライブラリの一覧に出す画像の一時的なURL（画像の番号ごと。削除した画像のURLは解放する） */
const thumbnailUrls = new Map<string, string>();
/** 向きを済ませた画像（「番号:回転:反転」ごと）。コピーしたときや、同期で同じ指定が届いたときに作り直さないため */
const orientedCache = new Map<string, string>();
/** 表示の作り直しの番号（向きの変換は待ち時間があるので、いちばんあとに始めた作り直しだけを反映する） */
let showGeneration = 0;
/** ライブラリの一覧を最後に描いたときの内容（変わっていなければ描き直さない。削除の確認の表示を消さないため） */
let drawnLibrary = '';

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
/**
 * 向きに、回転・反転をもう1つ重ねた結果の向き。
 * ・回転のあとの左右反転は「左右反転してから、逆向きに回す」と同じなので、回転の向きが逆になる
 * ・上下反転は「左右反転してから180度回す」と同じ
 */
export function composeTransform(orientation: Orientation, transform: IconTransform): Orientation {
  const r = orientation.rotation,
    flipped = orientation.flipped;
  if (transform === 'rotate-right') return { rotation: (r + 1) % 4, flipped };
  if (transform === 'rotate-left') return { rotation: (r + 3) % 4, flipped };
  if (transform === 'flip-horizontal') return { rotation: (4 - r) % 4, flipped: !flipped };
  return { rotation: (6 - r) % 4, flipped: !flipped };
}
/** ライブラリの画像を、指定の向き（左右反転してから、右回りに rotation×90度）にした PNG の data URL */
export async function orientImage(dataUrl: string, { rotation, flipped }: Orientation): Promise<string> {
  if (!rotation && !flipped) return dataUrl; // そのままの向きなら、元の画像をそのまま使う
  const img = await loadImage(dataUrlToBlob(dataUrl)),
    { width, height } = sizeOf(img),
    sideways = rotation % 2 === 1,
    canvas = document.createElement('canvas');
  // 横に倒すと、縦と横の長さが入れ替わる
  canvas.width = sideways ? height : width;
  canvas.height = sideways ? width : height;
  const ctx = canvas.getContext('2d')!;
  // 中心を原点にして回す・裏返す。描画の変形は、あとに書いたものから順に画像にかかる（反転→回転）。
  // 90度単位なので、画素はそのまま移るだけで、ぼやけない
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 2);
  if (flipped) ctx.scale(-1, 1);
  ctx.drawImage(img, -width / 2, -height / 2, width, height);
  return canvas.toDataURL('image/png');
}

// ---- 設定の形の確かめと、合わせ方 ----

/** 元の記号を使う指定 */
const defaultChoice = (ts = 0): IconChoice => ({ id: null, rotation: 0, flipped: false, ts });
/** 画像の番号として使える文字列か（でたらめに作った英数字。壊れた値を画面のHTMLに入れないため） */
const validId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
/** 時刻として使える数か */
const validTime = (ts: unknown): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts >= 0;
/** 縮小済みの画像として使える値か（PNG の data URL で、大きすぎない） */
const validImageData = (data: unknown): data is string =>
  typeof data === 'string' && data.startsWith(PNG_PREFIX) && data.length <= MAX_IMAGE_CHARS;

/** 保存・同期された指定を確かめて、決まった形にする（壊れた値は元の記号に） */
function normalizeChoice(raw: unknown): IconChoice {
  const c = (raw ?? {}) as Partial<Record<keyof IconChoice, unknown>>,
    rotation = Number.isInteger(c.rotation) ? (c.rotation as number) : 0;
  return {
    id: validId(c.id) ? c.id : null,
    rotation: ((rotation % 4) + 4) % 4, // 負の数や4以上も、0〜3に直す
    flipped: c.flipped === true,
    ts: validTime(c.ts) ? c.ts : 0,
  };
}
/** 保存・同期された画像の項目を確かめて、決まった形にする（使えない項目は null） */
function normalizeImage(raw: unknown): IconImage | null {
  const i = (raw ?? {}) as Partial<Record<keyof IconImage, unknown>>;
  if (!validId(i.id) || !validTime(i.ts)) return null;
  if (i.del === true) return { id: i.id, ts: i.ts, del: true }; // 削除の印には画像を持たせない（容量を空ける）
  return validImageData(i.data) ? { id: i.id, data: i.data, ts: i.ts } : null;
}
/** ライブラリの並び順：追加した順（同じ時刻なら番号の順。どの端末でも同じ並びにするため） */
const byAddedTime = (a: IconImage, b: IconImage) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/**
 * 保存・同期された設定を確かめて、決まった形（項目の順・画像の並び）にする。
 * 決まった形にしておくと、JSONの文字列どうしで「同じ内容か」を比べられる
 */
export function normalizeIconSettings(raw: unknown): IconSettings {
  const r = (raw ?? {}) as { images?: unknown; slots?: Partial<Record<IconSlot, unknown>> },
    seen = new Set<string>(),
    images: IconImage[] = [];
  for (const item of Array.isArray(r.images) ? r.images : []) {
    const image = normalizeImage(item);
    if (!image || seen.has(image.id)) continue;
    seen.add(image.id);
    images.push(image);
  }
  images.sort(byAddedTime);
  return {
    images: images.slice(-MAX_IMAGE_ENTRIES),
    slots: {
      open: normalizeChoice(r.slots?.open),
      closed: normalizeChoice(r.slots?.closed),
      cut: normalizeChoice(r.slots?.cut), // 前の版の保存・同期にはない（そのときは指定なし）
    },
  };
}
/** 2つの設定が同じ内容か（並び順や項目の順のちがいは無視する） */
export function sameIconSettings(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalizeIconSettings(a)) === JSON.stringify(normalizeIconSettings(b));
}
/** 指定 b が a より新しいか（同じ時刻なら、内容の文字列の大小で決める。どの端末で合わせても同じ結果にするため） */
const isNewer = (b: IconChoice, a: IconChoice) =>
  b.ts > a.ts || (b.ts === a.ts && JSON.stringify(b) > JSON.stringify(a));
/**
 * ほかの端末・タブの設定 other を、target に合わせ込む。変わったら true。
 * ・画像：知らない画像は加え、どちらかで削除していれば削除する（削除した画像を生き返らせない）
 * ・指定：⊕⊖ ごとに、新しいほうを使う（別々の端末で ⊕ と ⊖ を変えても、両方の変更が残る）
 */
export function mergeIconSettings(target: IconSettings, other: IconSettings): boolean {
  let changed = false;
  const known = new Map(target.images.map(image => [image.id, image]));
  for (const image of other.images) {
    const mine = known.get(image.id);
    if (!mine) {
      target.images.push({ ...image });
      changed = true;
    } else if (image.del && !mine.del) {
      mine.del = true;
      delete mine.data;
      changed = true;
    }
  }
  for (const slot of SLOTS)
    if (isNewer(other.slots[slot], target.slots[slot])) {
      target.slots[slot] = { ...other.slots[slot] };
      changed = true;
    }
  if (changed) target.images.sort(byAddedTime);
  return changed;
}
/** 同期する中身があるか（一度も画像を使っていなければ、Driveにファイルを作らない） */
export const hasIconSettings = () =>
  iconSettings.images.length > 0 || SLOTS.some(slot => iconSettings.slots[slot].ts > 0);
/** いま使える（削除していない）ライブラリの画像 */
const libraryImages = () => iconSettings.images.filter(image => !image.del && image.data);
/** 番号の画像（削除した・ない画像は undefined） */
const findImage = (id: string | null) => (id ? libraryImages().find(image => image.id === id) : undefined);

// ---- 保存と読み込み ----

/** 設定の中身を入れ替える（iconSettings はほかのファイルからも読むので、入れ物は変えずに中身だけ替える） */
function replaceIconSettings(next: IconSettings) {
  iconSettings.images = next.images;
  iconSettings.slots = next.slots;
}
/**
 * 画像の設定を、保存してある値から読み込む（壊れた値は使わない）。
 * 前の版の保存（⊕⊖ ごとに画像そのもの { open, closed }）は、ライブラリに移して、その画像を選んだ指定にする
 */
export function loadIcons() {
  let saved: unknown = null;
  try {
    saved = JSON.parse(localStorage.getItem(ICONS_KEY) ?? 'null');
  } catch (e) {}
  if (saved && typeof saved === 'object' && !Array.isArray((saved as { images?: unknown }).images)) {
    replaceIconSettings(migrateOldIcons(saved as Partial<Record<IconSlot, unknown>>));
    saveIcons();
    return;
  }
  replaceIconSettings(normalizeIconSettings(saved));
}
/** 前の版の保存（⊕⊖ ごとの PNG の data URL）を、ライブラリと指定の形に直す（同じ画像は1枚にまとめる） */
function migrateOldIcons(old: Partial<Record<IconSlot, unknown>>): IconSettings {
  const settings = normalizeIconSettings(null),
    now = Date.now();
  for (const slot of ['closed', 'open'] as const) {
    const data = old[slot];
    if (!validImageData(data)) continue;
    let image = settings.images.find(i => i.data === data);
    if (!image) settings.images.push((image = { id: newImageId(), data, ts: now + settings.images.length }));
    settings.slots[slot] = { ...defaultChoice(now), id: image.id };
  }
  return settings;
}
/** 画像の設定を保存する。保存できなければ（容量がいっぱい など）false */
function saveIcons(): boolean {
  try {
    localStorage.setItem(ICONS_KEY, JSON.stringify(iconSettings));
    return true;
  } catch (e) {
    return false;
  }
}
/**
 * ほかの端末（Drive）・タブの設定を受け取って合わせる。変わったら保存して表示し直す。
 * 合わせた結果が、受け取った内容と同じなら true（送り返す必要がない）
 */
export function receiveIconSettings(raw: unknown): boolean {
  const other = normalizeIconSettings(raw);
  if (mergeIconSettings(iconSettings, other)) {
    saveIcons(); // 保存できなくても、この画面では使える（次に開いたときは、同期でまた届く）
    showIcons();
  }
  return sameIconSettings(iconSettings, other);
}

// ---- 表示 ----

/** ⊕ または ⊖ に、いま表示する画像（向きを済ませた PNG の data URL。元の記号なら null） */
async function renderSlot(slot: IconSlot): Promise<string | null> {
  const choice = iconSettings.slots[slot],
    image = findImage(choice.id);
  if (!image) return null;
  const key = `${image.id}:${choice.rotation}:${choice.flipped}`;
  let dataUrl = orientedCache.get(key);
  if (!dataUrl) orientedCache.set(key, (dataUrl = await orientImage(image.data!, choice)));
  return dataUrl;
}
/**
 * 画像を、ボタンと画面のプレビューに反映する（CSSの変数を入れ替え、ボタンの描き分けのために本を描き直す）。
 * 向きの変換を待つあいだに次の変更があれば、古いほうは反映しない
 */
export async function showIcons() {
  const generation = ++showGeneration;
  let next: Record<IconSlot, string | null>;
  try {
    next = { open: await renderSlot('open'), closed: await renderSlot('closed'), cut: await renderSlot('cut') };
  } catch (err) {
    next = { open: null, closed: null, cut: null }; // 読めない画像なら、元の記号を出す（スラッシュしたときは切り替えない）
  }
  if (generation !== showGeneration) return;
  // 使わなくなった向きの画像は忘れる（何度も回すと、たまっていくため）
  const used = new Set(Object.values(next));
  for (const [key, value] of orientedCache) if (!used.has(value)) orientedCache.delete(key);
  const root = document.documentElement.style;
  let changed = false;
  for (const slot of SLOTS) {
    if (customIcons[slot] === next[slot]) continue;
    changed = true;
    customIcons[slot] = next[slot];
    if (shownUrls[slot]) URL.revokeObjectURL(shownUrls[slot]!);
    delete shownUrls[slot];
    if (next[slot]) {
      shownUrls[slot] = URL.createObjectURL(dataUrlToBlob(next[slot]!));
      root.setProperty('--icon-' + slot, `url("${shownUrls[slot]}")`);
    } else root.removeProperty('--icon-' + slot);
  }
  updateEditor();
  if (changed && ST.curBook) render(); // 画像の有無が変わると、ボタンの印（icon-open など）が変わるため
}
/** ライブラリの画像の、一覧に出すための一時的なURL（なければ作る） */
function thumbnailUrl(image: IconImage): string {
  let url = thumbnailUrls.get(image.id);
  if (!url) thumbnailUrls.set(image.id, (url = URL.createObjectURL(dataUrlToBlob(image.data!))));
  return url;
}
/** 削除した画像の一時的なURLを解放する */
function releaseThumbnails() {
  const alive = new Set(libraryImages().map(image => image.id));
  for (const [id, url] of thumbnailUrls)
    if (!alive.has(id)) {
      URL.revokeObjectURL(url);
      thumbnailUrls.delete(id);
    }
}
/** その画像を使っている欄の印（例：'⊕⊖'。スラッシュしたときは「／」） */
const usedBy = (id: string) =>
  (iconSettings.slots.closed.id === id ? '⊕' : '') +
  (iconSettings.slots.open.id === id ? '⊖' : '') +
  (iconSettings.slots.cut.id === id ? '／' : '');
/** ライブラリの一覧と、⊕⊖ ごとの「ライブラリから選ぶ」の一覧を描く（内容が変わったときだけ） */
function drawLibrary() {
  const images = libraryImages(),
    signature = JSON.stringify([
      images.map(image => image.id),
      iconSettings.slots.open.id,
      iconSettings.slots.closed.id,
      iconSettings.slots.cut.id,
    ]);
  if (signature === drawnLibrary) return;
  drawnLibrary = signature;
  releaseThumbnails();
  $('#icon-library').innerHTML = images.length
    ? images
        .map((image, i) => {
          const used = usedBy(image.id);
          return (
            `<div class="icon-library-item"><img src="${escapeHtml(thumbnailUrl(image))}" alt="画像${i + 1}">` +
            (used ? `<span class="icon-used" title="使用中">${used}</span>` : '') +
            `<button class="icon-delete" data-delete-image="${escapeHtml(image.id)}">削除</button></div>`
          );
        })
        .join('')
    : '<p class="hint">まだ画像がありません。</p>';
  document.querySelectorAll<HTMLElement>('#icon-editor .icon-slot').forEach(box => {
    const slot = box.dataset.slot as IconSlot;
    // aria-pressed：いま選んでいる画像（枠で目立たせる）
    box.querySelector('.icon-picker')!.innerHTML = images
      .map(
        (image, i) =>
          `<button class="icon-picker-item" data-choose-image="${escapeHtml(image.id)}" ` +
          `aria-pressed="${iconSettings.slots[slot].id === image.id}">` +
          `<img src="${escapeHtml(thumbnailUrl(image))}" alt="画像${i + 1}"></button>`,
      )
      .join('');
  });
}
/**
 * 画像の画面を、いまの状態に合わせる（画像がなければ回転などはできない、もう片方がなければコピーできない、
 * ライブラリが空なら選べない）
 */
function updateEditor() {
  const hasLibrary = libraryImages().length > 0;
  document.querySelectorAll<HTMLElement>('#icon-editor .icon-slot').forEach(box => {
    const slot = box.dataset.slot as IconSlot,
      has = !!findImage(iconSettings.slots[slot].id),
      otherHas = !!findImage(iconSettings.slots[OTHER[slot]].id);
    box.classList.toggle('has-image', !!customIcons[slot]);
    box.querySelectorAll<HTMLButtonElement>('[data-icon-action]').forEach(button => {
      button.disabled = button.dataset.iconAction === 'copy' ? !otherHas : !has;
    });
    box.querySelector<HTMLButtonElement>('.icon-choose')!.disabled = !hasLibrary;
    if (!hasLibrary) setPickerOpen(box, false);
  });
  drawLibrary();
}
/** ⊕⊖ の欄の「ライブラリから選ぶ」の一覧を開く・閉じる */
function setPickerOpen(box: HTMLElement, open: boolean) {
  box.querySelector<HTMLElement>('.icon-picker')!.hidden = !open;
  box.querySelector('.icon-choose')!.setAttribute('aria-expanded', String(open));
}
/** 画像の画面の案内（失敗の理由など）。空なら消す */
const showIconMessage = (message: string) => {
  $('#icon-message').textContent = message;
};

// ---- 変更（この端末での操作） ----

/** 画像の新しい番号（端末どうしで重ならないよう、でたらめに作る） */
function newImageId() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
}
/** 変更の時刻（前の時刻より必ず新しくする。端末の時計が戻っても、変更が古い扱いにならないように） */
const changeTime = (before: number) => Math.max(Date.now(), before + 1);
/** ⊕ または ⊖ の指定を、新しい時刻で置き換える */
function setChoice(slot: IconSlot, choice: Omit<IconChoice, 'ts'>) {
  iconSettings.slots[slot] = { ...choice, ts: changeTime(iconSettings.slots[slot].ts) };
}
/**
 * 設定を変えて、保存・表示し、同期中ならDriveへ送る。保存できなければ元に戻して知らせ、false を返す
 */
function changeIcons(update: () => void): boolean {
  const before = JSON.stringify(iconSettings);
  update();
  if (!saveIcons()) {
    replaceIconSettings(JSON.parse(before));
    showIconMessage('保存できませんでした（この端末の保存容量がいっぱいかもしれません）。');
    return false;
  }
  showIconMessage('');
  showIcons();
  pushIcons();
  return true;
}
/** ライブラリにある、同じ画像（同じ画像を何度選んでも、1枚にまとめるため） */
const sameImage = (data: string) => libraryImages().find(image => image.data === data);
/**
 * 縮小した画像をライブラリに加え、画像の番号を返す（同じ画像がすでにあれば、それを使う）。
 * ライブラリがいっぱいなら null（changeIcons の中で呼ぶ）
 */
function addToLibrary(data: string): string | null {
  const same = sameImage(data);
  if (same) return same.id;
  if (libraryImages().length >= ICON_LIBRARY_MAX) return null;
  const last = iconSettings.images[iconSettings.images.length - 1]?.ts ?? 0,
    id = newImageId();
  iconSettings.images.push({ id, data, ts: changeTime(last) });
  return id;
}
/** ライブラリの画像を削除する（使っている ⊕⊖ は元の記号に戻す） */
function deleteImage(id: string) {
  changeIcons(() => {
    const image = iconSettings.images.find(i => i.id === id);
    if (!image) return;
    image.del = true;
    delete image.data;
    for (const slot of SLOTS) if (iconSettings.slots[slot].id === id) setChoice(slot, defaultChoice());
  });
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** 削除ボタン：1回目は確認の表示に変え、しばらく押されなければ元に戻す。確認中にもう1回押すと削除する */
function onDeleteButton(button: HTMLElement) {
  if (button.dataset.confirming) {
    deleteImage(button.dataset.deleteImage!);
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
/** ⊕⊖ の欄のボタン（回転・反転・コピー・元に戻す） */
function onSlotAction(slot: IconSlot, action: string) {
  const current = iconSettings.slots[slot];
  changeIcons(() => {
    if (action === 'copy')
      setChoice(slot, iconSettings.slots[OTHER[slot]]); // 画像と向きを写す
    else if (action === 'reset') setChoice(slot, defaultChoice());
    else setChoice(slot, { id: current.id, ...composeTransform(current, action as IconTransform) });
  });
}
/** 画像の画面のボタン（ライブラリの削除、ライブラリから選ぶ、回転・反転・コピー・元に戻す） */
function onEditorClick(e: MouseEvent) {
  const target = e.target as Element,
    deleteButton = target.closest<HTMLButtonElement>('[data-delete-image]');
  if (deleteButton) return onDeleteButton(deleteButton);
  const box = target.closest<HTMLElement>('.icon-slot');
  if (!box) return;
  const slot = box.dataset.slot as IconSlot,
    choose = target.closest<HTMLButtonElement>('.icon-choose'),
    picked = target.closest<HTMLButtonElement>('[data-choose-image]'),
    button = target.closest<HTMLButtonElement>('[data-icon-action]');
  if (choose && !choose.disabled) setPickerOpen(box, choose.getAttribute('aria-expanded') !== 'true');
  else if (picked) {
    // 選んだ画像は、そのままの向きで使う（向きは、選んだあとで回転・反転で変える）
    if (changeIcons(() => setChoice(slot, { ...defaultChoice(), id: picked.dataset.chooseImage! })))
      setPickerOpen(box, false);
  } else if (button && !button.disabled) onSlotAction(slot, button.dataset.iconAction!);
}
/** 選んだファイルを縮小する（読めない画像があれば、その理由を知らせて null） */
async function shrinkFiles(files: File[]): Promise<string[] | null> {
  try {
    return await Promise.all(files.map(file => shrinkImage(file)));
  } catch (err) {
    showIconMessage((err as Error).message);
    return null;
  }
}
/**
 * 画像のファイルを選んだとき。
 * ・⊕⊖ の欄の「新しい画像を使う」：縮小してライブラリに加え、その欄に使う
 * ・ライブラリの「画像を追加」：縮小してライブラリに加える（複数まとめて選べる）
 */
async function onFileChosen(e: Event) {
  const input = e.target as HTMLInputElement,
    files = Array.from(input.files ?? []);
  input.value = ''; // 同じファイルをもう一度選べるように
  if (!files.length) return;
  if (input.classList.contains('icon-file')) {
    const slot = input.closest<HTMLElement>('.icon-slot')!.dataset.slot as IconSlot,
      shrunk = await shrinkFiles(files.slice(0, 1));
    if (!shrunk) return;
    if (!sameImage(shrunk[0]) && libraryImages().length >= ICON_LIBRARY_MAX) return showIconMessage(LIBRARY_FULL);
    // ライブラリに加えるのと、選ぶのを1回の変更にする（保存できなければ、両方とも取り消す）
    changeIcons(() => setChoice(slot, { ...defaultChoice(), id: addToLibrary(shrunk[0]) }));
  } else if (input.id === 'icon-library-file') {
    const shrunk = await shrinkFiles(files);
    if (!shrunk) return;
    let skipped = 0;
    const saved = changeIcons(() => {
      for (const data of shrunk) if (!addToLibrary(data)) skipped++;
    });
    if (saved && skipped) showIconMessage(`${LIBRARY_FULL}（${skipped}枚は加えませんでした）`);
  }
}
/** 画像の画面を開く（設定は閉じる。「戻る」でも閉じられるよう履歴に記録） */
function openEditor() {
  $('#settings').hidden = true;
  $('#settings-button').setAttribute('aria-expanded', 'false');
  showIconMessage('');
  document.querySelectorAll<HTMLElement>('#icon-editor .icon-slot').forEach(box => setPickerOpen(box, false));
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
  // ほかのタブで画像を変えたら、このタブにも合わせる（そのタブが同期で送るので、ここからは送らない）
  addEventListener('storage', e => {
    if (e.key !== ICONS_KEY || !e.newValue) return;
    try {
      receiveIconSettings(JSON.parse(e.newValue));
    } catch (err) {}
  });
}
