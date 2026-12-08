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
  await expect(app.page.locator('#top')).toBeVisible();
  await back(app);
  await leftApp(app);
});

test('設定を開いて「戻る」→ 設定だけ閉じる。もう一度「戻る」→ 一覧', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#st').click();
  await expect(app.page.locator('#pn')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#pn')).toBeHidden();
  await expect(app.page.locator('#app')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#top')).toBeVisible();
});

test('取り込み画面で「戻る」→ 閉じて一覧。読み込み途中の内容は残らない', async ({ app }) => {
  await app.page.locator('#new').click();
  await app.page.locator('#im-t').fill('A sentence that will be discarded.');
  await back(app);
  await expect(app.page.locator('#im')).toBeHidden();
  await expect(app.page.locator('#top')).toBeVisible();
  await app.page.locator('#new').click();
  await expect(app.page.locator('#im-t')).toHaveValue('');
});

test('フォルダの中で「戻る」→ 上の階層', async ({ app }) => {
  await app.page.locator('#nf').click();
  await app.page.locator('#rn').press('Enter');
  await app.page.locator('#tl [data-f]').click();
  await expect(app.page.locator('#crumb')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#crumb')).toBeHidden();
  expect(await app.listNames()).toContain('▸ 新しいフォルダ');
});

test('ボタンで閉じた画面の分は飛ばして、1回の「戻る」で一覧へ', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#st').click();
  await app.page.locator('#st').click();
  await expect(app.page.locator('#pn')).toBeHidden();
  await back(app);
  await expect(app.page.locator('#top')).toBeVisible();
  await back(app);
  await leftApp(app);
});

test('取り込んで本が開いたあとの「戻る」は一覧へ（取り込み画面には戻らない）', async ({ app }) => {
  await app.importNew('戻るの確認', 'A sentence for the back button test.');
  await back(app);
  await expect(app.page.locator('#top')).toBeVisible();
  await expect(app.page.locator('#im')).toBeHidden();
});

test('本の中から開いた取り込み設定で「戻る」→ 閉じて本へ。もう一度で一覧', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#st').click();
  await app.page.locator('#im-open').click();
  await expect(app.page.locator('#im')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#im')).toBeHidden();
  await expect(app.page.locator('#app')).toBeVisible();
  await back(app);
  await expect(app.page.locator('#top')).toBeVisible();
});

test('再読み込みすると一覧から始まり、1回の「戻る」でアプリを出る（読み込み前の履歴は飛ばす）', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#st').click();
  await app.reload();
  await expect(app.page.locator('#top')).toBeVisible();
  await back(app);
  await leftApp(app);
});
