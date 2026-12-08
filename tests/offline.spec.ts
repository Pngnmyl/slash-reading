// オフラインのテスト：サービスワーカーがアプリのファイルを保存し、通信できなくても開ける
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from './helpers';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
/** sw.js の FILES（オフライン用に保存するファイル） */
const FILES = [
  ...readFileSync(ROOT + 'sw.js', 'utf8')
    .match(/const FILES = \[([^\]]*)\]/)![1]
    .matchAll(/'([^']*)'/g),
].map(m => m[1]);

test('sw.js の保存リストに、アプリのファイルがすべて入っていて、どれも実在する', () => {
  const js = readdirSync(ROOT + 'js')
    .filter(f => f.endsWith('.js') && f !== 'types.js')
    .map(f => 'js/' + f);
  expect(js.length).toBeGreaterThan(0);
  for (const f of [...js, 'index.html', 'css/style.css', 'manifest.webmanifest']) expect(FILES).toContain(f);
  for (const f of FILES) if (f !== './') expect(existsSync(ROOT + f), f).toBe(true);
});

test.describe('サービスワーカーあり', () => {
  test.use({ serviceWorkers: 'allow' });

  test('1回開いたあとは、通信できなくても開いて使える', async ({ app, context }) => {
    await app.page.evaluate(() => navigator.serviceWorker.ready);
    // 保存が終わるのを待つ
    await expect
      .poll(() =>
        app.page.evaluate(async () => {
          const c = await caches.open((await caches.keys())[0]);
          return (await c.keys()).length;
        }),
      )
      .toBe(FILES.length);
    await context.setOffline(true);
    await app.reload();
    await app.importNew('オフラインで作った本', 'This list was made while offline.');
    await app.expand(0);
    await app.split(0, 3);
    expect(await app.blocks(0)).toHaveLength(2);
    await context.setOffline(false);
  });
});
