// カード（ページめくり）のテスト：折りたたんだままのカードめくり、カードの編集、最後尾のメモ、
// 書きかけの扱い、取り込み直しで残るもの、ほかのタブ・端末との同期
import { test, expect, type App } from './helpers';

const SAMPLE = 'サンプル（英文3文）';
const SAMPLE_JA0 = '彼は、天気がよければ明日パーティーに来ると思います。';

/** i 番目の文の ▶（次のカード）と ◀（前のカード） */
const next = (app: App, i: number) => app.sentence(i).locator('.page-button[data-step="1"]');
const previous = (app: App, i: number) => app.sentence(i).locator('.page-button[data-step="-1"]');
/** i 番目の文のカードの見出しと本文 */
const heading = (app: App, i: number) => app.sentence(i).locator('.column-heading');
const cardText = (app: App, i: number) => app.sentence(i).locator('.column-text');
/** i 番目の文のカードの書き換えの欄 */
const editor = (app: App, i: number) => app.sentence(i).locator('.card-editor');
/** i 番目の文で、カードの「編集」を押し、文字を入れて保存する */
async function editCard(app: App, i: number, text: string) {
  await app.sentence(i).locator('.card-edit').click();
  await editor(app, i).fill(text);
  await app.sentence(i).locator('.card-save').click();
  await expect(editor(app, i)).toHaveCount(0);
}
/** 文のカードの中身（表示用の列とメモ） */
const cards = (app: App, i: number) =>
  app.run((S, i) => ({ columns: S.st.sentences[i].columns, memo: S.st.sentences[i].memo }), i);

test('折りたたんだままでも、▶◀ でカードをめくれる（展開しない）。⊕ を押すと英文に戻って展開する', async ({ app }) => {
  await app.openBook(SAMPLE);
  await expect(app.sentence(0)).not.toHaveClass(/\bopen\b/);
  await next(app, 0).click();
  await expect(heading(app, 0)).toContainText('和訳');
  await expect(cardText(app, 0)).toHaveText(SAMPLE_JA0);
  await expect(app.sentence(0)).not.toHaveClass(/\bopen\b/);
  // ◀ で英文（1行の表示）に戻る
  await previous(app, 0).click();
  await expect(app.sentence(0).locator('.flat')).toBeVisible();
  // カードを見ているときに ⊕ を押すと、英文に戻って展開する
  await next(app, 0).click();
  await app.sentence(0).locator('.toggle').click();
  await expect(app.sentence(0)).toHaveClass(/\bopen\b/);
  await expect(app.sentence(0).locator('.block')).toHaveCount(1);
  // 展開した文でもめくれる。⊖ を押すと英文に戻って折りたたむ
  await next(app, 0).click();
  await expect(cardText(app, 0)).toHaveText(SAMPLE_JA0);
  await app.sentence(0).locator('.toggle').click();
  await expect(app.sentence(0).locator('.flat')).toBeVisible();
  await expect(app.sentence(0)).not.toHaveClass(/\bopen\b/);
});

test('カードの最後尾はメモ。表示用の列のない文にもメモのカードがある', async ({ app }) => {
  await app.openBook(SAMPLE);
  await next(app, 0).click();
  await expect(heading(app, 0)).toContainText('2 / 3');
  await next(app, 0).click();
  await expect(heading(app, 0)).toContainText('メモ');
  await expect(heading(app, 0)).toContainText('3 / 3');
  await expect(cardText(app, 0)).toHaveText('（メモはまだありません）');
  // 最後のカードでは ▶ は押せない
  await expect(next(app, 0)).toBeDisabled();

  await app.backToList();
  await app.importNew('列なし', 'Only English here.\nAnother sentence.', { header: false });
  await next(app, 1).click();
  await expect(heading(app, 1)).toContainText('メモ');
  await expect(heading(app, 1)).toContainText('2 / 2');
  await expect(next(app, 1)).toBeDisabled();
});

test('カードを編集する：保存すると表示が変わり、再読み込みしても残る。取消・Escape では変えない', async ({ app }) => {
  await app.openBook(SAMPLE);
  await next(app, 0).click();
  await app.sentence(0).locator('.card-edit').click();
  // 今の内容が入った欄が出て、すぐ書ける。書いているあいだはカードをめくれない
  await expect(editor(app, 0)).toHaveValue(SAMPLE_JA0);
  await expect(editor(app, 0)).toBeFocused();
  await expect(next(app, 0)).toBeDisabled();
  await expect(previous(app, 0)).toBeDisabled();
  await editor(app, 0).fill('明日、天気がよければ彼はパーティーに来ると思う。');
  await app.sentence(0).locator('.card-save').click();
  await expect(cardText(app, 0)).toHaveText('明日、天気がよければ彼はパーティーに来ると思う。');
  expect((await cards(app, 0)).columns).toEqual(['明日、天気がよければ彼はパーティーに来ると思う。']);

  // 取消：変えない
  await app.sentence(0).locator('.card-edit').click();
  await editor(app, 0).fill('取り消す文');
  await app.sentence(0).locator('.card-cancel').click();
  await expect(cardText(app, 0)).toHaveText('明日、天気がよければ彼はパーティーに来ると思う。');
  // Escape：変えない。Ctrl+Enter：保存
  await app.sentence(0).locator('.card-edit').click();
  await editor(app, 0).fill('Escapeで消える');
  await editor(app, 0).press('Escape');
  await expect(editor(app, 0)).toHaveCount(0);
  await expect(cardText(app, 0)).toHaveText('明日、天気がよければ彼はパーティーに来ると思う。');
  await app.sentence(0).locator('.card-edit').click();
  await editor(app, 0).fill('Ctrl+Enterで保存');
  await editor(app, 0).press('Control+Enter');
  await expect(cardText(app, 0)).toHaveText('Ctrl+Enterで保存');

  await app.reload();
  await app.openBook(SAMPLE);
  await next(app, 0).click();
  await expect(cardText(app, 0)).toHaveText('Ctrl+Enterで保存');
});

test('メモを書く：改行もそのまま。HTMLは文字のまま出す。書いているあいだに描き直しても、書きかけは消えない', async ({
  app,
}) => {
  await app.openBook(SAMPLE);
  await next(app, 1).click();
  await next(app, 1).click();
  await app.sentence(1).locator('.card-edit').click();
  await editor(app, 1).fill('1行目\n<b>2行目</b>');
  // 同期などで画面が描き直されても、書きかけと書く場所は残る
  await app.run(S => S.fn.render());
  await expect(editor(app, 1)).toHaveValue('1行目\n<b>2行目</b>');
  await app.sentence(1).locator('.card-save').click();
  await expect(cardText(app, 1)).toHaveText('1行目\n<b>2行目</b>');
  await expect(cardText(app, 1).locator('b')).toHaveCount(0);
  // 改行は改行として見える（2行の高さ）
  const lines = await cardText(app, 1).evaluate(el =>
    Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)),
  );
  expect(lines).toBe(2);
  expect((await cards(app, 1)).memo).toBe('1行目\n<b>2行目</b>');
  // 英文に戻ってから、もう一度めくっても残っている
  await app.sentence(1).locator('.back-to-english').click();
  await next(app, 1).click();
  await next(app, 1).click();
  await expect(cardText(app, 1)).toHaveText('1行目\n<b>2行目</b>');
});

test('取り込み直しても、メモと編集したカードは残る（英文が同じ文）', async ({ app }) => {
  await app.importNew(
    '取り込み直し',
    'ID\tEnglish\tJapanese\n1\tFirst sentence is right here.\t一文目\n2\tSecond sentence is right here.\t二文目',
    {
      header: true,
    },
  );
  await next(app, 0).click();
  await editCard(app, 0, '一文目（直した）');
  await next(app, 0).click();
  await editCard(app, 0, '一文目のメモ');
  await next(app, 1).click();
  await next(app, 1).click();
  await editCard(app, 1, '二文目のメモ');

  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await app.page
    .locator('#import-text')
    .fill(
      'ID\tEnglish\tJapanese\n1\tFirst sentence is right here.\t一文目（表）\n2\tThe second sentence has changed.\t二文目（表）',
    );
  await app.page.locator('#import-read').click();
  await app.page.locator('#import-apply').click();
  await expect(app.page.locator('#import')).toBeHidden();
  // 同じ英文の文：メモと、編集したカードを残す。英文が変わった文：表の内容になり、メモもなくなる
  expect(await cards(app, 0)).toEqual({ columns: ['一文目（直した）'], memo: '一文目のメモ' });
  expect(await cards(app, 1)).toEqual({ columns: ['二文目（表）'], memo: '' });
});

test('ほかのタブで書いたメモ・編集したカードが、開いているタブにも届く', async ({ app }) => {
  await app.openBook(SAMPLE);
  const tab = await app.newTab();
  await tab.openBook(SAMPLE);
  await next(tab, 2).click();
  await next(tab, 2).click();
  await editCard(tab, 2, 'タブBのメモ');
  await expect.poll(async () => (await cards(app, 2)).memo).toBe('タブBのメモ');
});

test.describe('カードの同期', () => {
  test('編集したカードとメモが、ほかの端末に届く。別々の文を同時に変えても両方残る', async ({ app: a, device }) => {
    await a.startSync();
    await a.openBook(SAMPLE);
    const b = await device();
    await b.startSync();
    await b.openBook(SAMPLE);
    // 互いの変更を読む前に、Aは1文目のカード、Bは2文目のメモを変える
    await next(a, 0).click();
    await editCard(a, 0, 'Aが直した訳');
    await next(b, 1).click();
    await next(b, 1).click();
    await editCard(b, 1, 'Bのメモ');
    for (let i = 0; i < 2; i++) {
      await a.page.waitForTimeout(1200); // 変更を送るまでの待ち時間（PUSH_DELAY_MS）より長く待つ
      await a.poll();
      await b.page.waitForTimeout(1200);
      await b.poll();
    }
    for (const device of [a, b]) {
      await expect.poll(async () => (await cards(device, 0)).columns).toEqual(['Aが直した訳']);
      await expect.poll(async () => (await cards(device, 1)).memo).toBe('Bのメモ');
    }
  });
});

test('▶◀ はインデックスに重ならない（インデックスの段の下、1行目の英文・カードの見出しと同じ高さ）', async ({
  app,
}) => {
  // 画面の幅いっぱいまで続く、長いインデックスの本
  const longIndex = 'Chapter 12 - Section 3 - Paragraph 4 - Line 15 - Extra long label';
  await app.page.setViewportSize({ width: 390, height: 700 });
  await app.importNew('長いインデックス', 'ID\tEnglish\t和訳\n1\tThe sentence with a long index.\t訳', {
    header: true,
  });
  await app.run((S, longIndex) => {
    S.st.sentences[0].id = longIndex;
    S.fn.render();
  }, longIndex);
  const box = async (selector: string) => (await app.sentence(0).locator(selector).first().boundingBox())!;
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const index = await box('.sentence-index');
  // インデックスは ▶ の上まで広がっている（重なりうる配置であることを確かめる）
  const nextButton = await box('.page-button[data-step="1"]');
  expect(index.x + index.width).toBeGreaterThan(nextButton.x);
  expect(overlaps(index, nextButton)).toBe(false);
  expect(nextButton.y).toBeGreaterThanOrEqual(index.y + index.height);
  // めくった先：◀ も重ならず、▶◀ はカードの見出しの行と同じ高さ
  await next(app, 0).click();
  const [previousButton, after, title] = await Promise.all([
    box('.page-button[data-step="-1"]'),
    box('.page-button[data-step="1"]'),
    box('.column-heading'),
  ]);
  expect(overlaps(await box('.sentence-index'), previousButton)).toBe(false);
  expect(overlaps(await box('.sentence-index'), after)).toBe(false);
  expect(Math.abs(previousButton.y + previousButton.height / 2 - (title.y + title.height / 2))).toBeLessThan(2);
});
