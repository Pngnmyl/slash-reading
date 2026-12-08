// 取り込みのテスト：貼り付け、ファイル（文字コード）、スプレッドシート、取り込み直し、古い読み込みの扱い
import { test, expect, type App } from './helpers';

/** 取り込み画面を新しく開いて、文を貼り付ける */
async function paste(app: App, text: string, name = '') {
  await app.page.locator('#new').click();
  if (name) await app.page.locator('#im-n').fill(name);
  await app.page.locator('#im-t').fill(text);
}
const optionCount = (app: App, sel: string) => app.page.locator(sel + ' option').count();

test.describe('貼り付け', () => {
  test('1行1文で新しいリーディングリストを作る（文らしい1行目は見出しにしない）', async ({ app }) => {
    await paste(app, 'First sentence is here.\nSecond sentence is also here.\nThird one is the last.', '第1章');
    await expect(app.page.locator('#im-h')).not.toBeChecked();
    await expect(app.page.locator('#im-dh')).toContainText('区切りなし（1行が1文）');
    await expect(app.page.locator('#im-p tr')).toHaveCount(4);
    await app.page.locator('#im-go').click();
    await expect(app.page.locator('#im-s')).toHaveText('3文を読み込みます（新規3・変更0（状態を破棄）・削除0・維持0）');
    await app.page.locator('#im-ok').click();
    await expect(app.page.locator('#app')).toBeVisible();
    await expect(app.page.locator('#bt')).toHaveText('第1章');
    await expect(app.page.locator('#list .sn')).toHaveCount(3);
    await app.backToList();
    await expect(app.row('第1章')).toContainText('3文');
  });

  test('カンマを含む英文は、1列のまま（区切りを選べばカンマで分ける）', async ({ app }) => {
    await paste(app, 'Yes, I think so, really.\nNo, I do not, sadly.');
    expect(await optionCount(app, '#im-en')).toBe(1);
    await app.page.locator('#im-dl').selectOption(',');
    expect(await optionCount(app, '#im-en')).toBe(3);
    await app.page.locator('#im-dl').selectOption('n');
    expect(await optionCount(app, '#im-en')).toBe(1);
  });

  test('1行目が「English」だけなら、見出しとして外す', async ({ app }) => {
    await paste(app, 'English\nHello there my friend.\nHow are you today?', '見出しあり');
    await expect(app.page.locator('#im-h')).toBeChecked();
    await app.page.locator('#im-go').click();
    await app.page.locator('#im-ok').click();
    expect(await app.run(S => S.st.sentences.map(x => x.text))).toEqual([
      'Hello there my friend.',
      'How are you today?',
    ]);
  });

  test('利用者が「1行目は見出し」を操作したら、その選択を優先する', async ({ app }) => {
    await paste(app, 'Hello there my friend.\nHow are you today?');
    await expect(app.page.locator('#im-h')).not.toBeChecked();
    await app.page.locator('#im-h').check();
    await app.page.locator('#im-t').pressSequentially(' Fine.');
    await expect(app.page.locator('#im-h')).toBeChecked();
  });

  test('タブ区切り（スプレッドシートからの貼り付け）：英文とIDの列を自動で選び、残りを表示用にする', async ({
    app,
  }) => {
    await paste(
      app,
      'ID\tJapanese\tEnglish\n1\t最初の文\tThe first sentence is here.\n2\t次の文\tThe second one is here too.',
      '表',
    );
    await expect(app.page.locator('#im-dh')).toContainText('タブ区切り');
    await expect(app.page.locator('#im-en')).toHaveValue('2');
    await expect(app.page.locator('#im-id')).toHaveValue('0');
    await expect(app.page.locator('#im-m .dc:checked')).toHaveCount(1);
    await expect(app.page.locator('#im-m .dc[value="1"]')).toBeChecked();
    await app.page.locator('#im-go').click();
    await app.page.locator('#im-ok').click();
    expect(await app.run(S => S.st.sentences.map(x => [x.id, x.text, x.columns]))).toEqual([
      ['1', 'The first sentence is here.', ['最初の文']],
      ['2', 'The second one is here too.', ['次の文']],
    ]);
    await app.expand(0);
    await app.sentence(0).locator('.pgb[data-d="1"]').click();
    await expect(app.sentence(0).locator('.cn')).toContainText('Japanese');
    await expect(app.sentence(0).locator('.ct')).toHaveText('最初の文');
  });

  test('英文が1文もないときは「反映する」を出さず、列の確認を案内する', async ({ app }) => {
    await paste(app, 'English\tNote\nHello there my friend.\t\nHow are you today?\t');
    await app.page.locator('#im-en').selectOption('1');
    await app.page.locator('#im-go').click();
    await expect(app.page.locator('#im-s')).toContainText('英文が1文も見つかりません');
    await expect(app.page.locator('#im-ok')).toBeHidden();
    await app.page.locator('#im-en').selectOption('0');
    await app.page.locator('#im-go').click();
    await expect(app.page.locator('#im-ok')).toBeVisible();
  });
});

test.describe('ファイル', () => {
  test('UTF-16のCSV：カンマ区切りと判定し、名前はファイル名から付ける', async ({ app }) => {
    const text = 'English,Japanese\nGood morning everyone.,おはよう\n"Well, see you tomorrow.",またあした\n';
    await app.page.locator('#new').click();
    await app.page.locator('#im-f').setInputFiles({
      name: 'chapter1.csv',
      mimeType: 'text/csv',
      buffer: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]),
    });
    await expect(app.page.locator('#im-n')).toHaveValue('chapter1');
    await expect(app.page.locator('#im-dh')).toContainText('カンマ区切り');
    await expect(app.page.locator('#im-h')).toBeChecked();
    // 同じファイルをもう一度選べるよう、選択欄は空に戻る
    await expect(app.page.locator('#im-f')).toHaveValue('');
    await app.page.locator('#im-go').click();
    await app.page.locator('#im-ok').click();
    await expect(app.page.locator('#bt')).toHaveText('chapter1');
    expect(await app.run(S => S.st.sentences.map(x => [x.text, x.columns]))).toEqual([
      ['Good morning everyone.', ['おはよう']],
      ['Well, see you tomorrow.', ['またあした']],
    ]);
  });

  test('Shift_JISのファイルも読める', async ({ app }) => {
    await app.page.locator('#new').click();
    // 「English,和訳\nGood morning everyone.,おはよう」をShift_JISで表したもの
    const sjis = [
      69, 110, 103, 108, 105, 115, 104, 44, 152, 97, 150, 243, 10, 71, 111, 111, 100, 32, 109, 111, 114, 110, 105, 110,
      103, 32, 101, 118, 101, 114, 121, 111, 110, 101, 46, 44, 130, 168, 130, 205, 130, 230, 130, 164,
    ];
    await app.page
      .locator('#im-f')
      .setInputFiles({ name: 'sjis.csv', mimeType: 'text/csv', buffer: Buffer.from(sjis) });
    await expect(app.page.locator('#im-t')).toHaveValue('English,和訳\nGood morning everyone.,おはよう');
  });
});

test('取り込み直し：IDが同じで英文も同じ文は分割と展開を残し、変わった文は元に戻す', async ({ app }) => {
  await paste(
    app,
    'ID\tEnglish\n1\tFirst sentence is right here.\n2\tSecond sentence is right here.\n3\tThird sentence is right here.',
    '取り込み直し',
  );
  await app.page.locator('#im-go').click();
  await app.page.locator('#im-ok').click();
  for (const i of [0, 1]) {
    await app.expand(i);
    await app.split(i, 2);
  }
  await app.page.locator('#st').click();
  await app.page.locator('#im-open').click();
  await expect(app.page.locator('#im-n')).toHaveValue('取り込み直し');
  await app.page
    .locator('#im-t')
    .fill(
      'ID\tEnglish\n1\tFirst sentence is right here.\n2\tThe second sentence has changed.\n4\tA brand new fourth sentence.',
    );
  await app.page.locator('#im-go').click();
  await expect(app.page.locator('#im-s')).toHaveText('3文を読み込みます（新規1・変更1（状態を破棄）・削除1・維持1）');
  await app.page.locator('#im-ok').click();
  await expect(app.page.locator('#im')).toBeHidden();
  expect(await app.state(0)).toEqual({
    t: 'First sentence is right here.',
    b: [
      [0, 2, 0],
      [2, 5, 1],
    ],
    open: true,
  });
  expect(await app.state(1)).toEqual({ t: 'The second sentence has changed.', b: [[0, 5, 0]], open: false });
  expect((await app.state(2))?.t).toBe('A brand new fourth sentence.');
  // 取り込み直すと、戻す履歴は消える
  await expect(app.page.locator('#un')).toBeDisabled();
  await app.backToList();
  await expect(app.row('取り込み直し')).toContainText('3文');
});

test('取り込み画面を閉じると、読み込み途中の内容は残らない', async ({ app }) => {
  await app.openBook('サンプル（英文3文）');
  await app.page.locator('#st').click();
  await app.page.locator('#im-open').click();
  await app.page.locator('#im-t').fill('Something else entirely here.');
  await app.page.locator('#im-go').click();
  await expect(app.page.locator('#im-ok')).toBeVisible();
  await app.page.locator('#im-x').click();
  await app.page.locator('#st').click();
  await app.page.locator('#im-open').click();
  await expect(app.page.locator('#im-t')).toHaveValue('');
  await expect(app.page.locator('#im-ok')).toBeHidden();
  await expect(app.page.locator('#im-p')).toBeEmpty();
});

test('読み込んだあとに、ほかのタブで同じ本が取り込み直されたら、古い読み込みは反映しない', async ({ app }) => {
  await app.importNew('共有の本', 'One sentence is here.\nTwo sentences are here.');
  const tab = await app.newTab();
  await tab.openBook('共有の本');
  // タブ1：取り込み設定で読み込む（まだ反映しない）
  await app.page.locator('#st').click();
  await app.page.locator('#im-open').click();
  await app.page.locator('#im-t').fill('Old plan sentence here.');
  await app.page.locator('#im-go').click();
  // タブ2：先に取り込み直す
  await tab.page.locator('#st').click();
  await tab.page.locator('#im-open').click();
  await tab.page.locator('#im-t').fill('Newer import from the other tab.');
  await tab.page.locator('#im-go').click();
  await tab.page.locator('#im-ok').click();
  await expect.poll(() => app.run(S => S.st.sentences.map(x => x.text))).toEqual(['Newer import from the other tab.']);
  // タブ1：古い読み込みを反映しようとしても、反映しない
  await app.page.locator('#im-ok').click();
  await expect(app.page.locator('#im-s')).toContainText('ほかの画面で取り込み直されました');
  expect(await app.run(S => S.st.sentences.map(x => x.text))).toEqual(['Newer import from the other tab.']);
});

test.describe('スプレッドシート', () => {
  const ID = '1SheetIdForTestingABCDEFGHIJKLMNOP';
  test.beforeEach(({ sheets }) => {
    sheets.add(ID, '単語帳', [
      { sheetId: 0, title: 'Sheet1', values: [['unused']] },
      {
        sheetId: 42,
        title: "Bob's list",
        values: [
          ['English', 'Japanese'],
          ['Hello, "friend", how are you?', 'やあ'],
          ['Line one\nline two of the text.', '改行入り'],
        ],
      },
    ]);
  });

  test('シートを選んで読み込む（シート名に引用符があっても正しく要求する）。前回のシートから再取得もできる', async ({
    app,
    sheets,
  }) => {
    await app.page.locator('#new').click();
    await expect(app.page.locator('#gs-st')).toHaveText('未ログイン');
    await app.page.locator('#gs-u').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await app.page.locator('#gs-tabs').click();
    await expect(app.page.locator('#gs-sel option')).toHaveText(['Sheet1', "Bob's list"]);
    await expect(app.page.locator('#gs-sel')).toHaveValue("Bob's list");
    await expect(app.page.locator('#gs-st')).toHaveText('ログイン済み');
    await app.page.locator('#gs-go').click();
    await expect(app.page.locator('#im-s')).toContainText('3行を読み込みました');
    expect(sheets.ranges).toEqual(["'Bob''s list'"]);
    await expect(app.page.locator('#im-n')).toHaveValue('単語帳');
    await app.page.locator('#im-go').click();
    await app.page.locator('#im-ok').click();
    expect(await app.run(S => S.st.sentences.map(x => [x.text, x.columns[0]]))).toEqual([
      ['Hello, "friend", how are you?', 'やあ'],
      ['Line one line two of the text.', '改行入り'],
    ]);
    // 前回のシートから再取得
    sheets.books.get(ID)!.sheets[1].values.push(['A third row arrived later.', '三つ目']);
    await app.page.locator('#st').click();
    await app.page.locator('#im-open').click();
    await expect(app.page.locator('#gs-re')).toHaveText("前回のシート「Bob's list」から再取得");
    await app.page.locator('#gs-re').click();
    await expect(app.page.locator('#im-s')).toContainText('4行を読み込みました');
    await app.page.locator('#im-go').click();
    await expect(app.page.locator('#im-s')).toContainText('新規1');
    await app.page.locator('#im-ok').click();
    await expect(app.page.locator('#list .sn')).toHaveCount(3);
  });

  test('ログインの期限切れ・見つからないときは、理由を表示する', async ({ app, sheets }) => {
    await app.page.locator('#new').click();
    await app.page.locator('#gs-u').fill('https://docs.google.com/spreadsheets/d/1NoSuchSpreadsheetIdIsHere123/edit');
    await app.page.locator('#gs-tabs').click();
    await expect(app.page.locator('#gs-m')).toContainText('スプレッドシートが見つかりません');
    sheets.expired = true;
    await app.page.locator('#gs-u').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit`);
    await app.page.locator('#gs-tabs').click();
    await expect(app.page.locator('#gs-m')).toContainText('ログインの期限が切れました');
    await expect(app.page.locator('#gs-st')).toHaveText('未ログイン');
  });

  test('URLが空なら、入力を求める', async ({ app }) => {
    await app.page.locator('#new').click();
    await app.page.locator('#gs-tabs').click();
    await expect(app.page.locator('#gs-m')).toHaveText('スプレッドシートのURLを入力してください。');
  });

  test('遅れて届いたシートの内容は、閉じたあとに開いた取り込み画面には入らない', async ({ app, sheets }) => {
    await app.page.locator('#new').click();
    await app.page.locator('#gs-u').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await app.page.locator('#gs-tabs').click();
    await expect(app.page.locator('#gs-go')).toBeVisible();
    sheets.delay = 700;
    await app.page.locator('#gs-go').click();
    await app.page.locator('#im-x').click();
    await app.page.locator('#new').click();
    await expect.poll(() => sheets.ranges.length, { timeout: 5000 }).toBe(1);
    await app.page.waitForTimeout(300);
    await expect(app.page.locator('#im-t')).toHaveValue('');
    await expect(app.page.locator('#im-n')).toHaveValue('');
    await expect(app.page.locator('#gs-m')).toBeEmpty();
  });
});
