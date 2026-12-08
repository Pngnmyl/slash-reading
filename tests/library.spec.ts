// リーディングリスト一覧のテスト：フォルダ、名前変更、移動、削除、並び順、ほかのタブとの合わせ込み
import { test, expect, type App } from './helpers';

const SAMPLE = 'サンプル（英文3文）';

/** 一覧の内容を直接置いて、開き直す */
async function seed(app: App, idx: object[]) {
  await app.page.evaluate(idx => localStorage.setItem('slr-idx', JSON.stringify(idx)), idx);
  await app.reload();
}
/** 名前の欄 */
const nameBox = (app: App) => app.page.locator('#rename-input');

test('新しいフォルダ：名前の入力になり、Enterで保存。名前変更は Escape で取り消せる', async ({ app }) => {
  await app.page.locator('#new-folder').click();
  await expect(nameBox(app)).toBeFocused();
  await expect(nameBox(app)).toHaveValue('新しいフォルダ');
  await nameBox(app).fill('単語');
  await nameBox(app).press('Enter');
  expect(await app.listNames()).toContain('▸ 単語');
  await app.row('単語').getByRole('button', { name: '名前変更' }).click();
  await nameBox(app).fill('別の名前');
  await nameBox(app).press('Escape');
  expect(await app.listNames()).toContain('▸ 単語');
  // 保存ボタンでも保存できる。空の名前は保存しない
  await app.row(SAMPLE).getByRole('button', { name: '名前変更' }).click();
  await nameBox(app).fill('   ');
  await app.page.locator('#items [data-save-name]').click();
  expect(await app.listNames()).toContain(SAMPLE);
});

test('フォルダへ移動し、フォルダの中で開ける。取り込んだ本はいまのフォルダに入る', async ({ app }) => {
  await app.page.locator('#new-folder').click();
  await nameBox(app).fill('第1部');
  await nameBox(app).press('Enter');
  await app.row(SAMPLE).getByRole('button', { name: '移動' }).click();
  await app.page.locator('#move-target').selectOption({ label: '第1部' });
  await app.page.locator('#items [data-move-to]').click();
  expect(await app.listNames()).toEqual(['▸ 第1部']);
  await expect(app.row('第1部')).toContainText('1件');
  await app.page.locator('#items [data-open-folder]').click();
  await expect(app.page.locator('#folder-path')).toBeVisible();
  await expect(app.page.locator('#folder-name')).toHaveText('第1部');
  expect(await app.listNames()).toEqual([SAMPLE]);
  await app.importNew('中の本', 'A sentence inside the folder.');
  await app.backToList();
  await expect(app.page.locator('#folder-name')).toHaveText('第1部');
  expect((await app.listNames()).sort()).toEqual(['中の本', SAMPLE].sort());
  await app.page.locator('#folder-up').click();
  await expect(app.page.locator('#folder-path')).toBeHidden();
  await expect(app.row('第1部')).toContainText('2件');
});

test('フォルダは、自分の中や子孫のフォルダへは移動できない', async ({ app }) => {
  await seed(app, [
    { id: 'A', name: 'A', k: 'f', cd: 1, ts: 1 },
    { id: 'B', name: 'B', k: 'f', p: 'A', cd: 2, ts: 1 },
    { id: 'C', name: 'C', k: 'f', cd: 3, ts: 1 },
  ]);
  await app.row('A').getByRole('button', { name: '移動' }).click();
  await expect(app.page.locator('#move-target option')).toHaveText(['ルート', 'C']);
});

test('削除は2回押して確定。フォルダは中身ごと削除する', async ({ app }) => {
  const del = (name: string) => app.row(name).locator('[data-delete]');
  await del(SAMPLE).click();
  await expect(del(SAMPLE)).toHaveText('本当に削除');
  await del(SAMPLE).click();
  expect(await app.listNames()).toEqual([]);
  expect(await app.page.evaluate(() => localStorage.getItem('slr-b-sample'))).toBeNull();

  await app.page.locator('#new-folder').click();
  await nameBox(app).press('Enter');
  await app.page.locator('#items [data-open-folder]').click();
  await app.importNew('消える本', 'This book will be deleted.');
  const id = await app.bookId();
  await app.backToList();
  await app.page.locator('#folder-up').click();
  await del('新しいフォルダ').click();
  await expect(del('新しいフォルダ')).toHaveText('中身ごと削除？');
  await del('新しいフォルダ').click();
  expect(await app.listNames()).toEqual([]);
  expect(await app.page.evaluate(id => localStorage.getItem('slr-b-' + id), id)).toBeNull();
  // 削除の印は残る（ほかの端末に削除を伝えるため）
  expect(await app.run(S => S.st.items.filter(b => b.del).length)).toBe(3);
});

test('並び順：最後に読んだ順・作った順・名前順・手動。並び順はフォルダごとに保存する', async ({ app }) => {
  await seed(app, [
    { id: 'a', name: 'Banana', cd: 1, rd: 30, ts: 1 },
    { id: 'b', name: 'Apple', cd: 2, rd: 10, ts: 1 },
    { id: 'c', name: 'Cherry', cd: 3, rd: 20, ts: 1 },
  ]);
  expect(await app.listNames()).toEqual(['Banana', 'Cherry', 'Apple']);
  const so = app.page.locator('#sort-mode');
  await so.selectOption('date');
  expect(await app.listNames()).toEqual(['Cherry', 'Apple', 'Banana']);
  await so.selectOption('name');
  expect(await app.listNames()).toEqual(['Apple', 'Banana', 'Cherry']);
  await app.reload();
  await expect(so).toHaveValue('name');
  expect(await app.listNames()).toEqual(['Apple', 'Banana', 'Cherry']);
  await so.selectOption('manual');
  expect(await app.listNames()).toEqual(['Banana', 'Apple', 'Cherry']);
  await app.page.locator('#manual-sort').click();
  await app.page.locator('#items [data-move-down="a"]').click();
  expect(await app.listNames()).toEqual(['Apple', 'Banana', 'Cherry']);
  await app.page.locator('#items [data-move-up="c"]').click();
  expect(await app.listNames()).toEqual(['Apple', 'Cherry', 'Banana']);
  await app.page.locator('#manual-sort').click();
  await app.reload();
  expect(await app.listNames()).toEqual(['Apple', 'Cherry', 'Banana']);
  // 最後に読んだ順：開いた本が先頭に来る
  await so.selectOption('read');
  await app.openBook('Apple');
  await app.backToList();
  expect((await app.listNames())[0]).toBe('Apple');
});

test.describe('ほかのタブとの合わせ込み', () => {
  test('ほかのタブで作ったフォルダは、開いている一覧にもすぐ現れる', async ({ app }) => {
    const tab = await app.newTab();
    await tab.page.locator('#new-folder').click();
    await tab.page.locator('#rename-input').fill('タブ2のフォルダ');
    await tab.page.locator('#rename-input').press('Enter');
    await expect(app.page.locator('#items')).toContainText('タブ2のフォルダ');
  });

  test('名前の入力中にほかのタブで変更があっても、入力は消えず、保存すると両方が残る', async ({ app }) => {
    const tab = await app.newTab();
    await app.row(SAMPLE).getByRole('button', { name: '名前変更' }).click();
    await nameBox(app).fill('入力中の名前');
    await tab.page.locator('#new-folder').click();
    await tab.page.locator('#rename-input').press('Enter');
    await app.page.waitForTimeout(300);
    await expect(nameBox(app)).toHaveValue('入力中の名前');
    await expect(nameBox(app)).toBeFocused();
    await nameBox(app).press('Enter');
    expect((await app.listNames()).sort()).toEqual(['▸ 新しいフォルダ', '入力中の名前'].sort());
  });

  test('開いていた本がほかのタブで削除されると、知らせて一覧へ戻る', async ({ app }) => {
    const tab = await app.newTab();
    await app.openBook(SAMPLE);
    await tab.row(SAMPLE).locator('[data-delete]').click();
    await tab.row(SAMPLE).locator('[data-delete]').click();
    await expect(app.page.locator('#library')).toBeVisible();
    await expect(app.page.locator('#library-note')).toContainText('ほかの画面で削除されました');
    expect(await app.listNames()).toEqual([]);
  });
});
