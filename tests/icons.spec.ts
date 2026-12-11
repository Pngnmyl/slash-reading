// ⊕⊖ の画像のテスト：アップロード（縮小・透過）、展開・折りたたみ・スラッシュしたときの3つ、回転・反転、もう片方のコピー、
// 元に戻す、保存、ライブラリ（追加・選択・削除・上限・前の版からの移行）、端末どうしの同期
import { test, expect, type App, type FakeDrive } from './helpers';

const SAMPLE = 'サンプル（英文3文）';
type Slot = 'open' | 'closed' | 'cut';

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
  // 表示の作り直しは待ち時間があるので、反映されるまで待つ
  await expect.poll(() => app.run(S => S.fn.customIcons.open === S.fn.customIcons.closed)).toBe(true);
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
  await expect.poll(() => app.run(S => S.fn.customIcons)).toEqual({ open: null, closed: null, cut: null });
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

// ---- ライブラリ ----

/** ライブラリの一覧に並んでいる画像 */
const libraryItems = (app: App) => app.page.locator('#icon-library .icon-library-item');
/** ライブラリの「画像を追加」で、ファイルをまとめて選ぶ */
async function addToLibrary(app: App, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await app.page.locator('#icon-library-file').setInputFiles(files);
}
/** ⊕⊖ の欄で「ライブラリから選ぶ」を開き、i番目の画像を選ぶ */
async function pick(app: App, slot: Slot, i: number) {
  await slotBox(app, slot).locator('.icon-choose').click();
  await slotBox(app, slot).locator('.icon-picker-item').nth(i).click();
}
/** 赤い区画の大きさがちがうPNG（中身のちがう画像を何枚も作るため） */
const pngFile = async (app: App, width: number, name = `w${width}.png`) => ({
  name,
  mimeType: 'image/png',
  buffer: await makePng(app, width, 40),
});

test('ライブラリ：画像をまとめて追加し、⊕⊖ それぞれにライブラリから選べる。同じ画像は1枚にまとめる', async ({
  app,
}) => {
  await openEditor(app);
  await expect(app.page.locator('#icon-library')).toContainText('まだ画像がありません');
  // ライブラリが空のうちは選べない
  await expect(slotBox(app, 'closed').locator('.icon-choose')).toBeDisabled();
  await addToLibrary(app, [await pngFile(app, 40), await pngFile(app, 80)]);
  await expect(libraryItems(app)).toHaveCount(2);
  // 追加しただけでは、⊕⊖ は記号のまま
  expect(await app.run(S => S.fn.customIcons)).toEqual({ open: null, closed: null, cut: null });

  await pick(app, 'closed', 1);
  await expect.poll(async () => (await inspect(app, 'closed'))?.size).toBe('80x40');
  // 選んだら一覧は閉じる。もう一度開くと、選んでいる画像に印が付いている
  await expect(slotBox(app, 'closed').locator('.icon-picker')).toBeHidden();
  await slotBox(app, 'closed').locator('.icon-choose').click();
  await expect(slotBox(app, 'closed').locator('.icon-picker-item[aria-pressed="true"]')).toHaveCount(1);
  await expect(slotBox(app, 'closed').locator('.icon-picker-item').nth(1)).toHaveAttribute('aria-pressed', 'true');
  // ライブラリの一覧にも、使っている印（⊕）が出る
  await expect(libraryItems(app).nth(1).locator('.icon-used')).toHaveText('⊕');

  // ⊖ の「新しい画像を使う」で選んだ画像も、ライブラリに入る
  await upload(app, 'open', await pngFile(app, 60));
  await expect(libraryItems(app)).toHaveCount(3);
  expect((await inspect(app, 'open'))?.size).toBe('60x40');
  // 同じ画像をもう一度追加しても、増えない（⊕ の欄で選んでも、ライブラリの同じ画像を使う）
  await addToLibrary(app, [await pngFile(app, 40, 'again.png')]);
  await upload(app, 'closed', await pngFile(app, 60, 'same-as-open.png'));
  await expect(libraryItems(app)).toHaveCount(3);
  await expect(libraryItems(app).nth(2).locator('.icon-used')).toHaveText('⊕⊖');

  // 再読み込みしても、ライブラリと選んだ画像が残る
  await app.reload();
  await openEditor(app);
  await expect(libraryItems(app)).toHaveCount(3);
  await expect.poll(async () => (await inspect(app, 'closed'))?.size).toBe('60x40');
  await expect(app.sentence(0).locator('.toggle')).toHaveClass(/icon-closed/);
});

test('同じ画像を ⊕ と ⊖ で別の向きに使える。回転・反転しても、ライブラリの元の画像は変わらない', async ({ app }) => {
  await openEditor(app);
  await addToLibrary(app, [await pngFile(app, 80)]);
  await expect(libraryItems(app)).toHaveCount(1);
  const original = await app.run(S => S.fn.iconSettings.images[0].data);
  await pick(app, 'closed', 0);
  await pick(app, 'open', 0);
  await action(app, 'open', 'rotate-right').click();
  await expect.poll(() => inspect(app, 'open')).toMatchObject({ size: '40x80', quadrants: '透赤透透' });
  expect(await inspect(app, 'closed')).toMatchObject({ size: '80x40', quadrants: '赤透透透' });
  expect(await app.run(S => S.fn.iconSettings.images[0].data)).toBe(original);
  // ライブラリから選び直すと、元の向きに戻る
  await pick(app, 'open', 0);
  await expect.poll(() => inspect(app, 'open')).toMatchObject({ size: '80x40', quadrants: '赤透透透' });
});

test('ライブラリの画像を削除する（2回押す）。使っていた ⊕⊖ は元の記号に戻る', async ({ app }) => {
  await openEditor(app);
  await addToLibrary(app, [await pngFile(app, 40), await pngFile(app, 80)]);
  await expect(libraryItems(app)).toHaveCount(2);
  await pick(app, 'closed', 0);
  await expect.poll(() => app.run(S => !!S.fn.customIcons.closed)).toBe(true);
  const remove = libraryItems(app).nth(0).locator('[data-delete-image]');
  await remove.click();
  // 1回目は確認だけで、まだ消さない
  await expect(remove).toHaveText('本当に削除');
  await expect(libraryItems(app)).toHaveCount(2);
  await remove.click();
  await expect(libraryItems(app)).toHaveCount(1);
  await expect.poll(() => app.run(S => S.fn.customIcons.closed)).toBe(null);
  await expect(slotBox(app, 'closed')).not.toHaveClass(/has-image/);
  // 削除の印だけ残し、画像そのものは保存しない（保存容量を空ける）
  expect(
    await app.run(S => {
      const saved = JSON.parse(localStorage.getItem('slr-icons')!);
      return saved.images.map((i: { del?: boolean; data?: string }) => [!!i.del, !!i.data]);
    }),
  ).toEqual([
    [true, false],
    [false, true],
  ]);
});

test('ライブラリは最大20枚。いっぱいなら、入りきらない画像は加えずに知らせる', async ({ app }) => {
  await openEditor(app);
  const files = [];
  for (let w = 2; w < 2 + 21; w++) files.push(await pngFile(app, w * 2));
  await addToLibrary(app, files);
  await expect(app.page.locator('#icon-message')).toContainText('ライブラリがいっぱいです');
  await expect(app.page.locator('#icon-message')).toContainText('1枚は加えませんでした');
  await expect(libraryItems(app)).toHaveCount(20);
  // ⊕⊖ の欄の「新しい画像を使う」も、いっぱいなら使わずに知らせる
  await upload(app, 'closed', await pngFile(app, 100), false);
  await expect(app.page.locator('#icon-message')).toContainText('ライブラリがいっぱいです');
  await expect(libraryItems(app)).toHaveCount(20);
  expect(await app.run(S => S.fn.customIcons.closed)).toBe(null);
});

test('前の版で保存した ⊕⊖ の画像は、ライブラリに移して、そのまま使う', async ({ app }) => {
  // 前の版の保存の形：⊕⊖ ごとに画像そのもの（同じ画像は1枚にまとめる）
  const png = (await makePng(app, 40, 20)).toString('base64');
  await app.run((S, png) => {
    const dataUrl = 'data:image/png;base64,' + png;
    localStorage.setItem('slr-icons', JSON.stringify({ open: dataUrl, closed: dataUrl }));
  }, png);
  await app.reload();
  await openEditor(app);
  await expect(libraryItems(app)).toHaveCount(1);
  await expect.poll(async () => (await inspect(app, 'closed'))?.size).toBe('40x20');
  expect((await inspect(app, 'open'))?.size).toBe('40x20');
  await expect(libraryItems(app).nth(0).locator('.icon-used')).toHaveText('⊕⊖');
  // 新しい形で保存し直してある
  expect(await app.run(S => Array.isArray(JSON.parse(localStorage.getItem('slr-icons')!).images))).toBe(true);
});

// ---- 同期 ----

test.describe('画像の同期', () => {
  /** Drive上の画像の設定 */
  const driveIcons = (drive: FakeDrive) =>
    drive.read<{ images: unknown[]; slots: Record<Slot, { id: string | null; rotation: number }> }>('icons.json');

  test('ライブラリと選んだ画像・向きが、ほかの端末に届く。ほかの端末の回転も戻ってくる', async ({
    app: a,
    device,
    drive,
  }) => {
    await a.startSync();
    await openEditor(a);
    await upload(a, 'closed', await pngFile(a, 80));
    await expect.poll(() => driveIcons(drive)?.slots.closed.id).toBeTruthy();

    const b = await device();
    await b.startSync();
    await expect.poll(async () => (await inspect(b, 'closed'))?.size).toBe('80x40');
    await openEditor(b);
    await expect(libraryItems(b)).toHaveCount(1);
    await expect(b.sentence(0).locator('.toggle')).toHaveClass(/icon-closed/);

    // Bで回転すると、Aにも届く（ふだんは20秒ごとの確認。ここではすぐに確認させる）
    await action(b, 'closed', 'rotate-right').click();
    await expect.poll(() => driveIcons(drive)?.slots.closed.rotation).toBe(1);
    await a.poll();
    await expect.poll(() => inspect(a, 'closed')).toMatchObject({ size: '40x80', quadrants: '透赤透透' });
    // 何度変えても、画像の設定のファイルは1つ（画像ごとのファイルは作らない）
    expect(drive.names().filter(name => name.startsWith('icon'))).toEqual(['icons.json']);
  });

  test('2台で同時に ⊕ と ⊖ を変えても、両方の変更が残る。削除も届く', async ({ app: a, device, drive }) => {
    await a.startSync();
    const b = await device();
    await b.startSync();
    await openEditor(a);
    await openEditor(b);
    // 互いの変更を読む前に、Aは ⊕、Bは ⊖ を変える
    await upload(a, 'closed', await pngFile(a, 80));
    await expect.poll(() => driveIcons(drive)?.slots.closed.id).toBeTruthy();
    await upload(b, 'open', await pngFile(b, 60));
    await expect.poll(() => driveIcons(drive)?.slots.open.id).toBeTruthy();
    // Bは古い内容（Aの ⊕ を知らない）で上書きしたかもしれないが、確認しあううちにそろう
    for (let i = 0; i < 2; i++) {
      await a.poll();
      await a.page.waitForTimeout(300);
      await b.poll();
      await b.page.waitForTimeout(300);
    }
    for (const device of [a, b]) {
      await expect.poll(async () => (await inspect(device, 'closed'))?.size).toBe('80x40');
      await expect.poll(async () => (await inspect(device, 'open'))?.size).toBe('60x40');
      await expect(libraryItems(device)).toHaveCount(2);
    }
    expect(driveIcons(drive)?.images).toHaveLength(2);

    // Aでライブラリから削除すると、Bでも消えて元の記号に戻る（古い内容と合わせても生き返らない）
    const remove = libraryItems(a).nth(0).locator('[data-delete-image]');
    await remove.click();
    await remove.click();
    await expect(libraryItems(a)).toHaveCount(1);
    await expect.poll(() => drive.read('icons.json')?.images.filter((i: { del?: boolean }) => i.del).length).toBe(1);
    await b.poll();
    await expect(libraryItems(b)).toHaveCount(1);
    await expect.poll(() => b.run(S => S.fn.customIcons.closed)).toBe(null);
    expect((await inspect(b, 'open'))?.size).toBe('60x40');
  });

  test('そろったあとは、確認のたびに送り合わない', async ({ app: a, device, drive }) => {
    await a.startSync();
    await openEditor(a);
    await upload(a, 'closed', await pngFile(a, 80));
    const b = await device();
    await b.startSync();
    await expect.poll(async () => (await inspect(b, 'closed'))?.size).toBe('80x40');
    const round = async () => {
      await a.poll();
      await a.page.waitForTimeout(500);
      await b.poll();
      await b.page.waitForTimeout(500);
    };
    await round();
    const n = drive.writes();
    for (let i = 0; i < 3; i++) await round();
    expect(drive.writes() - n).toBe(0);
  });
});

// ---- スラッシュしたときの画像 ----

test.describe('スラッシュしたときの画像', () => {
  /** スラッシュの効果の時間（reader.ts の CUT_ICON_MS）より十分に長い待ち時間 */
  const AFTER_CUT_MS = 900;
  /** ボタンの背景の画像（CSSの値） */
  const toggleImage = (app: App, i: number) =>
    app
      .sentence(i)
      .locator('.toggle')
      .evaluate(e => getComputedStyle(e).backgroundImage);

  test('指定すると、スラッシュした文の ⊕⊖ が少しのあいだその画像になり、元に戻る', async ({ app }) => {
    await openEditor(app);
    await expect(slotBox(app, 'cut').locator('h3')).toHaveText('スラッシュしたとき');
    await upload(app, 'cut', { name: 'cut.png', mimeType: 'image/png', buffer: await makePng(app, 40, 40) });
    await expect(slotBox(app, 'cut')).toHaveClass(/has-image/);
    await app.page.locator('#icon-editor-close').click();
    await app.expand(0);
    await expect(app.sentence(0).locator('.toggle')).not.toHaveClass(/icon-cut/);
    const before = await toggleImage(app, 0);
    await app.split(0, 3);
    // スラッシュした文のボタンだけ、スラッシュしたときの画像になる
    await expect(app.sentence(0).locator('.toggle')).toHaveClass(/icon-cut/);
    expect(await toggleImage(app, 0)).toMatch(/^url\("blob:/);
    expect(await toggleImage(app, 0)).not.toBe(before);
    await expect(app.sentence(1).locator('.toggle')).not.toHaveClass(/icon-cut/);
    // しばらくすると元に戻る
    await app.page.waitForTimeout(AFTER_CUT_MS);
    await expect(app.sentence(0).locator('.toggle')).not.toHaveClass(/icon-cut/);
    expect(await toggleImage(app, 0)).toBe(before);
  });

  test('指定しなければ、スラッシュしても ⊕⊖ は変わらない', async ({ app }) => {
    await app.openBook(SAMPLE);
    await app.expand(0);
    const before = await toggleImage(app, 0);
    await app.split(0, 3);
    await expect(app.sentence(0).locator('.toggle')).not.toHaveClass(/icon-cut/);
    expect(await toggleImage(app, 0)).toBe(before);
  });

  test('展開したときの画像をコピーできる。外すと切り替わらなくなる', async ({ app }) => {
    await openEditor(app);
    await upload(app, 'open', { name: 'open.png', mimeType: 'image/png', buffer: await makePng(app, 64, 32) });
    await action(app, 'cut', 'copy').click();
    await expect.poll(() => app.run(S => S.fn.customIcons.cut === S.fn.customIcons.open)).toBe(true);
    await action(app, 'cut', 'reset').click();
    await expect.poll(() => app.run(S => S.fn.customIcons.cut)).toBe(null);
    await app.page.locator('#icon-editor-close').click();
    await app.expand(0);
    await app.split(0, 3);
    await expect(app.sentence(0).locator('.toggle')).not.toHaveClass(/icon-cut/);
  });
});
