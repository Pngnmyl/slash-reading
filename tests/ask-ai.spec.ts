// AIに聞くのテスト：コピーボタンの右のボタン、AIに渡すプロンプト（前5文と後ろ2文・対象の文の詳しい情報・答え方の指示）、
// AIのチャットのページを開く（設定で選ぶ。「なし」はコピーだけ）、AIの答えの貼り戻し（変更案の読み取りと反映）
import { test, expect, type App } from './helpers';

const SAMPLE = 'サンプル（英文3文）';
/** インデックス（No）と、表示用の列2つ（和訳・語句）のある、13文の本 */
const BOOK = '13文の本';
const ROWS = Array.from(
  { length: 13 },
  (_, i) => `${i + 1}\tSentence number ${i + 1} is here.\t訳${i + 1}\t語${i + 1}`,
);
async function importBook(app: App) {
  await app.importNew(BOOK, 'No\tEnglish\t和訳\t語句\n' + ROWS.join('\n'), { header: true });
}

/** i 番目の文の「AIに聞く」ボタン */
const askButton = (app: App, i: number) => app.sentence(i).locator('.ask-ai');
/** 貼り戻しの画面 */
const sheet = (app: App) => app.page.locator('#ask-ai');
/** 開いたページを記録する（本当には開かない。外のページに行かないように） */
async function recordOpenedPages(app: App) {
  await app.page.evaluate(() => {
    (window as any).openedPages = [];
    window.open = ((url: string) => {
      (window as any).openedPages.push(url);
      return null;
    }) as typeof window.open;
  });
}
const openedPages = (app: App) => app.page.evaluate(() => (window as any).openedPages as string[]);
const clipboard = (app: App) => app.page.evaluate(() => navigator.clipboard.readText());

test.beforeEach(async ({ app }) => {
  await app.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('コピーボタンの右の「AIに聞く」で、プロンプトをコピーし、AIのページを開き、貼り戻しの画面を出す', async ({
  app,
}) => {
  await app.openBook(SAMPLE);
  await recordOpenedPages(app);
  const [copy, ask] = await Promise.all(
    ['.copy-sentence', '.ask-ai'].map(async part => (await app.sentence(1).locator(part).boundingBox())!),
  );
  // 置き場所：コピーボタンと同じ高さで、その右
  expect(ask.x).toBeGreaterThanOrEqual(copy.x + copy.width);
  expect(ask.x - (copy.x + copy.width)).toBeLessThan(16);
  expect(Math.abs(ask.y + ask.height / 2 - (copy.y + copy.height / 2))).toBeLessThan(2);

  await askButton(app, 1).click();
  const prompt = await app.run(S => S.fn.buildPrompt(1));
  await expect.poll(() => clipboard(app)).toBe(prompt);
  // 既定は Claude のチャットのページ
  expect(await openedPages(app)).toEqual(['https://claude.ai/new']);
  await expect(sheet(app)).toBeVisible();
  await expect(sheet(app)).toContainText(await app.run(S => S.st.sentences[1].text));
  await expect(app.page.locator('#ask-ai-status')).toContainText('コピーしました');
  // 押しても文は開かない
  await expect(app.sentence(1)).not.toHaveClass(/\bopen\b/);
  // 「戻る」で閉じる
  await app.page.goBack();
  await expect(sheet(app)).toBeHidden();
});

test('プロンプト：前5文と後ろ2文は英文と和訳（最初のカード）だけ。対象の文はインデックス・区切り・全部のカード・メモ', async ({
  app,
}) => {
  await importBook(app);
  // 対象の文（7文目）を分割し、メモを書いておく
  await app.expand(6);
  await app.split(6, 2);
  await app.run(S => {
    S.st.sentences[6].memo = '前に書いたメモ';
  });
  const prompt = await app.run(S => S.fn.buildPrompt(6));
  // 前5文と後ろ2文：2〜9文目（1文目と10文目からは入れない）。指示語や話の流れは前の文で決まることが多いので、前を多くする
  for (let n = 2; n <= 9; n++) expect(prompt).toContain(`[${n}] Sentence number ${n} is here.`);
  expect(prompt).not.toContain('Sentence number 1 is here.');
  expect(prompt).not.toContain('Sentence number 10 is here.');
  expect(prompt).toContain('対象の文の前5文と後ろ2文');
  // 前後の文は、和訳（最初のカード）だけ。語句やメモは入れない
  expect(prompt).toContain('  和訳：訳2');
  expect(prompt).not.toContain('語句：語2');
  // 対象の文には印を付け、文の並びの中の位置が分かるようにする
  expect(prompt).toMatch(
    /\[6\] Sentence number 6 is here\.[\s\S]*▶ 対象の文[\s\S]*\[7\] Sentence number 7 is here\.[\s\S]*\[8\]/,
  );
  // 対象の文の詳しい情報
  expect(prompt).toContain('インデックス：No 7');
  expect(prompt).toContain('区切り：Sentence number / 7 is here.');
  expect(prompt).toContain('和訳：訳7');
  expect(prompt).toContain('語句：語7');
  expect(prompt).toContain('メモ：前に書いたメモ');
  // 答え方の指示：和訳・ポイント解説・変更案の形（見出しは本のカードの見出し）
  expect(prompt).toContain('和訳');
  expect(prompt).toContain('ポイント解説');
  expect(prompt).toContain('【カードの変更案】');
  expect(prompt).toContain('■メモに追加');
  expect(prompt).toContain('【ここまで】');
  expect(prompt).toContain('「和訳」「語句」');
  // 専門用語の誤訳：対応を「英語 = 日本語」の形で1行ずつ並べてもらう。変更案（最後）より前の項目にする
  expect(prompt).toContain('3. 専門用語の誤訳');
  expect(prompt).toContain('「英語 = 日本語」の形で1行ずつ');
  expect(prompt.indexOf('3. 専門用語の誤訳')).toBeLessThan(prompt.indexOf('4. 最後に、カードの変更案'));
  // 専門用語の対応は、メモに追加する案にも「英語 = 日本語」の形のまま入れてもらう（貼り戻すとメモに残る）
  expect(prompt).toMatch(/「■メモに追加」には、[^\n]*専門用語の対応[^\n]*「英語 = 日本語」の形のまま/);

  // 本の最初の文：前の文はなく、後ろの2文だけ
  const first = await app.run(S => S.fn.buildPrompt(0));
  for (let n = 2; n <= 3; n++) expect(first).toContain(`[${n}] Sentence number ${n} is here.`);
  expect(first).not.toContain('Sentence number 4 is here.');
  // 本の最後の文：後ろの文はなく、前の5文だけ
  const end = await app.run(S => S.fn.buildPrompt(12));
  for (let n = 8; n <= 13; n++) expect(end).toContain(`[${n}] Sentence number ${n} is here.`);
  expect(end).not.toContain('Sentence number 7 is here.');
  // メモがなく、分割もしていない文
  expect(first).toContain('メモ：（なし）');
  expect(first).not.toContain('区切り：');
});

test('設定で開くAIを選べる。「なし」ならコピーだけ。設定は再読み込みしても残る', async ({ app }) => {
  await app.openBook(SAMPLE);
  const choose = async (value: string) => {
    await app.page.locator('#settings-button').click();
    await app.page.locator('#setting-ai-service').selectOption(value);
    await app.page.locator('#settings-button').click();
  };
  await expect(app.page.locator('#setting-ai-service option')).toHaveText([
    'なし（コピーだけ）',
    'Claude',
    'ChatGPT',
    'Gemini',
    'Copilot',
  ]);
  await recordOpenedPages(app);
  await choose('chatgpt');
  await askButton(app, 0).click();
  expect(await openedPages(app)).toEqual(['https://chatgpt.com/']);
  await app.page.goBack();
  await choose('none');
  await askButton(app, 2).click();
  await expect.poll(async () => (await clipboard(app)).includes(await app.run(S => S.st.sentences[2].text))).toBe(true);
  expect(await openedPages(app)).toEqual(['https://chatgpt.com/']);
  await expect(sheet(app)).toBeVisible();

  await app.reload();
  await app.openBook(SAMPLE);
  await expect(app.page.locator('#setting-ai-service')).toHaveValue('none');
});

test('貼り戻し：答えから変更案を読み取り、今の内容と並べて見せる。反映するとカードが変わり、メモには書き足す', async ({
  app,
}) => {
  await importBook(app);
  await app.run(S => {
    S.st.sentences[3].memo = '前からのメモ';
  });
  await recordOpenedPages(app);
  await askButton(app, 3).click();
  // AIの答え（前後に文章があり、変更案はコードブロックの中。知らない見出しと、太字の飾りも混ざる）
  const reply = [
    '和訳：4番目の文はここにあります。',
    '',
    '## ポイント解説',
    '- be here は「ここにある」。',
    '',
    '```',
    '【カードの変更案】',
    '■和訳',
    '4番目の文は、ここにあります。',
    '■ **語句**',
    'be here：ここにある',
    '■メモに追加',
    '・be here は存在を表す。',
    '・<b>太字</b>にしない。',
    '■感想',
    '読みやすい文です。',
    '【ここまで】',
    '```',
    'ほかに質問があればどうぞ。',
  ].join('\n');
  await app.page.locator('#ask-ai-reply').fill(reply);
  await app.page.locator('#ask-ai-read').click();
  const proposals = app.page.locator('#ask-ai-proposals .ask-ai-proposal');
  await expect(proposals).toHaveCount(3);
  await expect(proposals.nth(0)).toContainText('和訳');
  await expect(proposals.nth(0).locator('.ask-ai-current')).toHaveText('訳4');
  await expect(proposals.nth(0).locator('.ask-ai-new')).toHaveText('4番目の文は、ここにあります。');
  await expect(proposals.nth(1).locator('.ask-ai-new')).toHaveText('be here：ここにある');
  await expect(proposals.nth(2)).toContainText('メモに追加');
  // HTMLは文字のまま
  await expect(proposals.nth(2).locator('.ask-ai-new')).toHaveText('・be here は存在を表す。\n・<b>太字</b>にしない。');
  await expect(proposals.nth(2).locator('b')).toHaveCount(0);
  // 知らない見出しは取り込まない（そのことを知らせる）
  await expect(app.page.locator('#ask-ai-status')).toContainText('感想');

  // 1つずつ反映
  await proposals.nth(0).locator('.ask-ai-apply').click();
  await expect(proposals.nth(0).locator('.ask-ai-apply')).toBeDisabled();
  await expect(proposals.nth(0).locator('.ask-ai-apply')).toHaveText('反映しました');
  expect(await app.run(S => S.st.sentences[3].columns)).toEqual(['4番目の文は、ここにあります。', '語4']);
  // 残りをまとめて反映
  await app.page.locator('#ask-ai-apply-all').click();
  const after = await app.run(S => {
    const x = S.st.sentences[3];
    return { columns: x.columns, memo: x.memo, columnsAt: x.columnsAt > 0, memoAt: x.memoAt > 0 };
  });
  expect(after).toEqual({
    columns: ['4番目の文は、ここにあります。', 'be here：ここにある'],
    memo: '前からのメモ\n・be here は存在を表す。\n・<b>太字</b>にしない。',
    columnsAt: true,
    memoAt: true,
  });
  // 保存され、再読み込みしても残る
  await app.page.locator('#ask-ai-close').click();
  await app.reload();
  await app.openBook(BOOK);
  expect(await app.run(S => S.st.sentences[3].memo)).toBe(
    '前からのメモ\n・be here は存在を表す。\n・<b>太字</b>にしない。',
  );
});

test('貼り戻し：今と同じ内容の案は出さない。変更案がなければそう知らせる', async ({ app }) => {
  await importBook(app);
  await recordOpenedPages(app);
  await askButton(app, 0).click();
  await app.page.locator('#ask-ai-reply').fill('【カードの変更案】\n■和訳\n訳1\n【ここまで】');
  await app.page.locator('#ask-ai-read').click();
  await expect(app.page.locator('#ask-ai-proposals .ask-ai-proposal')).toHaveCount(0);
  await expect(app.page.locator('#ask-ai-status')).toContainText('変更案はありませんでした');
  await app.page.locator('#ask-ai-reply').fill('和訳とポイントだけの答え。');
  await app.page.locator('#ask-ai-read').click();
  await expect(app.page.locator('#ask-ai-status')).toContainText('【カードの変更案】が見つかりませんでした');
});

test('コピーできなかったときは知らせて、プロンプトを画面に出す（手で選んでコピーできるように）', async ({ app }) => {
  await app.openBook(SAMPLE);
  await recordOpenedPages(app);
  await app.page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    document.execCommand = () => false;
  });
  await askButton(app, 0).click();
  await expect(app.page.locator('#ask-ai-status')).toContainText('コピーできませんでした');
  await expect(app.page.locator('#ask-ai-prompt')).toBeVisible();
  await expect(app.page.locator('#ask-ai-prompt')).toHaveValue(await app.run(S => S.fn.buildPrompt(0)));
});
