// ⊕⊖ の画像のテスト：アップロード（縮小・透過）、展開・折りたたみの2つ、回転・反転、もう片方のコピー、元に戻す、保存
import { test, expect, type App } from './helpers';

const SAMPLE = 'サンプル（英文3文）';
type Slot = 'open' | 'closed';

/**
 * テスト用のPNGを作る：背景は透過で、左上の4分の1だけ赤く塗る（回転・反転で赤がどこへ動くかで確かめる）。
 * ページの中の描画部品で作り、ファイルの中身（バイト列）を返す
 */
async function makePng(app: App, width: number, height: number) {
  const base64 = await app.page.evaluate(
    async ([w, h]) => {
      const canvas = new OffscreenCanvas(w, h),
        ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'rgb(255, 0, 0)';
      ctx.fillRect(0, 0, w / 2, h / 2);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = '';
      bytes.forEach(b => (s += String.fromCharCode(b)));
      return btoa(s);
    },
    [width, height],
  );
  return Buffer.from(base64, 'base64');
}
/**
 * 保存された画像の大きさと、4つの区画（左上・右上・左下・右下）の中心の色。
 * 赤＝「赤」、透明＝「透」。画像は data URL のままでは表示できない（CSP）ので、画素を直接読む部品で調べる
 */
async function inspect(app: App, slot: Slot) {
  return app.run(async (S, slot) => {
    const dataUrl = S.fn.customIcons[slot];
    if (!dataUrl) return null;
    const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)),
      bytes = Uint8Array.from(binary, c => c.charCodeAt(0)),
      bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' })),
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height),
      ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const at = (fx: number, fy: number) => {
      const [r, , , a] = ctx.getImageData(Math.floor(bitmap.width * fx), Math.floor(bitmap.height * fy), 1, 1).data;
      return a === 0 ? '透' : r > 200 && a === 255 ? '赤' : '?';
    };
    return {
      size: bitmap.width + 'x' + bitmap.height,
      quadrants: [at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)].join(''),
      png: dataUrl.startsWith('data:image/png;base64,'),
      chars: dataUrl.length,
    };
  }, slot);
}
/** 画像の画面の、その画像の欄 */
const slotBox = (app: App, slot: Slot) => app.page.locator(`#icon-editor .icon-slot[data-slot="${slot}"]`);
const action = (app: App, slot: Slot, name: string) => slotBox(app, slot).locator(`[data-icon-action="${name}"]`);
/** 本を開いて、設定から画像の画面を開く */
async function openEditor(app: App) {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-icon-editor').click();
  await expect(app.page.locator('#icon-editor')).toBeVisible();
}
/** 画像のファイルを選ぶ。changes が true なら、画像が入れ替わるまで待つ（大きな画像は縮小に少し時間がかかるため） */
async function upload(app: App, slot: Slot, file: { name: string; mimeType: string; buffer: Buffer }, changes = true) {
  const before = await app.run((S, slot) => S.fn.customIcons[slot], slot);
  await slotBox(app, slot).locator('.icon-file').setInputFiles(file);
  if (changes) await expect.poll(() => app.run((S, slot) => S.fn.customIcons[slot], slot)).not.toBe(before);
}
/** ボタンに出ている画像（CSSの背景）と、記号の色 */
const toggleLook = (app: App, i: number) =>
  app
    .sentence(i)
    .locator('.toggle')
    .evaluate(e => {
      const st = getComputedStyle(e);
      return { image: st.backgroundImage.startsWith('url("blob:'), symbolHidden: st.color === 'rgba(0, 0, 0, 0)' };
    });

test('画像を選ぶと、縮小して透過のまま、折りたたみのボタン（⊕）に使う。展開（⊖）は記号のまま', async ({ app }) => {
  await openEditor(app);
  // 回転・反転・元に戻すは、画像がないので押せない。もう片方もないのでコピーもできない
  for (const name of ['rotate-left', 'rotate-right', 'flip-horizontal', 'flip-vertical', 'copy', 'reset'])
    await expect(action(app, 'closed', name)).toBeDisabled();
  await upload(app, 'closed', { name: 'big.png', mimeType: 'image/png', buffer: await makePng(app, 400, 200) });
  expect(await inspect(app, 'closed')).toMatchObject({ size: '128x64', quadrants: '赤透透透', png: true });
  await expect(slotBox(app, 'closed')).toHaveClass(/has-image/);
  await app.page.locator('#icon-editor-close').click();
  await expect(app.page.locator('#icon-editor')).toBeHidden();
  await expect(app.sentence(0).locator('.toggle')).toHaveClass(/icon-closed/);
  expect(await toggleLook(app, 0)).toEqual({ image: true, symbolHidden: true });
  // 読み上げの名前は変わらない
  await expect(app.sentence(0).locator('.toggle')).toHaveAttribute('aria-label', '展開する');
  await app.expand(0);
  await expect(app.sentence(0).locator('.toggle')).not.toHaveClass(/icon-/);
  await expect(app.sentence(0).locator('.toggle')).toHaveText('⊖');
  // 再読み込みしても残る
  await app.reload();
  await app.openBook(SAMPLE);
  await expect(app.sentence(1).locator('.toggle')).toHaveClass(/icon-closed/);
  expect(await toggleLook(app, 1)).toEqual({ image: true, symbolHidden: true });
});

test('回転・反転：画像は90度ずつ回り、左右・上下に裏返る（縦横の長さも入れ替わる）', async ({ app }) => {
  await openEditor(app);
  await upload(app, 'closed', { name: 'a.png', mimeType: 'image/png', buffer: await makePng(app, 400, 200) });
  const steps: [string, string, string][] = [
    ['rotate-right', '64x128', '透赤透透'],
    ['flip-horizontal', '64x128', '赤透透透'],
    ['flip-vertical', '64x128', '透透赤透'],
    ['rotate-left', '128x64', '透透透赤'],
  ];
  for (const [name, size, quadrants] of steps) {
    await action(app, 'closed', name).click();
    await expect.poll(() => inspect(app, 'closed')).toMatchObject({ size, quadrants });
  }
});

test('もう片方の画像をコピーでき、元の記号にも戻せる', async ({ app }) => {
  await openEditor(app);
  await upload(app, 'closed', { name: 'a.png', mimeType: 'image/png', buffer: await makePng(app, 300, 300) });
  await expect(action(app, 'open', 'copy')).toBeEnabled();
  await action(app, 'open', 'copy').click();
  expect(await app.run(S => S.fn.customIcons.open === S.fn.customIcons.closed)).toBe(true);
  // コピーしたあとは別々に変えられる（展開のほうだけ上下反転）
  await action(app, 'open', 'flip-vertical').click();
  await expect.poll(async () => (await inspect(app, 'open'))?.quadrants).toBe('透透赤透');
  expect((await inspect(app, 'closed'))?.quadrants).toBe('赤透透透');
  await app.page.locator('#icon-editor-close').click();
  await app.expand(0);
  await expect(app.sentence(0).locator('.toggle')).toHaveClass(/icon-open/);
  expect(await toggleLook(app, 0)).toEqual({ image: true, symbolHidden: true });
  // 元の記号に戻す
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-icon-editor').click();
  await action(app, 'open', 'reset').click();
  await action(app, 'closed', 'reset').click();
  expect(await app.run(S => S.fn.customIcons)).toEqual({ open: null, closed: null });
  await app.page.locator('#icon-editor-close').click();
  await expect(app.sentence(0).locator('.toggle')).toHaveText('⊖');
  await expect(app.sentence(1).locator('.toggle')).toHaveText('⊕');
  expect(await toggleLook(app, 1)).toEqual({ image: false, symbolHidden: false });
});

test('透過背景のSVGも使える（寸法の書かれていないSVGは、最大の大きさの正方形にする）', async ({ app }) => {
  await openEditor(app);
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="5" height="5" fill="#f00"/></svg>';
  await upload(app, 'open', { name: 'icon.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  expect(await inspect(app, 'open')).toMatchObject({ size: '128x128', quadrants: '赤透透透', png: true });
});

test('小さい画像は拡大しない。縮小した画像は元のファイルより小さく保存する', async ({ app }) => {
  await openEditor(app);
  await upload(app, 'closed', { name: 'small.png', mimeType: 'image/png', buffer: await makePng(app, 20, 10) });
  expect(await inspect(app, 'closed')).toMatchObject({ size: '20x10' });
  // 大きな写真のような画像（でたらめな色で、圧縮しにくいもの）
  const photo = await app.page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1600, 1200),
      ctx = canvas.getContext('2d')!,
      img = ctx.createImageData(1600, 1200);
    for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
    ctx.putImageData(img, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let s = '';
    bytes.forEach(b => (s += String.fromCharCode(b)));
    return btoa(s);
  });
  const buffer = Buffer.from(photo, 'base64');
  await upload(app, 'open', { name: 'photo.png', mimeType: 'image/png', buffer });
  const saved = (await inspect(app, 'open'))!;
  expect(saved.size).toBe('128x96');
  expect(saved.chars).toBeLessThan(buffer.length / 10);
});

test('画像でないファイルを選ぶと、理由を表示し、画像は変えない', async ({ app }) => {
  await openEditor(app);
  await upload(app, 'closed', { name: 'a.png', mimeType: 'image/png', buffer: await makePng(app, 40, 40) });
  const before = await app.run(S => S.fn.customIcons.closed);
  await upload(app, 'closed', { name: 'note.png', mimeType: 'image/png', buffer: Buffer.from('not an image') }, false);
  await expect(app.page.locator('#icon-message')).toContainText('画像を読み込めませんでした');
  expect(await app.run(S => S.fn.customIcons.closed)).toBe(before);
});

test('ほかのタブで画像を変えると、開いているタブにも反映する', async ({ app }) => {
  await app.openBook(SAMPLE);
  const tab = await app.newTab();
  await openEditor(tab);
  await upload(tab, 'closed', { name: 'a.png', mimeType: 'image/png', buffer: await makePng(tab, 60, 60) });
  await expect(app.sentence(0).locator('.toggle')).toHaveClass(/icon-closed/);
  expect(await toggleLook(app, 0)).toEqual({ image: true, symbolHidden: true });
});

test('「戻る」で画像の画面を閉じる', async ({ app }) => {
  await openEditor(app);
  await app.page.goBack().catch(() => null);
  await expect(app.page.locator('#icon-editor')).toBeHidden();
  await expect(app.page.locator('#book')).toBeVisible();
});
