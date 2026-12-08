// テストの共通部品
// ・偽のGoogle（ログイン部品、ドライブ、スプレッドシート）：本物の通信はせず、ここで応答を作る
// ・アプリを操作する道具（App）：取り込み、分割、ドラッグ、同期の開始など
// ・見張り：ページのエラーとCSP違反があれば、テストを失敗にする
import { test as base, expect, type BrowserContext, type Page, type Route } from '@playwright/test';

/** アプリの内部（localhost で開いたときだけ window.SLR にある） */
export type SLR = NonNullable<Window['SLR']>;

/** 偽のログイン部品の状態（ページの中にある） */
interface FakeGis {
  /** ok：すぐログインできる / hold：応答しない（release で完了させる） / closed：ログイン窓が閉じられる */
  mode: 'ok' | 'hold' | 'closed';
  /** ログイン窓を開いた回数 */
  calls: number;
  /** 応答を保留しているログイン要求 */
  held: GisTokenClientConfig[];
}
declare global {
  interface Window {
    __gis?: FakeGis;
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
};
const authorized = (route: Route) => /^Bearer \S+/.test(route.request().headers()['authorization'] ?? '');
const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });

interface DriveFile {
  id: string;
  name: string;
  ver: number;
  content: string | null;
  created: number;
}

/** 偽のGoogleドライブ（アプリ専用領域）。複数の端末で共有して、端末間の同期を試す */
export class FakeDrive {
  files: DriveFile[] = [];
  /** true のあいだ、すべての要求に 401（ログイン切れ）を返す */
  expired = false;
  /** 受けた要求（例：'PATCH /upload/drive/v3/files/d1'） */
  log: string[] = [];
  /** true を返したファイルへの書き込みは、失敗（500）にする */
  failWrites?: (name: string) => boolean;
  /** 読み取り（GET）の応答を、この時間（ミリ秒）だけ遅らせる（通信の遅れを再現する） */
  readDelay = 0;
  private seq = 0;

  async attach(ctx: BrowserContext) {
    await ctx.route('https://www.googleapis.com/**', route => this.handle(route));
  }
  /** ファイル名の一覧（並べ替え済み） */
  names() {
    return this.files.map(f => f.name).sort();
  }
  /** ファイルの中身（JSON）。なければ null。同じ名前が複数あれば、いちばん古いもの */
  read<T = any>(name: string): T | null {
    const f = this.oldest(name);
    return f && f.content ? JSON.parse(f.content) : null;
  }
  /** ファイルの中身を書き換える（ほかの端末が書いたものとして。版も新しくなる） */
  write(name: string, data: unknown) {
    const f = this.oldest(name);
    if (!f) throw new Error('no file: ' + name);
    f.content = JSON.stringify(data);
    f.ver++;
  }
  /** 書き込み（PATCH）の回数 */
  writes() {
    return this.log.filter(l => l.startsWith('PATCH')).length;
  }
  /** ファイルを追加する（アプリを通さずに、ほかの端末が作ったものとして置く） */
  add(name: string, data: unknown) {
    const f = this.create(name);
    f.content = JSON.stringify(data);
    return f;
  }
  private create(name: string): DriveFile {
    const f = { id: 'd' + ++this.seq, name, ver: 1, content: null, created: this.seq };
    this.files.push(f);
    return f;
  }
  private oldest(name: string) {
    return this.files.filter(f => f.name === name).sort((a, b) => a.created - b.created)[0];
  }
  private async handle(route: Route) {
    const req = route.request(),
      url = new URL(req.url()),
      m = req.method(),
      p = url.pathname;
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    this.log.push(m + ' ' + p);
    if (m === 'GET' && this.readDelay) await new Promise(r => setTimeout(r, this.readDelay));
    if (this.expired || !authorized(route)) return json(route, { error: { code: 401 } }, 401);
    if (m === 'GET' && p === '/drive/v3/files') {
      const name = /name='([^']*)'/.exec(url.searchParams.get('q') ?? '')?.[1],
        n = Number(url.searchParams.get('pageSize') || 100),
        order = url.searchParams.get('orderBy');
      // 並び順の指定がなければ、本物と同じく順番は決まっていない（ここでは新しい順で返す）
      const files = this.files
        .filter(f => f.name === name)
        .sort((a, b) => (order === 'createdTime' ? a.created - b.created : b.created - a.created))
        .slice(0, n)
        .map(f => ({ id: f.id, createdTime: new Date(1e12 + f.created).toISOString() }));
      return json(route, { files });
    }
    if (m === 'POST' && p === '/drive/v3/files') {
      const f = this.create(JSON.parse(req.postData() ?? '{}').name);
      return json(route, { id: f.id });
    }
    let mm = /^\/upload\/drive\/v3\/files\/([\w-]+)$/.exec(p);
    if (m === 'PATCH' && mm) {
      const f = this.files.find(x => x.id === mm![1]);
      if (!f) return json(route, {}, 404);
      if (this.failWrites?.(f.name)) return json(route, { error: { code: 500 } }, 500);
      f.content = req.postData();
      f.ver++;
      return json(route, { id: f.id, version: String(f.ver) });
    }
    mm = /^\/drive\/v3\/files\/([\w-]+)$/.exec(p);
    const f = mm && this.files.find(x => x.id === mm![1]);
    if (mm && !f) return json(route, {}, 404);
    if (f && m === 'DELETE') {
      this.files.splice(this.files.indexOf(f), 1);
      return route.fulfill({ status: 204, headers: CORS });
    }
    if (f && m === 'GET')
      return url.searchParams.get('alt') === 'media'
        ? route.fulfill({
            status: 200,
            headers: { ...CORS, 'content-type': 'application/json' },
            body: f.content ?? 'null',
          })
        : json(route, { version: String(f.ver) });
    return json(route, {}, 404);
  }
}

export interface FakeSheet {
  sheetId: number;
  title: string;
  values: unknown[][];
}

/** 偽のGoogleスプレッドシート */
export class FakeSheets {
  books = new Map<string, { title: string; sheets: FakeSheet[] }>();
  /** true のあいだ、401（ログイン切れ）を返す */
  expired = false;
  /** 応答までの待ち時間（ミリ秒） */
  delay = 0;
  /** 値を要求されたシートの範囲（例："'Bob''s sheet'"） */
  ranges: string[] = [];

  add(id: string, title: string, sheets: FakeSheet[]) {
    this.books.set(id, { title, sheets });
  }
  async attach(ctx: BrowserContext) {
    await ctx.route('https://sheets.googleapis.com/**', route => this.handle(route));
  }
  private async handle(route: Route) {
    const req = route.request(),
      p = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (this.delay) await new Promise(r => setTimeout(r, this.delay));
    if (this.expired || !authorized(route)) return json(route, { error: { code: 401, message: 'expired' } }, 401);
    const mm = /^\/v4\/spreadsheets\/([\w-]+)(?:\/values\/(.+))?$/.exec(p),
      book = mm && this.books.get(mm[1]);
    if (!mm || !book) return json(route, { error: { code: 404, message: 'not found' } }, 404);
    if (!mm[2])
      return json(route, {
        properties: { title: book.title },
        sheets: book.sheets.map(s => ({ properties: { sheetId: s.sheetId, title: s.title } })),
      });
    const range = decodeURIComponent(mm[2]);
    this.ranges.push(range);
    const title = /^'(.*)'$/.exec(range)?.[1].replace(/''/g, "'") ?? range,
      sheet = book.sheets.find(s => s.title === title);
    if (!sheet) return json(route, { error: { code: 400, message: 'bad range' } }, 400);
    return json(route, { range, majorDimension: 'ROWS', values: sheet.values });
  }
}

/** ページに入れる偽のログイン部品（本物の https://accounts.google.com/gsi/client の代わり） */
function fakeGis() {
  const g: FakeGis = { mode: 'ok', calls: 0, held: [] };
  window.__gis = g;
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient: c => ({
          requestAccessToken() {
            g.calls++;
            if (g.mode === 'ok') setTimeout(() => c.callback({ access_token: 'token-' + g.calls, expires_in: 3600 }));
            else if (g.mode === 'closed') setTimeout(() => c.error_callback?.({ type: 'popup_closed' }));
            else g.held.push(c);
          },
        }),
      },
    },
  };
}

/** CSP違反を、コンソールに書き出す（テスト側で数える） */
function reportCsp() {
  addEventListener('securitypolicyviolation', e =>
    console.error('CSP違反: ' + e.violatedDirective + ' ' + e.blockedURI),
  );
}

/** アプリを開いた1つの画面（タブ） */
export class App {
  readonly errors: string[] = [];
  readonly csp: string[] = [];

  constructor(readonly page: Page) {
    page.on('pageerror', e => this.errors.push(e.message));
    page.on('console', m => {
      if (m.text().startsWith('CSP違反')) this.csp.push(m.text());
    });
  }

  /**
   * ページの中で f を実行し、結果を返す。f にはアプリの内部（S.st：状態、S.f：関数）が渡る。
   * f はページの中で動くので、外の変数は使えない（必要な値は a で渡す）
   */
  run<R, A = undefined>(f: (S: SLR, a: A) => R, a?: A): Promise<Awaited<R>> {
    return this.page.evaluate(
      `(${f.toString()})(window.SLR, ${a === undefined ? 'undefined' : JSON.stringify(a)})`,
    ) as Promise<Awaited<R>>;
  }

  async goto() {
    await this.page.goto('/');
    await expect(this.page.locator('#library')).toBeVisible();
  }
  async reload() {
    await this.page.reload();
    await expect(this.page.locator('#library')).toBeVisible();
  }

  // ---- 一覧 ----
  /** 一覧に見えている項目の名前（フォルダは先頭に ▸ が付く） */
  listNames() {
    return this.page.locator('#items .item-open b').allTextContents();
  }
  /** 一覧の項目の行（名前で探す） */
  row(name: string) {
    return this.page.locator('#items .item-row').filter({ has: this.page.locator('.item-open b', { hasText: name }) });
  }
  async openBook(name: string) {
    await this.page.locator('#items button[data-open-book]', { hasText: name }).click();
    await expect(this.page.locator('#book')).toBeVisible();
  }
  async backToList() {
    await this.page.locator('#toolbar-list').click();
    await expect(this.page.locator('#library')).toBeVisible();
  }
  /** 開いている本のID */
  bookId() {
    return this.run(S => S.st.curBook);
  }

  // ---- 取り込み ----
  /** 新しいリーディングリストを、貼り付けた文から作って開く */
  async importNew(name: string, text: string, opts: { header?: boolean } = {}) {
    await this.page.locator('#new-import').click();
    await this.page.locator('#import-name').fill(name);
    await this.page.locator('#import-text').fill(text);
    if (opts.header !== undefined) await this.page.locator('#import-header').setChecked(opts.header);
    await this.page.locator('#import-read').click();
    await this.page.locator('#import-apply').click();
    await expect(this.page.locator('#book')).toBeVisible();
    await expect(this.page.locator('#book-title')).toHaveText(name);
  }

  // ---- 本の画面 ----
  /** i 番目の文 */
  sentence(i: number) {
    return this.page.locator('#sentences .sentence').nth(i);
  }
  /** i 番目の文の、k 番目のブロック */
  block(i: number, k: number) {
    return this.sentence(i).locator(`.block[data-block="${k}"]`);
  }
  /** 文の状態（英文、ブロック、展開）。その文がまだなければ null */
  state(i: number) {
    return this.run((S, i) => {
      const x = S.st.sentences[i];
      return x ? { t: x.text, b: x.blocks.map(b => [b.s, b.e, b.d]), open: x.open } : null;
    }, i);
  }
  /** ブロックを [開始, 終了, 深さ] の並びで返す（その文がまだなければ空） */
  async blocks(i: number) {
    return (await this.state(i))?.b ?? [];
  }
  async expand(i: number) {
    if (!(await this.state(i))?.open) await this.sentence(i).locator('.toggle').click();
    await expect(this.sentence(i)).toHaveClass(/\bopen\b/);
  }
  /** i 番目の文を、w 番目の単語の前で分割する（単語をタップ） */
  async split(i: number, w: number) {
    await this.sentence(i).locator(`.block .word[data-word="${w}"]`).click();
  }
  /** ブロックをマウスでドラッグする（dx：右が正。左へ動かすと浅く、右へ動かすと深くなる） */
  async drag(i: number, k: number, dx: number, dy = 0) {
    const box = (await this.block(i, k).boundingBox())!;
    const x = box.x + Math.min(10, box.width / 2),
      y = box.y + box.height / 2,
      mouse = this.page.mouse;
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
    await mouse.move(x + dx, y + dy, { steps: 4 });
    await mouse.up();
  }
  /** k 番目のブロックを、直前のブロックに重ねて再結合する */
  async merge(i: number, k: number) {
    const from = (await this.block(i, k).boundingBox())!,
      to = (await this.block(i, k - 1).boundingBox())!;
    const x = from.x + Math.min(10, from.width / 2),
      y = from.y + from.height / 2,
      mouse = this.page.mouse;
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x, y - 8, { steps: 3 });
    await mouse.move(to.x + Math.min(10, to.width / 2), to.y + to.height / 2, { steps: 6 });
    await mouse.up();
  }

  // ---- 同期 ----
  /** 偽のログイン部品の振る舞いを変える */
  setLogin(mode: FakeGis['mode']) {
    return this.page.evaluate(m => (window.__gis!.mode = m), mode);
  }
  /** ログイン窓を開いた回数 */
  loginCalls() {
    return this.page.evaluate(() => window.__gis!.calls);
  }
  /** 保留しているログイン要求を、最新のものから完了させる */
  releaseLogin() {
    return this.page.evaluate(() => {
      const c = window.__gis!.held.pop();
      c?.callback({ access_token: 'late-token', expires_in: 3600 });
    });
  }
  /** 同期ボタン（一覧、または設定の中）を押す */
  async pressSync() {
    if (await this.page.locator('#library').isVisible()) {
      await this.page.locator('#library-sync-button').click();
    } else {
      await this.page.locator('#settings-button').click();
      await this.page.locator('#settings-sync-button').click();
      await this.page.locator('#settings-button').click();
    }
  }
  /** ログインして同期を始め、一覧（と開いている本）の最初の読み込みを待つ */
  async startSync() {
    await this.pressSync();
    await expect.poll(() => this.run(S => S.st.itemsReady && (!S.st.curBook || S.st.bookReady))).toBe(true);
  }
  /** ほかの端末の変更を取りに行く（ふだんは20秒ごと、または画面を開き直したときに、自動で行うもの） */
  async poll() {
    await this.run(S => S.fn.pollers.slice().forEach(f => f()));
  }
  /** 同期の表示（「同期済み」など） */
  syncText() {
    return this.page.locator('.sync-status').first().textContent();
  }

  /** 同じ端末に、もう1つタブを開く */
  async newTab() {
    const app = new App(await this.page.context().newPage());
    this.tabs.push(app);
    await app.goto();
    return app;
  }
  readonly tabs: App[] = [];
}

type Fixtures = {
  /** 偽のGoogleドライブ（そのテストの中のすべての端末で共通） */
  drive: FakeDrive;
  /** 偽のGoogleスプレッドシート */
  sheets: FakeSheets;
  /** 新しい端末（ブラウザの文脈）でアプリを開く。2台の同期の試験に使う */
  device: (opts?: { open?: boolean }) => Promise<App>;
  /** 1台目の端末で開いたアプリ */
  app: App;
  /** true なら、CSP違反があっても失敗にしない（わざと違反を起こすテスト用） */
  allowCsp: boolean;
};

export const test = base.extend<Fixtures>({
  allowCsp: [false, { option: true }],
  drive: async ({}, use) => {
    await use(new FakeDrive());
  },
  sheets: async ({}, use) => {
    await use(new FakeSheets());
  },
  device: async ({ browser, context, drive, sheets, allowCsp, baseURL, locale, serviceWorkers, viewport }, use) => {
    const apps: App[] = [],
      made: BrowserContext[] = [];
    const setup = async (ctx: BrowserContext) => {
      await ctx.route('https://accounts.google.com/**', r => r.abort());
      await ctx.route('https://www.oxfordlearnersdictionaries.com/**', r => r.fulfill({ body: 'dictionary' }));
      await drive.attach(ctx);
      await sheets.attach(ctx);
      await ctx.addInitScript(fakeGis);
      await ctx.addInitScript(reportCsp);
    };
    await use(async ({ open = true } = {}) => {
      // 1台目は Playwright が用意した文脈（失敗時の記録が残る）、2台目からは新しく作る
      let ctx = context;
      if (apps.length) {
        ctx = await browser.newContext({ baseURL, locale, serviceWorkers, viewport });
        made.push(ctx);
      }
      await setup(ctx);
      const app = new App(apps.length ? await ctx.newPage() : (context.pages()[0] ?? (await ctx.newPage())));
      apps.push(app);
      if (open) await app.goto();
      return app;
    });
    for (const a of apps.flatMap(a => [a, ...a.tabs])) {
      expect(a.errors, 'ページでエラーが起きていない').toEqual([]);
      if (!allowCsp) expect(a.csp, 'CSP違反がない').toEqual([]);
    }
    for (const c of made) await c.close();
  },
  app: async ({ device }, use) => {
    await use(await device());
  },
});

export { expect };

/** よく使う英文 */
export const EN = [
  'The quick brown fox jumps over the lazy dog.',
  'She sells sea shells by the sea shore every morning.',
  'Reading long sentences becomes easier when you split them.',
];
