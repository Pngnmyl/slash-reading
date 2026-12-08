// 同期のテスト：2台の端末（偽のGoogleドライブを共有）、ログイン、ログイン切れ、同じ端末のタブどうし
import { test, expect, EN, type App, type FakeDrive, type SLR } from './helpers';

/** 端末Aで本を取り込んで同期を始め、本がDriveに届くのを待つ。本のファイル名を返す */
async function setupA(a: App, drive: FakeDrive, name = '同期テスト') {
  await a.importNew(name, EN.join('\n'));
  await a.startSync();
  const file = 'b-' + (await a.bookId()) + '.json';
  await expect.poll(() => drive.read(file)?.lib.length).toBe(EN.length);
  return file;
}
/** Drive上の本の、i番目の文のブロック数 */
const driveBlocks = (drive: FakeDrive, file: string, i: number) => () => drive.read(file)?.lib[i].b.length;

test('2台の同期：一覧・本文・分割・展開が届き、Driveのファイルは一覧と本で1つずつ', async ({ app: a, device, drive }) => {
  const file = await setupA(a, drive);
  await a.expand(0);
  await a.split(0, 3);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
  await expect(a.page.locator('#sy')).toHaveText('同期：同期済み');

  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('同期テスト');
  await b.openBook('同期テスト');
  await expect.poll(() => b.state(0)).toMatchObject({ open: true, b: [[0, 3, 0], [3, 9, 1]] });
  await expect(b.page.locator('#list .sn')).toHaveCount(3);

  // Bの変更をAが受け取る（ふだんは20秒ごとの確認。ここではすぐに確認させる）
  await b.expand(2);
  await expect.poll(() => drive.read(file)?.lib[2].o).toBe(true);
  await a.poll();
  await expect.poll(async () => (await a.state(2))?.open).toBe(true);
  await expect(a.sentence(2)).toHaveClass(/\bopen\b/);

  // 何度操作しても、ファイルが増えない
  for (const w of [5, 7]) await a.split(0, w);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(4);
  expect(drive.names()).toEqual([file, 'index.json'].sort());
});

test('戻す：自分の分割だけを戻し、ほかの端末の分割は残す。同じ文がほかの端末で変わっていたら戻さない', async ({
  app: a,
  device,
  drive,
}) => {
  const file = await setupA(a, drive);
  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('同期テスト');
  await b.openBook('同期テスト');
  await expect.poll(() => b.run(S => S.st.S.length)).toBe(3);

  await a.expand(0);
  await a.split(0, 3); // Aの分割
  await b.expand(1);
  await b.split(1, 4); // Bの分割
  await expect.poll(driveBlocks(drive, file, 1)).toBe(2);
  await a.poll();
  await expect.poll(() => a.blocks(1)).toHaveLength(2);

  await a.page.locator('#un').click();
  expect(await a.blocks(0)).toHaveLength(1);
  expect(await a.blocks(1)).toHaveLength(2);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(1);
  await b.poll();
  await expect.poll(() => b.blocks(0)).toHaveLength(1);
  expect(await b.blocks(1)).toHaveLength(2);

  // Aが分割した文を、Bがさらに変える → Aでは戻せない
  await a.page.locator('#re').click();
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
  await b.poll();
  await expect.poll(() => b.blocks(0)).toHaveLength(2);
  await b.expand(0);
  await b.split(0, 6);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(3);
  await a.poll();
  await expect.poll(() => a.blocks(0)).toHaveLength(3);
  await a.page.locator('#un').click();
  await expect(a.page.locator('#ms')).toHaveText('ほかの端末で変更されたため、戻せませんでした');
  expect(await a.blocks(0)).toHaveLength(3);
  // 戻せなかった操作は「進む」に積まない
  await expect(a.page.locator('#re')).toBeDisabled();
});

test('一覧の変更（名前・削除）もほかの端末へ届き、削除した本のDriveファイルは片付ける', async ({
  app: a,
  device,
  drive,
}) => {
  const file = await setupA(a, drive, '消す本');
  await expect.poll(() => drive.names()).toContain(file);
  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('消す本');
  await b.openBook('消す本');

  await a.backToList();
  await a.row('消す本').locator('[data-x]').click();
  await a.row('消す本').locator('[data-x]').click();
  await expect.poll(() => drive.names()).not.toContain(file);
  await expect.poll(() => drive.read('index.json')?.books.find((x: { id: string }) => 'b-' + x.id + '.json' === file)?.del).toBe(true);

  // Bは開いていた本が削除されたことを知らせて、一覧へ戻る
  await b.poll();
  await expect(b.page.locator('#top')).toBeVisible();
  await expect(b.page.locator('#tnote')).toContainText('ほかの画面で削除されました');
  expect(await b.listNames()).not.toContain('消す本');
  // Bが削除済みの本を送り直して、ファイルを作り直すことはない
  await b.page.waitForTimeout(1500);
  expect(drive.names()).not.toContain(file);
});

test.describe('Driveのファイル', () => {
  test('同時に書き込んでもファイルは1つで、最後の内容が残る。消えたファイルには作り直して書く', async ({ app, drive }) => {
    await app.run(async S => {
      S.st.TK = 'token';
      S.st.TKX = Date.now() + 3600e3;
      const d = new S.fn.DDoc('b-x');
      (window as unknown as { __d: typeof d }).__d = d;
      await Promise.all([d.set({ a: 1 }), d.set({ a: 2 }), d.set({ a: 3 })]);
    });
    expect(drive.names()).toEqual(['b-x.json']);
    expect(drive.read('b-x.json')).toEqual({ a: 3 });
    drive.files.length = 0; // ほかの端末で消された（アプリはまだ古いファイルIDを覚えている）
    await app.run(async () => {
      await (window as unknown as { __d: InstanceType<SLR['fn']['DDoc']> }).__d.set({ a: 9 });
    });
    expect(drive.names()).toEqual(['b-x.json']);
    expect(drive.read('b-x.json')).toEqual({ a: 9 });
  });

  test('同じ名前のファイルが複数あれば、いちばん古いものを使う（どの端末も同じファイルを選ぶ）', async ({
    app,
    drive,
  }) => {
    drive.add('index.json', { books: [{ id: 'old', name: '古いほうの一覧', n: 0, cd: 1, ts: 1 }] });
    drive.add('index.json', { books: [{ id: 'new', name: '新しいほうの一覧', n: 0, cd: 1, ts: 1 }] });
    await app.startSync();
    await expect.poll(() => app.listNames()).toContain('古いほうの一覧');
    expect(await app.listNames()).not.toContain('新しいほうの一覧');
  });
});

test.describe('ログイン', () => {
  test('応答がないまま時間が過ぎると案内し、あとからログインが完了しても同期を始める', async ({ app }) => {
    await app.setLogin('hold');
    await app.run(S => (S.st.GTO = 400));
    await app.pressSync();
    await expect(app.page.locator('#top .sy')).toContainText('ログインの応答がありません');
    await app.releaseLogin();
    await expect.poll(() => app.run(S => S.st.SYNCON && S.st.IREADY)).toBe(true);
    await expect(app.page.locator('#top .sy')).toHaveText('同期：同期済み');
    await expect(app.page.locator('#sy-go2')).toHaveText('今すぐ同期');
  });

  test('同期ボタンを押し直すと新しいログイン窓を開き、打ち切った要求の内部の文言は表示しない', async ({ app }) => {
    await app.setLogin('hold');
    await app.pressSync();
    await app.pressSync();
    expect(await app.loginCalls()).toBe(2);
    await expect(app.page.locator('#top .sy')).not.toContainText('SUPERSEDED');
    await app.releaseLogin();
    await expect.poll(() => app.run(S => S.st.IREADY)).toBe(true);
  });

  test('ログイン窓を閉じたら、その旨を表示する', async ({ app }) => {
    await app.setLogin('closed');
    await app.pressSync();
    await expect(app.page.locator('#top .sy')).toContainText('ログインのウィンドウが閉じられました');
    expect(await app.run(S => S.st.SYNCON)).toBe(false);
  });

  test('ログイン切れ（401）：再ログインを案内し、画面を1回タップすると自動でログインし直して同期を再開する', async ({
    app,
    drive,
  }) => {
    await setupA(app, drive);
    drive.expired = true;
    await app.poll();
    await expect(app.page.locator('#sy')).toContainText('再ログインが必要です（画面を1回タップしてください）');
    drive.expired = false;
    const before = await app.loginCalls();
    await app.page.locator('#bt').click();
    await expect.poll(() => app.loginCalls()).toBe(before + 1);
    await expect(app.page.locator('#sy')).toHaveText('同期：同期済み');
  });

  test('前回同期していれば、開いたときに同期の再開を案内する（勝手にログイン窓は開かない）', async ({ app }) => {
    await app.startSync();
    await app.reload();
    await expect(app.page.locator('#sy-go2')).toHaveText('同期を再開する');
    await expect(app.page.locator('#top .sy')).toContainText('再ログインが必要です');
    expect(await app.loginCalls()).toBe(0);
    await app.startSync();
    await expect(app.page.locator('#top .sy')).toHaveText('同期：同期済み');
  });
});

test('アプリが裏に回ると、0.8秒待たずにすぐ送る', async ({ app, drive }) => {
  const file = await setupA(app, drive);
  await app.expand(0);
  await app.split(0, 3);
  expect(await app.run(S => S.st.pend !== null)).toBe(true);
  await app.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await app.run(S => S.st.pend)).toBeNull();
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
});

test('同じ端末のほかのタブの変更は、開いているタブにすぐ反映し、戻すのは自分の操作だけ', async ({ app }) => {
  await app.importNew('タブの本', EN.join('\n'));
  const tab = await app.newTab();
  await tab.openBook('タブの本');
  await app.expand(0);
  await app.split(0, 3);
  await expect.poll(() => tab.blocks(0)).toHaveLength(2);
  await expect(tab.sentence(0).locator('.blk')).toHaveCount(2);
  await tab.expand(1);
  await tab.split(1, 4);
  await expect.poll(() => app.blocks(1)).toHaveLength(2);
  await app.page.locator('#un').click();
  expect(await app.blocks(0)).toHaveLength(1);
  expect(await app.blocks(1)).toHaveLength(2);
  await expect.poll(() => tab.blocks(0)).toHaveLength(1);
  // 開き直しても両方のタブの変更が残る
  await app.reload();
  await app.openBook('タブの本');
  expect(await app.blocks(0)).toHaveLength(1);
  expect(await app.blocks(1)).toHaveLength(2);
});

// ---- 見つかっている不具合（直したら test.fail を外す） ----

test('本の中身がまだDriveに届いていないうちに、ほかの端末でその本を開いても、空の本で上書きしない', async ({
  app: a,
  device,
  drive,
}) => {
  // 不具合：Bは空の本を新しい時刻で送ってしまい、Aは次の確認でそれを採用して、文がすべて消える
  test.fail();
  drive.failWrites = name => name.startsWith('b-'); // Aの本の送信が失敗する（通信が切れた、大きすぎる など）
  await a.importNew('届いていない本', EN.join('\n'));
  await a.startSync();
  await expect(a.page.locator('#sy')).toContainText('同期エラー');
  drive.failWrites = undefined;
  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('届いていない本');
  await b.openBook('届いていない本');
  await b.page.waitForTimeout(1500);
  await a.poll();
  await a.page.waitForTimeout(1500);
  expect(await a.run(S => S.st.S.length)).toBe(EN.length);
});

test('同期ボタンを押しても、ほかの端末での一覧の変更（削除など）を取りこぼさない', async ({ app: a, device, drive }) => {
  // 不具合：Bは一覧を読むのと同時に自分の古い一覧を送るため、通信が遅いとDrive上のAの変更（削除の印）が消える。
  // Aは自分の一覧が変わらないので送り直さず、Bは自分が書いた版なので読み直さない。そのままBには届かない
  test.fail();
  await a.startSync();
  await a.page.locator('#nf').click();
  await a.page.locator('#rn').fill('消すフォルダ');
  await a.page.locator('#rn').press('Enter');
  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('▸ 消すフォルダ');
  // AとBの一覧をそろえておく
  for (let i = 0; i < 2; i++) {
    await a.poll();
    await a.page.waitForTimeout(400);
    await b.poll();
    await b.page.waitForTimeout(400);
  }
  const deleted = () => drive.read('index.json')?.books.find((x: { name: string }) => x.name === '消すフォルダ')?.del;
  await a.row('消すフォルダ').locator('[data-x]').click();
  await a.row('消すフォルダ').locator('[data-x]').click();
  await expect.poll(deleted).toBe(true);
  // 通信が少し遅いときに、Bで同期ボタンを押す
  drive.readDelay = 300;
  await b.pressSync();
  await b.page.waitForTimeout(1000);
  drive.readDelay = 0;
  for (let i = 0; i < 3; i++) {
    await a.poll();
    await a.page.waitForTimeout(500);
    await b.poll();
    await b.page.waitForTimeout(500);
  }
  expect(deleted()).toBe(true);
  expect(await b.listNames()).not.toContain('▸ 消すフォルダ');
});
