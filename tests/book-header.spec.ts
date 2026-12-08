// 本の画面の見出しのテスト：スクロールしても上に残る、長いタイトルは1行で … にする、乗せる・押すと全文が出る、
// タイトルの右横のブックマークのアイコン、移動した文が見出しに隠れない
import { test, expect, type App } from './helpers';

/** 1行に収まらない長いタイトル */
const LONG_TITLE = 'An extremely long reading list title that cannot possibly fit on one line of a phone screen';
/** スクロールが要る長さの本 */
const SENTENCES = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i + 1} of the long book.`);

/** 長いタイトルの長い本を取り込んで開く（画面はスマホの大きさ） */
async function openLongBook(app: App) {
  await app.page.setViewportSize({ width: 390, height: 700 });
  await app.importNew(LONG_TITLE, SENTENCES.join('\n'));
}
const header = (app: App) => app.page.locator('#book-header');
const fullTitle = (app: App) => app.page.locator('#book-title-full');

test('見出しは、スクロールしても画面の上に残る', async ({ app }) => {
  await openLongBook(app);
  await app.page.evaluate(() => scrollTo(0, 1500));
  await expect.poll(() => app.page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  const box = (await header(app).boundingBox())!;
  expect(Math.abs(box.y)).toBeLessThan(1);
  await expect(app.page.locator('#book-title')).toBeInViewport();
  await expect(app.page.locator('#book-bookmarks')).toBeInViewport();
  await expect(app.page.locator('#book-back')).toBeInViewport();
  // 見出しは文の上に重なる（見出しを押すと、下の文ではなく見出しのボタンが押される）
  const title = (await app.page.locator('#book-title').boundingBox())!;
  const hit = await app.page.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.closest('#book-header') !== null,
    [title.x + 10, title.y + title.height / 2],
  );
  expect(hit).toBe(true);
});

test('長いタイトルは1行に収め、はみ出す分は … で省く（中身は全文のまま）', async ({ app }) => {
  await openLongBook(app);
  const title = app.page.locator('#book-title');
  await expect(title).toHaveText(LONG_TITLE);
  const r = await title.evaluate(el => ({
    clipped: el.scrollWidth > el.clientWidth,
    overflow: getComputedStyle(el).textOverflow,
    wrap: getComputedStyle(el).whiteSpace,
    height: el.getBoundingClientRect().height,
  }));
  expect(r).toMatchObject({ clipped: true, overflow: 'ellipsis', wrap: 'nowrap' });
  expect(r.height).toBeLessThanOrEqual(44);
  // 見出しは画面の幅からはみ出さない（横にスクロールしない）
  expect(await app.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('タイトルを押すと全文が出て、外を押す・もう一度押す・Escape でしまう', async ({ app }) => {
  await openLongBook(app);
  await expect(fullTitle(app)).toBeHidden();
  await app.page.locator('#book-title').click();
  await expect(fullTitle(app)).toBeVisible();
  await expect(fullTitle(app)).toHaveText(LONG_TITLE);
  // 全文は折り返して、画面の中に収まる
  const box = (await fullTitle(app).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // 外を押すとしまう（マウスも外へ動くので、乗せたときの表示も消える）
  await app.page.locator('#book-message').click({ force: true });
  await expect(fullTitle(app)).toBeHidden();
  // もう一度押すとしまう（マウスを乗せたときの表示と分けるため、押したときの印 popped で確かめる）
  await app.page.locator('#book-title').click();
  await expect(app.page.locator('#book-title-box')).toHaveClass(/popped/);
  await app.page.locator('#book-title').click();
  await expect(app.page.locator('#book-title-box')).not.toHaveClass(/popped/);
  await app.page.locator('#book-title').click();
  await app.page.keyboard.press('Escape');
  await expect(app.page.locator('#book-title-box')).not.toHaveClass(/popped/);
  // 一覧に戻ると、しまう
  await app.page.locator('#book-title').click();
  await app.backToList();
  await expect(app.page.locator('#book-title-box')).not.toHaveClass(/popped/);
});

test('PCでは、タイトルにマウスを乗せるだけで全文が出る', async ({ app }) => {
  await openLongBook(app);
  await app.page.locator('#book-title').hover();
  await expect(fullTitle(app)).toBeVisible();
  await app.page.mouse.move(5, 650);
  await expect(fullTitle(app)).toBeHidden();
});

test('タイトルの右横のアイコンで、この本のブックマーク一覧を開く', async ({ app }) => {
  await openLongBook(app);
  const icon = app.page.locator('#book-bookmarks');
  await expect(icon).toHaveAttribute('aria-label', 'この本のブックマーク');
  const [title, button] = await Promise.all(
    ['#book-title-box', '#book-bookmarks'].map(async id => (await app.page.locator(id).boundingBox())!),
  );
  expect(button.x).toBeGreaterThanOrEqual(title.x + title.width);
  expect(Math.abs(button.y + button.height / 2 - (title.y + title.height / 2))).toBeLessThan(2);
  await app.sentence(5).locator('.bookmark-button').click();
  // スクロールした先でも押せる
  await app.page.evaluate(() => scrollTo(0, 1200));
  await icon.click();
  await expect(app.page.locator('#bookmarks')).toBeVisible();
  await expect(app.page.locator('#bookmarks-title')).toHaveText(`「${LONG_TITLE}」のブックマーク`);
  await expect(app.page.locator('#bookmark-list .bookmark-text')).toHaveText([SENTENCES[5]]);
});

test('前回の続きやブックマークの文へ移動したとき、文が見出しに隠れない', async ({ app }) => {
  await openLongBook(app);
  // 前回の続き：展開した文が「最後に読んだ文」になり、開き直すとそこが画面の上に来る
  await app.sentence(25).scrollIntoViewIfNeeded();
  await app.expand(25);
  await app.backToList();
  await app.openBook(LONG_TITLE);
  await expect.poll(() => app.page.evaluate(() => scrollY)).toBeGreaterThan(500);
  const headerBottom = async () => {
    const box = (await header(app).boundingBox())!;
    return box.y + box.height;
  };
  const top = async (i: number) => (await app.sentence(i).boundingBox())!.y;
  await expect.poll(async () => (await top(25)) >= (await headerBottom()) - 1).toBe(true);
  expect(await top(25)).toBeLessThan((await headerBottom()) + 20);
});
