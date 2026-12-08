// ブックマークのテスト：文の左上のボタンでの付け外し、置き場所、保存、ブックマーク一覧（この本の分・すべての本の分、
// メモ・削除・移動）、
// 取り込み直しで文の順が変わっても付いたまま、端末どうしの同期
import { test, expect, type App, type FakeDrive } from './helpers';

const SAMPLE = 'サンプル（英文3文）';
/** 長い本の英文（移動したときに、スクロールが要る長さ） */
const LONG = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i + 1} of the long book.`);

/** i 番目の文のブックマークのボタン */
const bookmarkButton = (app: App, i: number) => app.sentence(i).locator('.bookmark-button');
/** 本の設定から、この本のブックマーク一覧を開く */
async function openList(app: App) {
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-bookmarks').click();
  await expect(app.page.locator('#bookmarks')).toBeVisible();
}
/** リーディングリスト一覧の画面（同期ボタンの下）から、すべての本のブックマーク一覧を開く */
async function openAllList(app: App) {
  if (await app.page.locator('#book').isVisible()) await app.backToList();
  await app.page.locator('#open-all-bookmarks').click();
  await expect(app.page.locator('#bookmarks')).toBeVisible();
}
/** 一覧の行（英文で探す） */
const row = (app: App, text: string) => app.page.locator('#bookmark-list .bookmark-row', { hasText: text });
/** インデックスの付いた本を、一覧に加えて置く（インデックス「2 - 15」「2 - 16」） */
async function putIndexedBook(app: App) {
  await app.page.evaluate(() => {
    const sep = '\u001f';
    // サンプルの本は残して、一覧に加える
    const items = JSON.parse(localStorage.getItem('slr-idx') || '[]');
    localStorage.setItem('slr-idx', JSON.stringify([...items, { id: 'ix', name: '索引つき', n: 2, cd: 1, ts: 1 }]));
    localStorage.setItem(
      'slr-b-ix',
      JSON.stringify({
        CFG: { en: 2, id: 0, idx: [0, 1], idxHead: ['章', '番号'], disp: [], head: [] },
        LU: 1,
        LS: 0,
        LT: 0,
        S: [
          { t: 'The first sentence is here.', id: '2' + sep + '15', x: [], b: [] },
          { t: 'The second sentence follows.', id: '2' + sep + '16', x: [], b: [] },
        ],
      }),
    );
  });
  await app.reload();
}

test('文の左上（インデックスの左）のボタンで、ブックマークを付け外しする。再読み込みしても残る', async ({ app }) => {
  await putIndexedBook(app);
  await app.openBook('索引つき');
  // 置き場所：インデックスと同じ高さで、その左。⊕⊖ の真上
  const [button, index, toggle] = await Promise.all(
    ['.bookmark-button', '.sentence-index', '.toggle'].map(
      async part => (await app.sentence(0).locator(part).boundingBox())!,
    ),
  );
  expect(button.x + button.width).toBeLessThanOrEqual(index.x);
  expect(Math.abs(button.y + button.height / 2 - (index.y + index.height / 2))).toBeLessThan(4);
  expect(button.y + button.height).toBeLessThanOrEqual(toggle.y);
  expect(Math.abs(button.x + button.width / 2 - (toggle.x + toggle.width / 2))).toBeLessThan(1);

  await expect(bookmarkButton(app, 1)).toHaveAttribute('aria-pressed', 'false');
  await bookmarkButton(app, 1).click();
  await expect(bookmarkButton(app, 1)).toHaveAttribute('aria-pressed', 'true');
  await expect(app.page.locator('#book-message')).toHaveText('ブックマークしました');
  // 押しても文は開かない。ほかの文には付かない
  await expect(app.sentence(1)).not.toHaveClass(/\bopen\b/);
  await expect(bookmarkButton(app, 0)).toHaveAttribute('aria-pressed', 'false');
  // 展開しても付いたまま
  await app.expand(1);
  await expect(bookmarkButton(app, 1)).toHaveAttribute('aria-pressed', 'true');

  await app.reload();
  await app.openBook('索引つき');
  await expect(bookmarkButton(app, 1)).toHaveAttribute('aria-pressed', 'true');
  await bookmarkButton(app, 1).click();
  await expect(bookmarkButton(app, 1)).toHaveAttribute('aria-pressed', 'false');
  await expect(app.page.locator('#book-message')).toHaveText('ブックマークを外しました');
});

test('インデックスのない文にも、同じ場所にボタンがある', async ({ app }) => {
  await app.openBook(SAMPLE);
  const [button, toggle] = await Promise.all(
    ['.bookmark-button', '.toggle'].map(async part => (await app.sentence(0).locator(part).boundingBox())!),
  );
  expect(button.y + button.height).toBeLessThanOrEqual(toggle.y);
  expect(Math.abs(button.x + button.width / 2 - (toggle.x + toggle.width / 2))).toBeLessThan(1);
});

test('設定のブックマーク一覧は読んでいる本の分だけ。インデックスと英文が出る。メモを書ける・削除できる', async ({
  app,
}) => {
  await putIndexedBook(app);
  await app.openBook('索引つき');
  await bookmarkButton(app, 1).click();
  await bookmarkButton(app, 0).click();
  await app.backToList();
  await app.openBook(SAMPLE);
  const sampleText = await app.run(S => S.st.sentences[2].text);
  await bookmarkButton(app, 2).click();

  await openList(app);
  // 読んでいる本（サンプル）の分だけ。本の名前は見出しに出し、本ごとの見出しは付けない
  await expect(app.page.locator('#bookmarks-title')).toHaveText(`「${SAMPLE}」のブックマーク`);
  await expect(app.page.locator('#bookmark-list .bookmark-text')).toHaveText([sampleText]);
  await expect(app.page.locator('#bookmark-list .bookmark-book')).toHaveCount(0);
  await app.page.locator('#bookmarks-close').click();
  // 別の本では、その本の分だけ（文の順。インデックスも出る）
  await app.backToList();
  await app.openBook('索引つき');
  await openList(app);
  await expect(app.page.locator('#bookmark-list .bookmark-text')).toHaveText([
    'The first sentence is here.',
    'The second sentence follows.',
  ]);
  await expect(row(app, 'The second sentence').locator('.bookmark-label')).toHaveText('2 - 16');
  await app.page.locator('#bookmarks-close').click();
  await app.backToList();
  await app.openBook(SAMPLE);
  await openList(app);

  // メモ：書いて Enter で保存。再読み込みしても残り、文のボタンにマウスを乗せると出る
  await row(app, sampleText).locator('.bookmark-note').fill('ここを復習する');
  await row(app, sampleText).locator('.bookmark-note').press('Enter');
  await expect
    .poll(() => app.run(S => S.st.bookmarks.find(b => !b.del && b.position === 2)?.note))
    .toBe('ここを復習する');
  await app.page.locator('#bookmarks-close').click();
  await expect(bookmarkButton(app, 2)).toHaveAttribute('title', 'ここを復習する');
  await app.reload();
  await app.openBook(SAMPLE);
  await openList(app);
  await expect(row(app, sampleText).locator('.bookmark-note')).toHaveValue('ここを復習する');

  // 削除：1回目は確認だけ。2回目で消え、文のボタンも外れる
  const remove = row(app, sampleText).locator('.bookmark-delete');
  await remove.click();
  await expect(remove).toHaveText('本当に削除');
  await expect(app.page.locator('#bookmark-list .bookmark-row')).toHaveCount(1);
  await remove.click();
  await expect(app.page.locator('#bookmark-list')).toContainText('この本にはブックマークはまだありません');
  await app.page.locator('#bookmarks-close').click();
  await expect(bookmarkButton(app, 2)).toHaveAttribute('aria-pressed', 'false');
});

test('すべての本のブックマークは、リーディングリスト一覧の同期ボタンの下から開く。本ごとに並ぶ', async ({ app }) => {
  await putIndexedBook(app);
  // 置き場所：同期ボタンのすぐ下
  const [sync, all] = await Promise.all(
    ['#library-sync-button', '#open-all-bookmarks'].map(async id => (await app.page.locator(id).boundingBox())!),
  );
  expect(all.y).toBeGreaterThanOrEqual(sync.y + sync.height);
  expect(all.y - (sync.y + sync.height)).toBeLessThan(12);
  // 本の画面では出さない（本の画面の一覧は、設定の「この本のブックマーク…」）
  await app.openBook('索引つき');
  await expect(app.page.locator('#open-all-bookmarks')).toBeHidden();
  await bookmarkButton(app, 1).click();
  await bookmarkButton(app, 0).click();
  await app.backToList();
  await app.openBook(SAMPLE);
  const sampleText = await app.run(S => S.st.sentences[2].text);
  await bookmarkButton(app, 2).click();

  await openAllList(app);
  await expect(app.page.locator('#bookmarks-title')).toHaveText('すべての本のブックマーク');
  // 本の名前の順。本の中は文の順
  await expect(app.page.locator('#bookmark-list .bookmark-book')).toHaveText([SAMPLE, '索引つき']);
  await expect(app.page.locator('#bookmark-list .bookmark-text')).toHaveText([
    sampleText,
    'The first sentence is here.',
    'The second sentence follows.',
  ]);
  // 「戻る」で閉じると、リーディングリスト一覧に戻る
  await app.page.goBack();
  await expect(app.page.locator('#bookmarks')).toBeHidden();
  await expect(app.page.locator('#library')).toBeVisible();
});

test('一覧から押すと、その本を開いて、その文へ移動する（「戻る」で一覧を閉じられる）', async ({ app }) => {
  await app.importNew('長い本', LONG.join('\n'));
  await bookmarkButton(app, 33).scrollIntoViewIfNeeded();
  await bookmarkButton(app, 33).click();
  await app.backToList();
  await app.openBook(SAMPLE);
  // 「戻る」で一覧を閉じる
  await openList(app);
  await app.page.goBack();
  await expect(app.page.locator('#bookmarks')).toBeHidden();
  // すべての本の一覧から、別の本のブックマークへ
  await openAllList(app);
  await row(app, LONG[33]).locator('.bookmark-go').click();
  await expect(app.page.locator('#bookmarks')).toBeHidden();
  await expect(app.page.locator('#book-title')).toHaveText('長い本');
  await expect(app.sentence(33)).toHaveClass(/bookmark-target/);
  await expect(app.sentence(33)).toBeInViewport();
  await expect(app.sentence(0)).not.toBeInViewport();
  // 同じ本の中でも（この本の一覧から）移動できる
  await app.page.evaluate(() => scrollTo(0, 0));
  await openList(app);
  await row(app, LONG[33]).locator('.bookmark-go').click();
  await expect(app.sentence(33)).toBeInViewport();
});

test('削除した本のブックマークは、一覧に出さない', async ({ app }) => {
  await app.importNew('消す本', LONG.slice(0, 3).join('\n'));
  await bookmarkButton(app, 1).click();
  await app.backToList();
  await app.row('消す本').locator('[data-delete]').click();
  await app.row('消す本').locator('[data-delete]').click();
  await openAllList(app);
  await expect(app.page.locator('#bookmark-list')).toContainText('ブックマークはまだありません');
});

test('文の順が変わっても（取り込み直しなど）、同じ英文の文に付いたまま', async ({ app }) => {
  await app.openBook(SAMPLE);
  const first = await app.run(S => S.st.sentences[0].text);
  await bookmarkButton(app, 0).click();
  // 文の順を逆にする（取り込み直しで順が変わったときの代わり）
  await app.run(S => {
    S.st.sentences.reverse();
    S.fn.render();
  });
  await expect(app.sentence(2)).toContainText(first);
  await expect(bookmarkButton(app, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(bookmarkButton(app, 0)).toHaveAttribute('aria-pressed', 'false');
});

test('ほかのタブで付けたブックマークも、開いているタブに反映する', async ({ app }) => {
  await app.openBook(SAMPLE);
  const tab = await app.newTab();
  await tab.openBook(SAMPLE);
  await bookmarkButton(tab, 1).click();
  await expect(bookmarkButton(app, 1)).toHaveAttribute('aria-pressed', 'true');
});

test('合わせ方：どちらかで削除していれば削除、ほかは新しい変更（メモ）を使う。どちらで合わせても同じ結果', async ({
  app,
}) => {
  const r = await app.run(S => {
    const mark = (id: string, ts: number, note = '') => ({
      id,
      book: 'b1',
      text: 'Hello.',
      position: 0,
      label: '',
      note,
      created: 1,
      ts,
    });
    const a = [mark('x', 5, '古いメモ'), mark('y', 3)],
      b = [mark('x', 8, '新しいメモ'), { id: 'y', ts: 2, del: true }, mark('z', 4)],
      ab = S.fn.normalizeBookmarks(a),
      ba = S.fn.normalizeBookmarks(b);
    S.fn.mergeBookmarks(ab, S.fn.normalizeBookmarks(b));
    S.fn.mergeBookmarks(ba, S.fn.normalizeBookmarks(a));
    return {
      ab: ab.map((m: { id: string; note: string; del?: boolean }) => [m.id, m.note, !!m.del]),
      same: S.fn.sameBookmarks(ab, ba),
      // 壊れた値（番号が不正・英文がない）は使わない
      cleaned: S.fn.normalizeBookmarks([{ id: '<b>', ts: 1 }, { id: 'ok', ts: 1, book: 'b1', text: '' }, null]),
    };
  });
  expect(r.ab).toEqual([
    ['x', '新しいメモ', false],
    ['y', '', true],
    ['z', '', false],
  ]);
  expect(r.same).toBe(true);
  expect(r.cleaned).toEqual([]);
});

// ---- 同期 ----

test.describe('ブックマークの同期', () => {
  /** Drive上の、削除していないブックマークの英文 */
  const driveTexts = (drive: FakeDrive) =>
    (drive.read<{ text: string; del?: boolean }[]>('bookmarks.json') ?? [])
      .filter(b => !b.del)
      .map(b => b.text)
      .sort();

  test('付けた・メモ・外したが、ほかの端末に届く', async ({ app: a, device, drive }) => {
    await a.startSync();
    await a.openBook(SAMPLE);
    const text = await a.run(S => S.st.sentences[1].text);
    await bookmarkButton(a, 1).click();
    await expect.poll(() => driveTexts(drive)).toEqual([text]);

    const b = await device();
    await b.startSync();
    await b.openBook(SAMPLE);
    await expect(bookmarkButton(b, 1)).toHaveAttribute('aria-pressed', 'true');
    // Bでメモを書くと、Aに届く（ふだんは20秒ごとの確認。ここではすぐに確認させる）
    await openList(b);
    await row(b, text).locator('.bookmark-note').fill('Bのメモ');
    await row(b, text).locator('.bookmark-note').press('Enter');
    await expect.poll(() => drive.read('bookmarks.json')?.find((m: { note?: string }) => m.note)?.note).toBe('Bのメモ');
    await a.poll();
    await expect(bookmarkButton(a, 1)).toHaveAttribute('title', 'Bのメモ');
    // Aで外すと、Bでも外れる
    await bookmarkButton(a, 1).click();
    await expect.poll(() => driveTexts(drive)).toEqual([]);
    await b.poll();
    await expect(b.page.locator('#bookmark-list')).toContainText('ブックマークはまだありません');
    await b.page.locator('#bookmarks-close').click();
    await expect(bookmarkButton(b, 1)).toHaveAttribute('aria-pressed', 'false');
  });

  test('2台で同時に別の文に付けても、両方残る。そろったあとは送り合わない', async ({ app: a, device, drive }) => {
    await a.startSync();
    const b = await device();
    await b.startSync();
    await a.openBook(SAMPLE);
    await b.openBook(SAMPLE);
    const texts = await a.run(S => S.st.sentences.map(x => x.text));
    // 互いの変更を読む前に、Aは1文目、Bは3文目に付ける
    await bookmarkButton(a, 0).click();
    await expect.poll(() => driveTexts(drive)).toEqual([texts[0]]);
    await bookmarkButton(b, 2).click();
    await expect.poll(() => driveTexts(drive)).toContain(texts[2]);
    const round = async () => {
      await a.poll();
      await a.page.waitForTimeout(400);
      await b.poll();
      await b.page.waitForTimeout(400);
    };
    for (let i = 0; i < 2; i++) await round();
    for (const device of [a, b]) {
      await expect(bookmarkButton(device, 0)).toHaveAttribute('aria-pressed', 'true');
      await expect(bookmarkButton(device, 2)).toHaveAttribute('aria-pressed', 'true');
    }
    expect(driveTexts(drive)).toEqual([texts[0], texts[2]].sort());
    const n = drive.writes();
    for (let i = 0; i < 3; i++) await round();
    expect(drive.writes() - n).toBe(0);
  });

  test('まだこの端末にない本のブックマークへも、本の中身が届くのを待って移動する', async ({
    app: a,
    device,
    drive,
  }) => {
    await a.importNew('長い本', LONG.join('\n'));
    await a.startSync();
    await bookmarkButton(a, 30).scrollIntoViewIfNeeded();
    await bookmarkButton(a, 30).click();
    await expect.poll(() => driveTexts(drive)).toEqual([LONG[30]]);
    const file = 'b-' + (await a.bookId()) + '.json';
    await expect.poll(() => drive.read(file)?.lib.length).toBe(LONG.length);

    const b = await device();
    // 本の中身の読み込みを遅らせる（一覧から開いたとき、まだ中身がない状態にする）
    await b.startSync();
    await openAllList(b);
    drive.readDelay = 1500;
    await row(b, LONG[30]).locator('.bookmark-go').click();
    await expect(b.page.locator('#book-title')).toHaveText('長い本');
    await expect(b.sentence(30)).toBeInViewport({ timeout: 10000 });
    await expect(bookmarkButton(b, 30)).toHaveAttribute('aria-pressed', 'true');
  });
});

test('リーディングリスト一覧の本の行のしおりのボタンで、本を開かずに、その本のブックマーク一覧を開く', async ({
  app,
}) => {
  await app.importNew('長い本', LONG.join('\n'));
  await bookmarkButton(app, 25).scrollIntoViewIfNeeded();
  await bookmarkButton(app, 25).click();
  await app.backToList();
  await app.openBook(SAMPLE);
  await bookmarkButton(app, 0).click();
  await app.backToList();

  await app.row('長い本').getByRole('button', { name: 'この本のブックマーク' }).click();
  await expect(app.page.locator('#bookmarks')).toBeVisible();
  await expect(app.page.locator('#bookmarks-title')).toHaveText('「長い本」のブックマーク');
  // その本の分だけ（サンプルの分は出ない）。本はまだ開かない
  await expect(app.page.locator('#bookmark-list .bookmark-text')).toHaveText([LONG[25]]);
  expect(await app.bookId()).toBeNull();
  // 押すと、本を開いてその文へ移動する
  await row(app, LONG[25]).locator('.bookmark-go').click();
  await expect(app.page.locator('#book-title')).toHaveText('長い本');
  await expect(app.sentence(25)).toBeInViewport();
});
