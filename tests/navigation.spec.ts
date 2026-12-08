// 「戻る」操作のテスト（スマホの戻るボタン、ブラウザの戻る）：いちばん上の画面を閉じ、一覧で押すとアプリを出る
import { test, expect, type App } from './helpers';

const SAMPLE = 'サンプル（英文3文）';

test.beforeEach(async ({ app }) => {
  // アプリの前に別のページを開いておき、アプリを出たことが分かるようにする
  await app.page.goto('about:blank');
  await app.goto();
});
const back = (app: App) => app.page.goBack().catch(() => null);
const leftApp = (app: App) => expect(app.page).toHaveURL('about:blank');

test('本を開いて「戻る」→ 一覧。一覧で「戻る」→ アプリを出る', async ({ app }) => {
  await app.openBook(SAMPLE);
  await back(app);
  await expect(app.page.locator('#library')).toBeVisible();
  await back(app);
  await leftApp(app);
});

test('設定を開いて「戻る」→ 設定だけ閉じる。もう一度「戻る」→ 一覧', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await expect(app.page.locator('#settings')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#settings')).toBeHidden();
  await expect(app.page.locator('#book')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#library')).toBeVisible();
});

test('取り込み画面で「戻る」→ 閉じて一覧。読み込み途中の内容は残らない', async ({ app }) => {
  await app.page.locator('#new-import').click();
  await app.page.locator('#import-text').fill('A sentence that will be discarded.');
  await back(app);
  await expect(app.page.locator('#import')).toBeHidden();
  await expect(app.page.locator('#library')).toBeVisible();
  await app.page.locator('#new-import').click();
  await expect(app.page.locator('#import-text')).toHaveValue('');
});

test('フォルダの中で「戻る」→ 上の階層', async ({ app }) => {
  await app.page.locator('#new-folder').click();
  await app.page.locator('#rename-input').press('Enter');
  await app.page.locator('#items [data-open-folder]').click();
  await expect(app.page.locator('#folder-path')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#folder-path')).toBeHidden();
  expect(await app.listNames()).toContain('▸ 新しいフォルダ');
});

test('ボタンで閉じた画面の分は飛ばして、1回の「戻る」で一覧へ', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await app.page.locator('#settings-button').click();
  await expect(app.page.locator('#settings')).toBeHidden();
  await back(app);
  await expect(app.page.locator('#library')).toBeVisible();
  await back(app);
  await leftApp(app);
});

test('取り込んで本が開いたあとの「戻る」は一覧へ（取り込み画面には戻らない）', async ({ app }) => {
  await app.importNew('戻るの確認', 'A sentence for the back button test.');
  await back(app);
  await expect(app.page.locator('#library')).toBeVisible();
  await expect(app.page.locator('#import')).toBeHidden();
});

test('本の中から開いた取り込み設定で「戻る」→ 閉じて本へ。もう一度で一覧', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await expect(app.page.locator('#import')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#import')).toBeHidden();
  await expect(app.page.locator('#book')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#library')).toBeVisible();
});

test('再読み込みすると一覧から始まり、1回の「戻る」でアプリを出る（読み込み前の履歴は飛ばす）', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await app.reload();
  await expect(app.page.locator('#library')).toBeVisible();
  await back(app);
  await leftApp(app);
});
