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

test('2台の同期：一覧・本文・分割・展開が届き、Driveのファイルは一覧と本で1つずつ', async ({
  app: a,
  device,
  drive,
}) => {
  const file = await setupA(a, drive);
  await a.expand(0);
  await a.split(0, 3);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
  await expect(a.page.locator('#settings-sync-status')).toHaveText('同期：同期済み');

  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('同期テスト');
  await b.openBook('同期テスト');
  await expect
    .poll(() => b.state(0))
    .toMatchObject({
      open: true,
      b: [
        [0, 3, 0],
        [3, 9, 1],
      ],
    });
  await expect(b.page.locator('#sentences .sentence')).toHaveCount(3);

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
  await expect.poll(() => b.run(S => S.st.sentences.length)).toBe(3);

  await a.expand(0);
  await a.split(0, 3); // Aの分割
  await b.expand(1);
  await b.split(1, 4); // Bの分割
  await expect.poll(driveBlocks(drive, file, 1)).toBe(2);
  await a.poll();
  await expect.poll(() => a.blocks(1)).toHaveLength(2);

  await a.page.locator('#undo').click();
  expect(await a.blocks(0)).toHaveLength(1);
  expect(await a.blocks(1)).toHaveLength(2);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(1);
  await b.poll();
  await expect.poll(() => b.blocks(0)).toHaveLength(1);
  expect(await b.blocks(1)).toHaveLength(2);

  // Aが分割した文を、Bがさらに変える → Aでは戻せない
  await a.page.locator('#redo').click();
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
  await b.poll();
  await expect.poll(() => b.blocks(0)).toHaveLength(2);
  await b.expand(0);
  await b.split(0, 6);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(3);
  await a.poll();
  await expect.poll(() => a.blocks(0)).toHaveLength(3);
  await a.page.locator('#undo').click();
  await expect(a.page.locator('#book-message')).toHaveText('ほかの端末で変更されたため、戻せませんでした');
  expect(await a.blocks(0)).toHaveLength(3);
  // 戻せなかった操作は「進む」に積まない
  await expect(a.page.locator('#redo')).toBeDisabled();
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
  await a.row('消す本').locator('[data-delete]').click();
  await a.row('消す本').locator('[data-delete]').click();
  await expect.poll(() => drive.names()).not.toContain(file);
  await expect
    .poll(() => drive.read('index.json')?.books.find((x: { id: string }) => 'b-' + x.id + '.json' === file)?.del)
    .toBe(true);

  // Bは開いていた本が削除されたことを知らせて、一覧へ戻る
  await b.poll();
  await expect(b.page.locator('#library')).toBeVisible();
  await expect(b.page.locator('#library-note')).toContainText('ほかの画面で削除されました');
  expect(await b.listNames()).not.toContain('消す本');
  // Bが削除済みの本を送り直して、ファイルを作り直すことはない
  await b.page.waitForTimeout(1500);
  expect(drive.names()).not.toContain(file);
});

test.describe('Driveのファイル', () => {
  test('同時に書き込んでもファイルは1つで、最後の内容が残る。消えたファイルには作り直して書く', async ({
    app,
    drive,
  }) => {
    await app.run(async S => {
      S.st.token = 'token';
      S.st.tokenExpiry = Date.now() + 3600e3;
      const d = new S.fn.DriveDoc('b-x');
      (window as unknown as { __d: typeof d }).__d = d;
      await Promise.all([d.set({ a: 1 }), d.set({ a: 2 }), d.set({ a: 3 })]);
    });
    expect(drive.names()).toEqual(['b-x.json']);
    expect(drive.read('b-x.json')).toEqual({ a: 3 });
    drive.files.length = 0; // ほかの端末で消された（アプリはまだ古いファイルIDを覚えている）
    await app.run(async () => {
      await (window as unknown as { __d: InstanceType<SLR['fn']['DriveDoc']> }).__d.set({ a: 9 });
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
    await app.run(S => (S.st.loginTimeout = 400));
    await app.pressSync();
    await expect(app.page.locator('#library .sync-status')).toContainText('ログインの応答がありません');
    await app.releaseLogin();
    await expect.poll(() => app.run(S => S.st.syncOn && S.st.itemsReady)).toBe(true);
    await expect(app.page.locator('#library .sync-status')).toHaveText('同期：同期済み');
    await expect(app.page.locator('#library-sync-button')).toHaveText('今すぐ同期');
  });

  test('同期ボタンを押し直すと新しいログイン窓を開き、打ち切った要求の内部の文言は表示しない', async ({ app }) => {
    await app.setLogin('hold');
    await app.pressSync();
    await app.pressSync();
    expect(await app.loginCalls()).toBe(2);
    await expect(app.page.locator('#library .sync-status')).not.toContainText('SUPERSEDED');
    await app.releaseLogin();
    await expect.poll(() => app.run(S => S.st.itemsReady)).toBe(true);
  });

  test('ログイン窓を閉じたら、その旨を表示する', async ({ app }) => {
    await app.setLogin('closed');
    await app.pressSync();
    await expect(app.page.locator('#library .sync-status')).toContainText('ログインのウィンドウが閉じられました');
    expect(await app.run(S => S.st.syncOn)).toBe(false);
  });

  test('ログイン切れ（401）：再ログインを案内し、画面を1回タップすると自動でログインし直して同期を再開する', async ({
    app,
    drive,
  }) => {
    await setupA(app, drive);
    drive.expired = true;
    await app.poll();
    await expect(app.page.locator('#settings-sync-status')).toContainText(
      '再ログインが必要です（画面を1回タップしてください）',
    );
    drive.expired = false;
    const before = await app.loginCalls();
    await app.page.locator('#book-title').click();
    await expect.poll(() => app.loginCalls()).toBe(before + 1);
    await expect(app.page.locator('#settings-sync-status')).toHaveText('同期：同期済み');
  });

  test('ログインの期限内に開き直したら、ログインし直さずにそのまま同期を再開する（ほかのタブも同じ）', async ({
    app,
  }) => {
    await app.startSync();
    const calls = await app.loginCalls();
    await app.reload();
    await expect(app.page.locator('#library .sync-status')).toHaveText('同期：同期済み');
    await expect(app.page.locator('#library-sync-button')).toHaveText('今すぐ同期');
    expect(await app.loginCalls()).toBe(0); // 開き直したページでは、ログイン窓を1回も開いていない
    expect(calls).toBe(1);
    const tab = await app.newTab();
    await expect(tab.page.locator('#library .sync-status')).toHaveText('同期：同期済み');
    expect(await tab.loginCalls()).toBe(0);
  });

  test('ログインの期限を過ぎてから開いたら、同期の再開を案内する（勝手にログイン窓は開かない）', async ({ app }) => {
    await app.startSync();
    // 保存したログインの期限を、過ぎたことにする
    await app.page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('slr-token')!);
      localStorage.setItem('slr-token', JSON.stringify({ ...saved, e: Date.now() - 1000 }));
    });
    await app.reload();
    await expect(app.page.locator('#library-sync-button')).toHaveText('同期を再開する');
    await expect(app.page.locator('#library .sync-status')).toContainText('再ログインが必要です');
    expect(await app.loginCalls()).toBe(0);
    await app.startSync();
    await expect(app.page.locator('#library .sync-status')).toHaveText('同期：同期済み');
  });

  test('ログインが無効になったら（401）、保存したログインも消す（開き直しても使わない）', async ({ app, drive }) => {
    await setupA(app, drive);
    expect(await app.page.evaluate(() => localStorage.getItem('slr-token'))).not.toBeNull();
    drive.expired = true;
    await app.poll();
    await expect(app.page.locator('#settings-sync-status')).toContainText('再ログインが必要です');
    expect(await app.page.evaluate(() => localStorage.getItem('slr-token'))).toBeNull();
    drive.expired = false;
    await app.reload();
    await expect(app.page.locator('#library-sync-button')).toHaveText('同期を再開する');
  });

  test('期限が近づいたら（残り10分未満）、画面を押したついでにログインを延ばす。余裕があれば何もしない', async ({
    app,
    drive,
  }) => {
    await setupA(app, drive);
    const before = await app.loginCalls();
    // 余裕があるうちは、押してもログイン窓を開かない
    await app.page.locator('#book-message').click({ force: true });
    await app.page.waitForTimeout(200);
    expect(await app.loginCalls()).toBe(before);
    // 残り5分にする
    await app.run(S => {
      S.st.tokenExpiry = Date.now() + 5 * 60 * 1000;
    });
    await app.page.locator('#book-message').click({ force: true });
    await expect.poll(() => app.loginCalls()).toBe(before + 1);
    // 新しいログイン（約1時間）を使い、保存もし直す。同期は止まらない
    await expect.poll(() => app.run(S => S.st.tokenExpiry - Date.now())).toBeGreaterThan(50 * 60 * 1000);
    expect(await app.page.evaluate(() => JSON.parse(localStorage.getItem('slr-token')!).t)).toBe(`token-${before + 1}`);
    await expect(app.page.locator('#settings-sync-status')).toHaveText('同期：同期済み');
  });

  test('ほかのタブでログインし直したら、このタブも同じログインを使い、止まっていた同期を再開する', async ({ app }) => {
    await app.startSync();
    const tab = await app.newTab();
    await expect(tab.page.locator('#library .sync-status')).toHaveText('同期：同期済み');
    // このタブだけ、ログインが切れたことにする（同期は止まっている）
    await app.run(S => {
      S.st.tokenExpiry = Date.now() - 1000;
    });
    // ほかのタブでログインし直す
    await tab.run(S => {
      S.st.tokenExpiry = Date.now() + 5 * 60 * 1000;
    });
    await tab.page.locator('h1').click();
    await expect.poll(() => tab.run(S => S.st.tokenExpiry - Date.now())).toBeGreaterThan(50 * 60 * 1000);
    const renewed = await tab.run(S => S.st.token);
    await expect.poll(() => app.run(S => S.st.token)).toBe(renewed);
    expect(await app.run(S => S.st.tokenExpiry - Date.now())).toBeGreaterThan(50 * 60 * 1000);
    expect(await app.loginCalls()).toBe(1); // このタブではログイン窓を開いていない（最初の1回だけ）
  });

  test('期限前の延長でログイン窓を閉じられても、まだ使えるので案内は出さず、しばらくは自動で開かない', async ({
    app,
    drive,
  }) => {
    await setupA(app, drive);
    await app.run(S => {
      S.st.tokenExpiry = Date.now() + 5 * 60 * 1000;
    });
    await app.setLogin('closed');
    const before = await app.loginCalls();
    await app.page.locator('#book-message').click({ force: true });
    await expect.poll(() => app.loginCalls()).toBe(before + 1);
    await app.page.waitForTimeout(200);
    await expect(app.page.locator('#settings-sync-status')).toHaveText('同期：同期済み');
    // 押すたびに窓が出ないよう、しばらくは開かない
    await app.page.locator('#book-message').click({ force: true });
    await app.page.waitForTimeout(200);
    expect(await app.loginCalls()).toBe(before + 1);
  });
});

test('アプリが裏に回ると、0.8秒待たずにすぐ送る', async ({ app, drive }) => {
  const file = await setupA(app, drive);
  await app.expand(0);
  await app.split(0, 3);
  expect(await app.run(S => S.st.pushTimer !== null)).toBe(true);
  await app.page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await app.run(S => S.st.pushTimer)).toBeNull();
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
});

test('同じ端末のほかのタブの変更は、開いているタブにすぐ反映し、戻すのは自分の操作だけ', async ({ app }) => {
  await app.importNew('タブの本', EN.join('\n'));
  const tab = await app.newTab();
  await tab.openBook('タブの本');
  await app.expand(0);
  await app.split(0, 3);
  await expect.poll(() => tab.blocks(0)).toHaveLength(2);
  await expect(tab.sentence(0).locator('.block')).toHaveCount(2);
  await tab.expand(1);
  await tab.split(1, 4);
  await expect.poll(() => app.blocks(1)).toHaveLength(2);
  await app.page.locator('#undo').click();
  expect(await app.blocks(0)).toHaveLength(1);
  expect(await app.blocks(1)).toHaveLength(2);
  await expect.poll(() => tab.blocks(0)).toHaveLength(1);
  // 開き直しても両方のタブの変更が残る
  await app.reload();
  await app.openBook('タブの本');
  expect(await app.blocks(0)).toHaveLength(1);
  expect(await app.blocks(1)).toHaveLength(2);
});

// ---- 同期先の内容が、ほかの端末によって消えたり古くなったりしたとき ----

test('本の中身がまだ届いていないうちにほかの端末で開いても、空の本で上書きせず、届くのを待つ', async ({
  app: a,
  device,
  drive,
}) => {
  drive.failWrites = name => name.startsWith('b-'); // Aの本の送信が失敗する（通信が切れた、大きすぎる など）
  await a.importNew('届いていない本', EN.join('\n'));
  await a.startSync();
  await expect(a.page.locator('#settings-sync-status')).toContainText('同期エラー');
  const file = 'b-' + (await a.bookId()) + '.json';
  drive.failWrites = undefined;
  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('届いていない本');
  await b.openBook('届いていない本');
  await expect(b.page.locator('#settings-sync-status')).toContainText('まだ届いていません');
  await b.page.waitForTimeout(1200);
  await b.backToList();
  await b.openBook('届いていない本');
  await b.page.waitForTimeout(1200);
  expect(drive.read(file)).toBeNull();
  await a.poll();
  await a.page.waitForTimeout(1200);
  expect(await a.run(S => S.st.sentences.length)).toBe(EN.length);
  // Aで同期し直すと中身が届き、Bにも表示される
  await a.pressSync();
  await expect.poll(() => drive.read(file)?.lib.length).toBe(EN.length);
  await b.poll();
  await expect.poll(() => b.run(S => S.st.sentences.length)).toBe(EN.length);
  await expect(b.page.locator('#sentences .sentence')).toHaveCount(EN.length);
});

test('同期先に空の本が置かれても（古い版のアプリなど）、採用せず、この端末の中身で直す', async ({ app, drive }) => {
  const file = await setupA(app, drive);
  const old = drive.read(file);
  drive.write(file, { ...old, lu: Date.now() + 1000, lib: [] });
  await app.poll();
  await expect.poll(() => drive.read(file)?.lib.length).toBe(EN.length);
  expect(await app.run(S => S.st.sentences.length)).toBe(EN.length);
});

test('同期ボタンを押しても、ほかの端末での一覧の変更（削除など）を取りこぼさない', async ({
  app: a,
  device,
  drive,
}) => {
  await a.startSync();
  await a.page.locator('#new-folder').click();
  await a.page.locator('#rename-input').fill('消すフォルダ');
  await a.page.locator('#rename-input').press('Enter');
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
  await a.row('消すフォルダ').locator('[data-delete]').click();
  await a.row('消すフォルダ').locator('[data-delete]').click();
  await expect.poll(deleted).toBe(true);
  // 通信が少し遅いときに、Bで同期ボタンを押す
  drive.readDelay = 300;
  await b.pressSync();
  await expect.poll(() => b.listNames()).not.toContain('▸ 消すフォルダ');
  drive.readDelay = 0;
  expect(deleted()).toBe(true);
});

test('ほかの端末が古い一覧で上書きしても、この端末の変更を送り直す', async ({ app, drive }) => {
  await app.startSync();
  await app.page.locator('#new-folder').click();
  await app.page.locator('#rename-input').fill('残るフォルダ');
  await app.page.locator('#rename-input').press('Enter');
  await expect.poll(() => JSON.stringify(drive.read('index.json'))).toContain('残るフォルダ');
  const before = drive.read('index.json');
  await app.row('残るフォルダ').locator('[data-delete]').click();
  await app.row('残るフォルダ').locator('[data-delete]').click();
  const deleted = () => drive.read('index.json')?.books.find((x: { name: string }) => x.name === '残るフォルダ')?.del;
  await expect.poll(deleted).toBe(true);
  drive.write('index.json', before); // 古い一覧で上書きされた
  await app.poll();
  await expect.poll(deleted).toBe(true);
});

test('ほかの端末が古い本の内容で上書きしても、この端末の新しい分割を送り直す', async ({ app, drive }) => {
  const file = await setupA(app, drive);
  const before = drive.read(file);
  await app.expand(0);
  await app.split(0, 3);
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
  drive.write(file, before); // 古い内容で上書きされた
  await app.poll();
  await expect.poll(driveBlocks(drive, file, 0)).toBe(2);
  expect(await app.blocks(0)).toHaveLength(2);
});

test('同期がそろったあとは、確認のたびに送り合わない（削除のあとも）', async ({ app: a, device, drive }) => {
  const file = await setupA(a, drive, '消す本');
  const b = await device();
  await b.startSync();
  await expect.poll(() => b.listNames()).toContain('消す本');
  await b.openBook('消す本');
  await a.backToList();
  await a.row('消す本').locator('[data-delete]').click();
  await a.row('消す本').locator('[data-delete]').click();
  await expect.poll(() => drive.names()).not.toContain(file);
  const round = async () => {
    await a.poll();
    await a.page.waitForTimeout(1000);
    await b.poll();
    await b.page.waitForTimeout(1000);
  };
  for (let i = 0; i < 3; i++) await round();
  await expect(b.page.locator('#library')).toBeVisible();
  const n = drive.writes();
  for (let i = 0; i < 3; i++) await round();
  expect(drive.writes() - n).toBe(0);
  expect(drive.names()).not.toContain(file);
});
