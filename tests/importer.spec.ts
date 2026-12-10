// 取り込みのテスト：貼り付け、ファイル（文字コード・Excel）、スプレッドシート、取り込み直し、古い読み込みの扱い
import { readFileSync } from 'fs';
import { test, expect, type App } from './helpers';
import { buildXlsx } from './xlsx';

/** 取り込み画面を新しく開いて、文を貼り付ける */
async function paste(app: App, text: string, name = '') {
  await app.page.locator('#new-import').click();
  if (name) await app.page.locator('#import-name').fill(name);
  await app.page.locator('#import-text').fill(text);
}
const optionCount = (app: App, sel: string) => app.page.locator(sel + ' option').count();

test.describe('貼り付け', () => {
  test('1行1文で新しいリーディングリストを作る（文らしい1行目は見出しにしない）', async ({ app }) => {
    await paste(app, 'First sentence is here.\nSecond sentence is also here.\nThird one is the last.', '第1章');
    await expect(app.page.locator('#import-header')).not.toBeChecked();
    await expect(app.page.locator('#import-delimiter-hint')).toContainText('区切りなし（1行が1文）');
    await expect(app.page.locator('#import-preview tr')).toHaveCount(4);
    await app.page.locator('#import-read').click();
    await expect(app.page.locator('#import-summary')).toHaveText(
      '3文を読み込みます（新規3・変更0（状態を破棄）・表にない0・維持0）',
    );
    await app.page.locator('#import-apply').click();
    await expect(app.page.locator('#book')).toBeVisible();
    await expect(app.page.locator('#book-title')).toHaveText('第1章');
    await expect(app.page.locator('#sentences .sentence')).toHaveCount(3);
    await app.backToList();
    await expect(app.row('第1章')).toContainText('3文');
  });

  test('カンマを含む英文は、1列のまま（区切りを選べばカンマで分ける）', async ({ app }) => {
    await paste(app, 'Yes, I think so, really.\nNo, I do not, sadly.');
    expect(await optionCount(app, '#import-english-column')).toBe(1);
    await app.page.locator('#import-delimiter').selectOption(',');
    expect(await optionCount(app, '#import-english-column')).toBe(3);
    await app.page.locator('#import-delimiter').selectOption('n');
    expect(await optionCount(app, '#import-english-column')).toBe(1);
  });

  test('1行目が「English」だけなら、見出しとして外す', async ({ app }) => {
    await paste(app, 'English\nHello there my friend.\nHow are you today?', '見出しあり');
    await expect(app.page.locator('#import-header')).toBeChecked();
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    expect(await app.run(S => S.st.sentences.map(x => x.text))).toEqual([
      'Hello there my friend.',
      'How are you today?',
    ]);
  });

  test('利用者が「1行目は見出し」を操作したら、その選択を優先する', async ({ app }) => {
    await paste(app, 'Hello there my friend.\nHow are you today?');
    await expect(app.page.locator('#import-header')).not.toBeChecked();
    await app.page.locator('#import-header').check();
    await app.page.locator('#import-text').pressSequentially(' Fine.');
    await expect(app.page.locator('#import-header')).toBeChecked();
  });

  test('タブ区切り（スプレッドシートからの貼り付け）：英文の列と、見出しが「ID」の列をインデックスとして自動で選び、残りを表示用にする', async ({
    app,
  }) => {
    await paste(
      app,
      'ID\tJapanese\tEnglish\n1\t最初の文\tThe first sentence is here.\n2\t次の文\tThe second one is here too.',
      '表',
    );
    await expect(app.page.locator('#import-delimiter-hint')).toContainText('タブ区切り');
    await expect(app.page.locator('#import-english-column')).toHaveValue('2');
    await expect(app.page.locator('#import-columns .index-column:checked')).toHaveCount(1);
    await expect(app.page.locator('#import-columns .index-column[value="0"]')).toBeChecked();
    await expect(app.page.locator('#import-columns .shown-column:checked')).toHaveCount(1);
    await expect(app.page.locator('#import-columns .shown-column[value="1"]')).toBeChecked();
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    expect(await app.run(S => S.st.sentences.map(x => [x.id, x.text, x.columns]))).toEqual([
      ['1', 'The first sentence is here.', ['最初の文']],
      ['2', 'The second one is here too.', ['次の文']],
    ]);
    await app.expand(0);
    await app.sentence(0).locator('.page-button[data-step="1"]').click();
    await expect(app.sentence(0).locator('.column-heading')).toContainText('Japanese');
    await expect(app.sentence(0).locator('.column-text')).toHaveText('最初の文');
  });

  test('インデックスの列を複数選ぶと、各文の左上に「値 - 値」で表示する（空の列は出さない）', async ({ app }) => {
    await paste(
      app,
      'Chapter\tNo\tEnglish\n2\t15\tThe first sentence is here.\n2\t\tThe second one is here too.\n\t\tThe third has no index.',
      '索引',
    );
    // 「No」は自動で選ばれる。「Chapter」を選び足す
    await expect(app.page.locator('#import-columns .index-column[value="1"]')).toBeChecked();
    await app.page.locator('#import-columns .index-column[value="0"]').check();
    // インデックスにした列は、表示用の列から自動で外れる
    await expect(app.page.locator('#import-columns .shown-column[value="0"]')).not.toBeChecked();
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    const index = (i: number) => app.sentence(i).locator('.sentence-index');
    await expect(index(0)).toHaveText('2 - 15');
    await expect(index(0)).toHaveAttribute('data-names', 'Chapter - No');
    await expect(index(1)).toHaveText('2');
    await expect(index(1)).toHaveAttribute('data-names', 'Chapter');
    await expect(index(2)).toHaveCount(0);
    expect(await app.run(S => [S.st.cfg.idx, S.st.cfg.idxHead, S.st.cfg.id, S.st.cfg.disp])).toEqual([
      [0, 1],
      ['Chapter', 'No'],
      0,
      [],
    ]);
    // 再読み込みしても残る
    await app.reload();
    await app.openBook('索引');
    await expect(index(0)).toHaveText('2 - 15');
  });

  test('英文が1文もないときは「反映する」を出さず、列の確認を案内する', async ({ app }) => {
    await paste(app, 'English\tNote\nHello there my friend.\t\nHow are you today?\t');
    await app.page.locator('#import-english-column').selectOption('1');
    await app.page.locator('#import-read').click();
    await expect(app.page.locator('#import-summary')).toContainText('英文が1文も見つかりません');
    await expect(app.page.locator('#import-apply')).toBeHidden();
    await app.page.locator('#import-english-column').selectOption('0');
    await app.page.locator('#import-read').click();
    await expect(app.page.locator('#import-apply')).toBeVisible();
  });
});

test.describe('ファイル', () => {
  test('UTF-16のCSV：カンマ区切りと判定し、名前はファイル名から付ける', async ({ app }) => {
    const text = 'English,Japanese\nGood morning everyone.,おはよう\n"Well, see you tomorrow.",またあした\n';
    await app.page.locator('#new-import').click();
    await app.page.locator('#import-file').setInputFiles({
      name: 'chapter1.csv',
      mimeType: 'text/csv',
      buffer: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]),
    });
    await expect(app.page.locator('#import-name')).toHaveValue('chapter1');
    await expect(app.page.locator('#import-delimiter-hint')).toContainText('カンマ区切り');
    await expect(app.page.locator('#import-header')).toBeChecked();
    // 同じファイルをもう一度選べるよう、選択欄は空に戻る
    await expect(app.page.locator('#import-file')).toHaveValue('');
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    await expect(app.page.locator('#book-title')).toHaveText('chapter1');
    expect(await app.run(S => S.st.sentences.map(x => [x.text, x.columns]))).toEqual([
      ['Good morning everyone.', ['おはよう']],
      ['Well, see you tomorrow.', ['またあした']],
    ]);
  });

  test('Shift_JISのファイルも読める', async ({ app }) => {
    await app.page.locator('#new-import').click();
    // 「English,和訳\nGood morning everyone.,おはよう」をShift_JISで表したもの
    const sjis = [
      69, 110, 103, 108, 105, 115, 104, 44, 152, 97, 150, 243, 10, 71, 111, 111, 100, 32, 109, 111, 114, 110, 105, 110,
      103, 32, 101, 118, 101, 114, 121, 111, 110, 101, 46, 44, 130, 168, 130, 205, 130, 230, 130, 164,
    ];
    await app.page
      .locator('#import-file')
      .setInputFiles({ name: 'sjis.csv', mimeType: 'text/csv', buffer: Buffer.from(sjis) });
    await expect(app.page.locator('#import-text')).toHaveValue('English,和訳\nGood morning everyone.,おはよう');
  });
});

test.describe('Excelのファイル（.xlsx）', () => {
  const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  /** 取り込み画面を開いて、Excelのファイルを選ぶ */
  async function chooseExcel(app: App, name: string, buffer: Buffer) {
    await app.page.locator('#new-import').click();
    await app.page.locator('#import-file').setInputFiles({ name, mimeType: XLSX_TYPE, buffer });
  }
  /** 取り込みの欄（タブ区切りにした表）の、行とセル */
  const importedRows = async (app: App) =>
    app.run(S => S.fn.parseTable((document.querySelector('#import-text') as HTMLTextAreaElement).value, '\t'));

  test('ファイルを選ぶ欄で、Excelのファイルも選べる', async ({ app }) => {
    await expect(app.page.locator('#import-file')).toHaveAttribute('accept', /\.xlsx/);
  });

  test('Excelで作ったファイル：開いていたシートを読み、シートを選び直せる。名前はファイル名から付ける', async ({
    app,
  }) => {
    await chooseExcel(app, 'textbook.xlsx', readFileSync('tests/fixtures/two-sheets.xlsx'));
    await expect(app.page.locator('#import-name')).toHaveValue('textbook');
    // シートが2つあるので、選ぶ欄を出す。最初は、保存したときに開いていたシート（Chapter2）
    await expect(app.page.locator('#import-excel-choice')).toBeVisible();
    await expect(app.page.locator('#import-excel-sheet option')).toHaveText(['Chapter1', 'Chapter2']);
    await expect(app.page.locator('#import-excel-sheet')).toHaveValue('1');
    // 数は見たとおりの形（2.3）、TRUE/FALSE は文字で、空のセルは空
    expect(await importedRows(app)).toEqual([
      ['No', 'English', '和訳'],
      ['2.3', 'A sentence in chapter two.', '第2章の文'],
      ['TRUE', 'Another one here.', ''],
    ]);
    await expect(app.page.locator('#import-delimiter')).toHaveValue('\t');
    // シートを選び直す。セルの中の引用符や改行も、そのまま取り込む
    await app.page.locator('#import-excel-sheet').selectOption('0');
    expect(await importedRows(app)).toEqual([
      ['No', 'English', '和訳'],
      ['1', 'The first sentence is here.', '最初の文'],
      ['2', 'The second one, "quoted", is here.', '二つ目\n改行あり'],
    ]);
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    await expect(app.page.locator('#book-title')).toHaveText('textbook');
    expect(await app.run(S => S.st.sentences.map(x => [x.id, x.text, x.columns]))).toEqual([
      ['1', 'The first sentence is here.', ['最初の文']],
      ['2', 'The second one, "quoted", is here.', ['二つ目\n改行あり']],
    ]);
  });

  test('Excelの書き方：共有文字列・書式付きの文字・ふりがな（読みは入れない）・飛び飛びのセル・小数の誤差', async ({
    app,
  }) => {
    const shared =
      '<si><t>English</t></si>' +
      // 書式付きの文字（部分ごとに分かれている）
      '<si><r><t>He </t></r><r><rPr><b/></rPr><t>runs</t></r><r><t xml:space="preserve"> fast.</t></r></si>' +
      // ふりがなの付いた日本語（rPh の中は読みなので入れない）
      '<si><t>走る</t><rPh sb="0" eb="1"><t>ハシ</t></rPh></si>' +
      '<si><t>和訳</t></si>';
    const book = buildXlsx(
      [
        {
          name: 'Sheet1',
          rows:
            // 1行目：A1 と C1 だけ（B1 は空）
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>3</v></c></row>' +
            // 2行目：B2 を飛ばし、D2 に小数（Excel は 2.3 を 2.2999999999999998 と書くことがある）
            '<row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2" t="s"><v>2</v></c><c r="D2"><v>2.2999999999999998</v></c></row>' +
            // 3行目は飛ばして4行目：行内の文字（inlineStr）と、式の結果の文字（str）
            '<row r="4"><c r="A4" t="inlineStr"><is><t>Inline text here.</t></is></c><c r="C4" t="str"><f>A1</f><v>式の結果</v></c></row>',
        },
      ],
      { sharedStrings: shared },
    );
    await chooseExcel(app, 'excel-way.xlsx', book);
    // シートが1つなら、選ぶ欄は出さない
    await expect(app.page.locator('#import-excel-choice')).toBeHidden();
    // Excel の読み込みは時間がかかる（解凍を待つ）ので、取り込みの欄に入るまで待つ
    await expect
      .poll(() => importedRows(app))
      .toEqual([
        ['English', '', '和訳', ''],
        ['He runs fast.', '', '走る', '2.3'],
        // 飛ばされた3行目は空の行になり、取り込みでは空の行として除かれる
        ['Inline text here.', '', '式の結果', ''],
      ]);
  });

  test('圧縮していない入れ方のファイルも読める', async ({ app }) => {
    const book = buildXlsx(
      [{ name: 'S', rows: '<row r="1"><c r="A1" t="inlineStr"><is><t>Stored entry works.</t></is></c></row>' }],
      { compress: false },
    );
    await chooseExcel(app, 'stored.xlsx', book);
    await expect.poll(() => importedRows(app)).toEqual([['Stored entry works.']]);
  });

  test('古い形式（.xls）や壊れたファイルは、読めないことを知らせる', async ({ app }) => {
    // 古い形式の .xls（パスワード付きの .xlsx も同じ形）の先頭の印
    const oldFormat = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    await chooseExcel(app, 'old.xls', oldFormat);
    await expect(app.page.locator('#import-summary')).toContainText('.xlsx');
    await expect(app.page.locator('#import-summary')).toContainText('保存し直して');
    await expect(app.page.locator('#import-text')).toHaveValue('');
    await app.page
      .locator('#import-file')
      .setInputFiles({ name: 'broken.xlsx', mimeType: XLSX_TYPE, buffer: Buffer.from('PK\x03\x04 broken') });
    await expect(app.page.locator('#import-summary')).toContainText('Excelのファイルを読めませんでした');
  });

  test('Excelのあとに CSV を選ぶと、シートを選ぶ欄は消える', async ({ app }) => {
    await chooseExcel(app, 'textbook.xlsx', readFileSync('tests/fixtures/two-sheets.xlsx'));
    await expect(app.page.locator('#import-excel-choice')).toBeVisible();
    await app.page
      .locator('#import-file')
      .setInputFiles({ name: 'plain.csv', mimeType: 'text/csv', buffer: Buffer.from('English\nHello there.') });
    await expect(app.page.locator('#import-excel-choice')).toBeHidden();
    await expect(app.page.locator('#import-text')).toHaveValue('English\nHello there.');
  });
});

test('取り込み直し：IDが同じで英文も同じ文は分割と展開を残し、変わった文は元に戻す', async ({ app }) => {
  await paste(
    app,
    'ID\tEnglish\n1\tFirst sentence is right here.\n2\tSecond sentence is right here.\n3\tThird sentence is right here.',
    '取り込み直し',
  );
  await app.page.locator('#import-read').click();
  await app.page.locator('#import-apply').click();
  for (const i of [0, 1]) {
    await app.expand(i);
    await app.split(i, 2);
  }
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await expect(app.page.locator('#import-name')).toHaveValue('取り込み直し');
  await app.page
    .locator('#import-text')
    .fill(
      'ID\tEnglish\n1\tFirst sentence is right here.\n2\tThe second sentence has changed.\n4\tA brand new fourth sentence.',
    );
  await app.page.locator('#import-read').click();
  await expect(app.page.locator('#import-summary')).toHaveText(
    '3文を読み込みます（新規1・変更1（状態を破棄）・表にない1・維持1）',
  );
  // 表にない文（3）は、選べば本から消せる
  await app.page.locator('#import-missing input[value="remove"]').check();
  await app.page.locator('#import-apply').click();
  await expect(app.page.locator('#import')).toBeHidden();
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
  await expect(app.page.locator('#undo')).toBeDisabled();
  await app.backToList();
  await expect(app.row('取り込み直し')).toContainText('3文');
});

test.describe('表にない文（取り込み直しで、表から行が消えていたとき）', () => {
  /** ID 1〜5 の本を作り、3文目を分割してメモを書いておく */
  async function makeBook(app: App) {
    const rows = [1, 2, 3, 4, 5].map(n => `${n}\tSentence number ${n} is here.\t訳${n}`);
    await app.importNew('欠けた表', 'ID\tEnglish\t和訳\n' + rows.join('\n'), { header: true });
    await app.expand(2);
    await app.split(2, 2);
    await app.run(S => {
      S.st.sentences[2].memo = '3文目のメモ';
    });
  }
  /** 取り込み設定を開き、表を貼り付けて読み込む（反映はしない） */
  async function reimport(app: App, ids: number[]) {
    await app.page.locator('#settings-button').click();
    await app.page.locator('#open-import-settings').click();
    const rows = ids.map(n => `${n}\tSentence number ${n} is here.\t訳${n}（表）`);
    await app.page.locator('#import-text').fill('ID\tEnglish\t和訳\n' + rows.join('\n'));
    await app.page.locator('#import-read').click();
  }
  const texts = (app: App) =>
    app.run(S => S.st.sentences.map(x => x.text.replace(/Sentence number (\d+) is here\./, '$1')));

  test('表にない文があれば知らせる。既定は「そのまま残す」で、元の並びの位置に残し、分割やメモも残す', async ({
    app,
  }) => {
    await makeBook(app);
    // 3と5を消し、6を足した表
    await reimport(app, [1, 2, 4, 6]);
    await expect(app.page.locator('#import-summary')).toHaveText(
      '4文を読み込みます（新規1・変更0（状態を破棄）・表にない2・維持3）',
    );
    const missing = app.page.locator('#import-missing');
    await expect(missing).toBeVisible();
    await expect(missing).toContainText('表にない文が2文あります');
    await expect(missing).toContainText('[3] Sentence number 3 is here.');
    await expect(missing).toContainText('[5] Sentence number 5 is here.');
    await expect(missing.locator('input[value="keep"]')).toBeChecked();
    await expect(missing.locator('input[value="remove"]')).not.toBeChecked();
    await app.page.locator('#import-apply').click();
    await expect(app.page.locator('#import')).toBeHidden();
    // 3は2の後ろ、5は4の後ろ（元の並びの位置）。6は表のとおり最後
    expect(await texts(app)).toEqual(['1', '2', '3', '4', '5', '6']);
    // 残した文は、分割・展開・メモ・カードをそのまま持つ
    expect(await app.blocks(2)).toEqual([
      [0, 2, 0],
      [2, 5, 1],
    ]);
    expect(await app.run(S => [S.st.sentences[2].memo, S.st.sentences[2].columns])).toEqual(['3文目のメモ', ['訳3']]);
    // 表にある文は、表の内容になる
    expect(await app.run(S => S.st.sentences[1].columns)).toEqual(['訳2（表）']);
    await app.backToList();
    await expect(app.row('欠けた表')).toContainText('6文');
  });

  test('「本から消す」を選ぶと、表にない文を消す', async ({ app }) => {
    await makeBook(app);
    await reimport(app, [1, 2, 4, 6]);
    await app.page.locator('#import-missing input[value="remove"]').check();
    await app.page.locator('#import-apply').click();
    expect(await texts(app)).toEqual(['1', '2', '4', '6']);
  });

  test('先頭の文が表にないときは、先頭に残す。表にない文がなければ、選ぶ欄は出さない', async ({ app }) => {
    await makeBook(app);
    await reimport(app, [2, 3, 4, 5]);
    await app.page.locator('#import-apply').click();
    expect(await texts(app)).toEqual(['1', '2', '3', '4', '5']);
    await reimport(app, [1, 2, 3, 4, 5]);
    await expect(app.page.locator('#import-missing')).toBeHidden();
  });

  test('新しいリーディングリストの取り込みでは、選ぶ欄は出さない', async ({ app }) => {
    await app.page.locator('#new-import').click();
    await app.page.locator('#import-text').fill('First sentence is here.\nSecond sentence is here.');
    await app.page.locator('#import-read').click();
    await expect(app.page.locator('#import-missing')).toBeHidden();
  });
});

test.describe('インデックスでの照合（取り込み直し）', () => {
  /** 取り込み設定を開き、貼り付けて読み込む（反映はしない） */
  async function reimport(app: App, text: string) {
    await app.page.locator('#settings-button').click();
    await app.page.locator('#open-import-settings').click();
    await app.page.locator('#import-text').fill(text);
    await app.page.locator('#import-columns .index-column[value="0"]').check();
    await app.page.locator('#import-read').click();
  }

  test('複数のインデックスの組で照合する（並びが変わっても、分割は同じ文に付いていく）', async ({ app }) => {
    const rows = ['Ch\tNo\tEnglish', '1\t1\tFirst sentence is right here.', '1\t2\tSecond sentence is right here.'];
    await paste(app, rows.join('\n'), '組で照合');
    await app.page.locator('#import-columns .index-column[value="0"]').check();
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    await app.expand(1);
    await app.split(1, 2);
    await reimport(app, [rows[0], rows[2], rows[1]].join('\n'));
    await expect(app.page.locator('#import-summary')).toHaveText(
      '2文を読み込みます（新規0・変更0（状態を破棄）・表にない0・維持2）',
    );
    await app.page.locator('#import-apply').click();
    expect(await app.state(0)).toMatchObject({
      t: 'Second sentence is right here.',
      b: [
        [0, 2, 0],
        [2, 5, 1],
      ],
    });
    expect(await app.state(1)).toMatchObject({ t: 'First sentence is right here.', b: [[0, 5, 0]] });
  });

  test('インデックスが重なっていても（章だけ など）、出てくる順に対応させる', async ({ app }) => {
    const head = 'Chapter\tEnglish';
    await paste(
      app,
      [
        head,
        '1\tFirst sentence is right here.',
        '1\tSecond sentence is right here.',
        '2\tThird sentence is right here.',
      ].join('\n'),
      '章だけ',
    );
    await app.page.locator('#import-columns .index-column[value="0"]').check();
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    for (const i of [0, 1, 2]) {
      await app.expand(i);
      await app.split(i, 2);
    }
    await reimport(
      app,
      [
        head,
        '1\tFirst sentence is right here.',
        '1\tThe second sentence has changed.',
        '2\tThird sentence is right here.',
      ].join('\n'),
    );
    await expect(app.page.locator('#import-summary')).toHaveText(
      '3文を読み込みます（新規0・変更1（状態を破棄）・表にない0・維持2）',
    );
    await app.page.locator('#import-apply').click();
    expect((await app.blocks(0)).length).toBe(2);
    expect((await app.blocks(1)).length).toBe(1);
    expect((await app.blocks(2)).length).toBe(2);
  });
});

test('取り込み画面を閉じると、読み込み途中の内容は残らない', async ({ app }) => {
  await app.openBook('サンプル（英文3文）');
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await app.page.locator('#import-text').fill('Something else entirely here.');
  await app.page.locator('#import-read').click();
  await expect(app.page.locator('#import-apply')).toBeVisible();
  await app.page.locator('#import-close').click();
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await expect(app.page.locator('#import-text')).toHaveValue('');
  await expect(app.page.locator('#import-apply')).toBeHidden();
  await expect(app.page.locator('#import-preview')).toBeEmpty();
});

test('読み込んだあとに、ほかのタブで同じ本が取り込み直されたら、古い読み込みは反映しない', async ({ app }) => {
  await app.importNew('共有の本', 'One sentence is here.\nTwo sentences are here.');
  const tab = await app.newTab();
  await tab.openBook('共有の本');
  // タブ1：取り込み設定で読み込む（まだ反映しない）
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await app.page.locator('#import-text').fill('Old plan sentence here.');
  await app.page.locator('#import-read').click();
  // タブ2：先に取り込み直す
  await tab.page.locator('#settings-button').click();
  await tab.page.locator('#open-import-settings').click();
  await tab.page.locator('#import-text').fill('Newer import from the other tab.');
  await tab.page.locator('#import-read').click();
  await tab.page.locator('#import-missing-remove').check(); // 表にない元の2文は消す（既定は残す）
  await tab.page.locator('#import-apply').click();
  await expect.poll(() => app.run(S => S.st.sentences.map(x => x.text))).toEqual(['Newer import from the other tab.']);
  // タブ1：古い読み込みを反映しようとしても、反映しない
  await app.page.locator('#import-apply').click();
  await expect(app.page.locator('#import-summary')).toContainText('ほかの画面で取り込み直されました');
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
    await app.page.locator('#new-import').click();
    await expect(app.page.locator('#sheet-login-state')).toHaveText('未ログイン');
    await app.page.locator('#sheet-url').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await app.page.locator('#sheet-list').click();
    await expect(app.page.locator('#sheet-select option')).toHaveText(['Sheet1', "Bob's list"]);
    await expect(app.page.locator('#sheet-select')).toHaveValue("Bob's list");
    await expect(app.page.locator('#sheet-login-state')).toHaveText('ログイン済み');
    await app.page.locator('#sheet-load').click();
    await expect(app.page.locator('#import-summary')).toContainText('3行を読み込みました');
    expect(sheets.ranges).toEqual(["'Bob''s list'"]);
    await expect(app.page.locator('#import-name')).toHaveValue('単語帳');
    await app.page.locator('#import-read').click();
    await app.page.locator('#import-apply').click();
    expect(await app.run(S => S.st.sentences.map(x => [x.text, x.columns[0]]))).toEqual([
      ['Hello, "friend", how are you?', 'やあ'],
      ['Line one line two of the text.', '改行入り'],
    ]);
    // 前回のシートから再取得
    sheets.books.get(ID)!.sheets[1].values.push(['A third row arrived later.', '三つ目']);
    await app.page.locator('#settings-button').click();
    await app.page.locator('#open-import-settings').click();
    await expect(app.page.locator('#sheet-reload')).toHaveText("前回のシート「Bob's list」から再取得");
    await app.page.locator('#sheet-reload').click();
    await expect(app.page.locator('#import-summary')).toContainText('4行を読み込みました');
    await app.page.locator('#import-read').click();
    await expect(app.page.locator('#import-summary')).toContainText('新規1');
    await app.page.locator('#import-apply').click();
    await expect(app.page.locator('#sentences .sentence')).toHaveCount(3);
  });

  test('ログインの期限切れ・見つからないときは、理由を表示する', async ({ app, sheets }) => {
    await app.page.locator('#new-import').click();
    await app.page
      .locator('#sheet-url')
      .fill('https://docs.google.com/spreadsheets/d/1NoSuchSpreadsheetIdIsHere123/edit');
    await app.page.locator('#sheet-list').click();
    await expect(app.page.locator('#sheet-message')).toContainText('スプレッドシートが見つかりません');
    sheets.expired = true;
    await app.page.locator('#sheet-url').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit`);
    await app.page.locator('#sheet-list').click();
    await expect(app.page.locator('#sheet-message')).toContainText('ログインの期限が切れました');
    await expect(app.page.locator('#sheet-login-state')).toHaveText('未ログイン');
  });

  test('URLが空なら、入力を求める', async ({ app }) => {
    await app.page.locator('#new-import').click();
    await app.page.locator('#sheet-list').click();
    await expect(app.page.locator('#sheet-message')).toHaveText('スプレッドシートのURLを入力してください。');
  });

  test('遅れて届いたシートの内容は、閉じたあとに開いた取り込み画面には入らない', async ({ app, sheets }) => {
    await app.page.locator('#new-import').click();
    await app.page.locator('#sheet-url').fill(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=42`);
    await app.page.locator('#sheet-list').click();
    await expect(app.page.locator('#sheet-load')).toBeVisible();
    sheets.delay = 700;
    await app.page.locator('#sheet-load').click();
    await app.page.locator('#import-close').click();
    await app.page.locator('#new-import').click();
    await expect.poll(() => sheets.ranges.length, { timeout: 5000 }).toBe(1);
    await app.page.waitForTimeout(300);
    await expect(app.page.locator('#import-text')).toHaveValue('');
    await expect(app.page.locator('#import-name')).toHaveValue('');
    await expect(app.page.locator('#sheet-message')).toBeEmpty();
  });
});
