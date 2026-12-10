// 本の画面のテスト：展開、分割、ドラッグ、再結合、戻す・進む、ページめくり、検索、設定、表示の安全性
import { test, expect, EN } from './helpers';

const SAMPLE = 'サンプル（英文3文）';

test('初めて開くとサンプルがあり、開くと3文が折りたたまれて並ぶ', async ({ app }) => {
  expect(await app.listNames()).toEqual([SAMPLE]);
  await app.openBook(SAMPLE);
  await expect(app.page.locator('#sentences .sentence')).toHaveCount(3);
  await expect(app.page.locator('#sentences .sentence.open')).toHaveCount(0);
  await expect(app.sentence(0).locator('.flat')).toHaveText(
    'I think that he will come to the party tomorrow if the weather is fine.',
  );
});

test('⊕で展開、⊖で折りたたむ（読み上げ名も切り替わる）', async ({ app }) => {
  await app.openBook(SAMPLE);
  const tg = app.sentence(1).locator('.toggle');
  await expect(tg).toHaveAttribute('aria-label', '展開する');
  await tg.click();
  await expect(app.sentence(1)).toHaveClass(/\bopen\b/);
  await expect(app.sentence(1).locator('.toggle')).toHaveAttribute('aria-label', '折りたたむ');
  await expect(app.sentence(1).locator('.block')).toHaveCount(1);
  await app.sentence(1).locator('.toggle').click();
  await expect(app.sentence(1)).not.toHaveClass(/\bopen\b/);
  // 最後に展開した文に印が付く（ほかの文からは外れる）
  await app.expand(2);
  await app.expand(0);
  await expect(app.page.locator('#sentences .sentence.last-read')).toHaveCount(1);
  await expect(app.sentence(0)).toHaveClass(/\blast\b/);
});

test.describe('分割・ドラッグ・再結合', () => {
  test.beforeEach(async ({ app }) => {
    await app.importNew('分割の練習', EN.join('\n'));
    await app.expand(0);
  });

  test('単語をタップすると、その前で分割し、後ろは1段深くなる', async ({ app }) => {
    // 「The quick brown | fox jumps | over the lazy dog.」
    await app.split(0, 3);
    expect(await app.blocks(0)).toEqual([
      [0, 3, 0],
      [3, 9, 1],
    ]);
    await app.split(0, 5);
    expect(await app.blocks(0)).toEqual([
      [0, 3, 0],
      [3, 5, 1],
      [5, 9, 2],
    ]);
    await expect(app.sentence(0).locator('.block')).toHaveCount(3);
    await expect(app.block(0, 2)).toHaveAttribute('data-depth', '2');
    await expect(app.block(0, 2)).toHaveText('over the lazy dog.');
    // ブロックの先頭の単語をタップしても、何も変わらない
    await app.split(0, 5);
    expect(await app.blocks(0)).toHaveLength(3);
    // 1文の変更でも、ほかの文はそのまま
    expect(await app.blocks(1)).toEqual([[0, 10, 0]]);
  });

  test('ドラッグ：左へ動かすと浅く、右へ動かすと深くなる（直前より2段以上は深くならない）', async ({ app }) => {
    await app.split(0, 3);
    await app.split(0, 5);
    // 1段分（30px以上60px未満）動かす
    await app.drag(0, 2, -40);
    expect(await app.blocks(0)).toEqual([
      [0, 3, 0],
      [3, 5, 1],
      [5, 9, 1],
    ]);
    await app.drag(0, 2, 40);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2]);
    await app.drag(0, 2, 40);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2]);
    // 子のブロックも一緒に浅くなる
    await app.drag(0, 1, -40);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 0, 1]);
    // 少し動かしただけでは変わらない
    await app.drag(0, 2, 10);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 0, 1]);
  });

  test('ドラッグ：大きく動かすと、動かした分だけ何段でも続けて変わる（30pxごとに1段）', async ({ app }) => {
    await app.split(0, 3);
    await app.split(0, 5);
    await app.split(0, 7);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 3]);
    // 3段分左へ：いちばん浅い段まで一度に
    await app.drag(0, 3, -100);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 0]);
    // 3段分右へ：直前（2段）の1段下まで一度に
    await app.drag(0, 3, 100);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 3]);
    // 行き過ぎても、動ける段まで動く（浅い側は0段、深い側は直前の1段下まで）
    await app.drag(0, 3, -300);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 0]);
    await app.drag(0, 3, 300);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 3]);
    // 子のブロックも、同じ段数だけ一緒に動く
    await app.drag(0, 2, -70);
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 0, 1]);
    // 1回の操作なので、1回の「戻す」で元に戻る
    await app.page.locator('#undo').click();
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 3]);
  });

  test('ドラッグ中は、離したら何段動くかを表示する', async ({ app }) => {
    await app.split(0, 3);
    await app.split(0, 5);
    await app.split(0, 7);
    const box = (await app.block(0, 3).boundingBox())!,
      x = box.x + 10,
      y = box.y + box.height / 2,
      mouse = app.page.mouse;
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x - 40, y, { steps: 4 });
    await expect(app.block(0, 3)).toHaveAttribute('data-hint', '下へ');
    await mouse.move(x - 70, y, { steps: 4 });
    await expect(app.block(0, 3)).toHaveAttribute('data-hint', '下へ（2段）');
    await mouse.move(x - 200, y, { steps: 4 });
    await expect(app.block(0, 3)).toHaveAttribute('data-hint', '下へ（3段）');
    // 戻すと表示も戻る
    await mouse.move(x - 5, y, { steps: 4 });
    await expect(app.block(0, 3)).not.toHaveAttribute('data-hint');
    await mouse.up();
    expect((await app.blocks(0)).map(b => b[2])).toEqual([0, 1, 2, 3]);
  });

  test('直前のブロックに重ねると、再結合する', async ({ app }) => {
    await app.split(0, 3);
    await app.split(0, 5);
    await app.merge(0, 2);
    expect(await app.blocks(0)).toEqual([
      [0, 3, 0],
      [3, 9, 1],
    ]);
    await app.merge(0, 1);
    expect(await app.blocks(0)).toEqual([[0, 9, 0]]);
  });

  test('戻す・進む（ボタンと Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y）', async ({ app }) => {
    const un = app.page.locator('#undo'),
      re = app.page.locator('#redo');
    await expect(un).toBeDisabled();
    await app.split(0, 3);
    await app.split(0, 5);
    await expect(un).toBeEnabled();
    await un.click();
    expect(await app.blocks(0)).toHaveLength(2);
    await app.page.keyboard.press('Control+z');
    expect(await app.blocks(0)).toHaveLength(1);
    await expect(un).toBeDisabled();
    await expect(re).toBeEnabled();
    await app.page.keyboard.press('Control+Shift+z');
    expect(await app.blocks(0)).toHaveLength(2);
    await app.page.keyboard.press('Control+y');
    expect(await app.blocks(0)).toHaveLength(3);
    await expect(re).toBeDisabled();
    // 新しい操作をすると、進む履歴は消える
    await un.click();
    await app.split(0, 7);
    await expect(re).toBeDisabled();
  });

  test('折りたたんだ文の操作を戻すと、展開して見せる', async ({ app }) => {
    await app.split(0, 3);
    await app.sentence(0).locator('.toggle').click();
    await expect(app.sentence(0)).not.toHaveClass(/\bopen\b/);
    await app.page.locator('#undo').click();
    await expect(app.sentence(0)).toHaveClass(/\bopen\b/);
    expect(await app.blocks(0)).toEqual([[0, 9, 0]]);
  });

  test('分割は保存され、再読み込みしても残る', async ({ app }) => {
    await app.split(0, 3);
    await app.drag(0, 1, -60);
    await app.reload();
    await app.openBook('分割の練習');
    expect(await app.state(0)).toMatchObject({
      open: true,
      b: [
        [0, 3, 0],
        [3, 9, 0],
      ],
    });
  });
});

test('一覧画面で Ctrl+Z を押しても、エラーにならない', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.expand(0);
  await app.split(0, 3);
  await app.backToList();
  await app.page.keyboard.press('Control+z');
  await expect(app.page.locator('#library')).toBeVisible();
});

test('名前の入力中は、Ctrl+Z をアプリが横取りしない', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.expand(0);
  await app.split(0, 3);
  await app.page.locator('#settings-button').click();
  await app.page.locator('#open-import-settings').click();
  await app.page.locator('#import-name').fill('新しい名前');
  await app.page.locator('#import-name').press('Control+z');
  expect(await app.run(S => S.st.undoStack.length)).toBe(1);
});

test('ページめくり：▶で和訳の列、最後はメモ、「元の英文に戻る」で英文。戻す操作をすると英文の表示に戻る', async ({
  app,
}) => {
  await app.openBook(SAMPLE);
  await app.expand(0);
  await app.split(0, 3);
  await app.sentence(0).locator('.page-button[data-step="1"]').click();
  await expect(app.sentence(0).locator('.column-heading')).toContainText('和訳');
  await expect(app.sentence(0).locator('.column-text')).toHaveText(
    '彼は、天気がよければ明日パーティーに来ると思います。',
  );
  // 和訳の次は、最後尾のメモのカード
  await app.sentence(0).locator('.page-button[data-step="1"]').click();
  await expect(app.sentence(0).locator('.column-heading')).toContainText('メモ');
  // 最後のカードでは ▶ は押せず、フォーカスは ◀ に移る
  await expect(app.sentence(0).locator('.page-button[data-step="1"]')).toBeDisabled();
  await expect(app.sentence(0).locator('.page-button[data-step="-1"]')).toBeFocused();
  await app.sentence(0).locator('.back-to-english').click();
  await expect(app.sentence(0).locator('.block')).toHaveCount(2);
  // 和訳の表示中に「戻す」と、英文の表示に切り替わる
  await app.sentence(0).locator('.page-button[data-step="1"]').click();
  await app.page.locator('#undo').click();
  await expect(app.sentence(0).locator('.block')).toHaveCount(1);
});

test('検索モード：単語が辞書へのリンクになり、タップしても分割しない', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#find').click();
  await expect(app.page.locator('#find')).toHaveAttribute('aria-pressed', 'true');
  await expect(app.page.locator('#book-message')).toHaveText('単語をタップすると、辞書で検索します');
  const link = app.sentence(0).locator('a.word').last();
  await expect(link).toHaveAttribute('href', 'https://www.oxfordlearnersdictionaries.com/search/english/?q=fine');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  // 展開した文の単語をタップ：辞書が別のタブで開き、分割はせず、検索モードは終わる
  await app.expand(0);
  const [popup] = await Promise.all([
    app.page.waitForEvent('popup'),
    app.sentence(0).locator('.block a.word[data-word="3"]').click(),
  ]);
  expect(popup.url()).toContain('?q=he');
  await popup.close();
  await expect(app.page.locator('#find')).toHaveAttribute('aria-pressed', 'false');
  expect(await app.blocks(0)).toHaveLength(1);
});

test('設定は再読み込みしても残り、壊れた値は範囲内に直す', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await expect(app.page.locator('#settings')).toBeVisible();
  await app.page.locator('#setting-sound').uncheck();
  await app.page.locator('#setting-effect').uncheck();
  await app.page.locator('#setting-indent').fill('36');
  await app.page.locator('#setting-font-size').fill('22');
  const css = () =>
    app.page.evaluate(() => {
      const s = document.documentElement.style;
      return [s.getPropertyValue('--indent'), s.getPropertyValue('--font-size')];
    });
  expect(await css()).toEqual(['36px', '22px']);
  await app.reload();
  expect(await css()).toEqual(['36px', '22px']);
  await expect(app.page.locator('#setting-sound')).not.toBeChecked();
  await expect(app.page.locator('#setting-effect')).not.toBeChecked();
  await expect(app.page.locator('#setting-indent')).toHaveValue('36');
  // 壊れた値
  await app.page.evaluate(() => localStorage.setItem('slr-opt', JSON.stringify({ ind: 999, fs: 'abc', snd: 0 })));
  await app.reload();
  expect(await css()).toEqual(['48px', '18px']);
  await expect(app.page.locator('#setting-sound')).toBeChecked();
});

test('設定の外を押すと、設定が閉じる', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.page.locator('#settings-button').click();
  await expect(app.page.locator('#settings')).toBeVisible();
  await expect(app.page.locator('#settings-button')).toHaveAttribute('aria-expanded', 'true');
  await app.page.locator('#book-title').click();
  await expect(app.page.locator('#settings')).toBeHidden();
  await expect(app.page.locator('#settings-button')).toHaveAttribute('aria-expanded', 'false');
});

test('分割の効果：切った位置に赤い線が一瞬出て、新しいブロックが動きで現れる。オフにすると出ない', async ({ app }) => {
  await app.openBook(SAMPLE);
  await app.expand(0);
  // 線は0.5秒で消えるので、出た瞬間の形を記録する
  await app.page.evaluate(() => {
    const w = window as unknown as { __cut: string[] };
    w.__cut = [];
    new MutationObserver(list => {
      for (const m of list)
        for (const n of m.addedNodes)
          if (n instanceof HTMLElement && n.tagName === 'I') {
            const st = getComputedStyle(n);
            w.__cut.push(n.className + ' ' + st.position + ' ' + st.width);
          }
    }).observe(document.body, { childList: true });
  });
  const cuts = () => app.page.evaluate(() => (window as unknown as { __cut: string[] }).__cut);
  await app.split(0, 3);
  expect(await cuts()).toEqual(['cut-line fixed 3px']);
  await expect(app.block(0, 1)).toHaveClass(/\bappearing\b/);
  await app.page.locator('#settings-button').click();
  await app.page.locator('#setting-effect').uncheck();
  await app.page.locator('#settings-button').click();
  await app.split(0, 6);
  expect(await cuts()).toHaveLength(1);
});

test('効果音：分割は紙を切る音、展開・折りたたみはページをめくる音。オフにすると鳴らない', async ({ device }) => {
  const app = await device({ open: false });
  // 音を出す部品を、鳴った音を記録するだけのものに置き換える。
  // 音の長さ（秒）と、帯域フィルターの周波数が上がるか下がるかで、どの音かを見分ける
  await app.page.addInitScript(() => {
    type Param = { value: number; from?: number; to?: number; setValueAtTime(v: number): void };
    const w = window as unknown as { __sounds: string[]; AudioContext: unknown };
    w.__sounds = [];
    let seconds = 0;
    const filters: { type: string; frequency: Param }[] = [];
    const param = (): Param =>
      ({
        value: 0,
        setValueAtTime(v: number) {
          this.from = v;
        },
        exponentialRampToValueAtTime(v: number) {
          (this as Param).to = v;
        },
        linearRampToValueAtTime() {},
      }) as Param;
    const node = () => ({ connect: (n: unknown) => n });
    w.AudioContext = class {
      state = 'running';
      currentTime = 0;
      sampleRate = 8000;
      destination = {};
      resume = () => Promise.resolve();
      createBuffer = (_c: number, n: number, rate: number) => {
        seconds = Math.round((n / rate) * 100) / 100;
        return { getChannelData: () => new Float32Array(Math.floor(n)) };
      };
      createBufferSource = () => ({
        ...node(),
        buffer: null,
        start: () => {
          const band = filters.filter(f => f.type === 'bandpass').pop()!.frequency;
          w.__sounds.push(seconds + 's ' + (band.to! > band.from! ? '上がる' : '下がる'));
        },
      });
      createBiquadFilter = () => {
        const f = { ...node(), type: '', Q: param(), frequency: param() };
        filters.push(f);
        return f;
      };
      createGain = () => ({ ...node(), gain: param() });
    };
  });
  await app.goto();
  const sounds = () => app.page.evaluate(() => (window as unknown as { __sounds: string[] }).__sounds);
  const CUT = '0.14s 下がる',
    OPEN = '0.26s 上がる',
    CLOSE = '0.26s 下がる';
  await app.openBook(SAMPLE);
  await app.expand(0);
  await app.split(0, 3);
  await app.sentence(0).locator('.toggle').click();
  await expect.poll(sounds).toEqual([OPEN, CUT, CLOSE]);
  // ページめくりのボタン（和訳の表示）や、元に戻す操作で開いたときは鳴らさない
  await app.expand(1);
  await app.sentence(1).locator('.page-button[data-step="1"]').click();
  await app.page.locator('#undo').click();
  await expect.poll(sounds).toEqual([OPEN, CUT, CLOSE, OPEN]);
  await app.page.locator('#settings-button').click();
  await app.page.locator('#setting-sound').uncheck();
  await app.page.locator('#settings-button').click();
  await app.expand(2);
  await app.split(2, 3);
  expect(await app.blocks(2)).toHaveLength(2);
  expect(await sounds()).toHaveLength(4);
});

test('展開・折りたたみの音は、分割の音と同じくらいの大きさで鳴る', async ({ app }) => {
  // 実際に音を作って（録音用の再生部品で）大きさを測る。
  // 大きさ：50ミリ秒ずつの区切りのうち、いちばん大きい区切りの実効値。音はでたらめな雑音から作るので、20回の平均で比べる
  const loudness = await app.page.evaluate(async () => {
    const rate = 44100,
      fn = window.SLR!.fn;
    const measure = async (play: (ac: AudioContext) => void) => {
      let sum = 0;
      for (let n = 0; n < 20; n++) {
        const ac = new OfflineAudioContext(1, rate * 0.5, rate);
        play(ac as unknown as AudioContext);
        const d = (await ac.startRendering()).getChannelData(0),
          W = Math.floor(rate * 0.05);
        let best = 0;
        for (let s = 0; s + W <= d.length; s += Math.floor(W / 4)) {
          let e = 0;
          for (let i = s; i < s + W; i++) e += d[i] * d[i];
          best = Math.max(best, Math.sqrt(e / W));
        }
        sum += best;
      }
      return sum / 20;
    };
    return {
      cut: await measure(ac => fn.cutSound(ac)),
      open: await measure(ac => fn.pageTurnSound(ac, true)),
      close: await measure(ac => fn.pageTurnSound(ac, false)),
    };
  });
  for (const page of [loudness.open, loudness.close]) {
    expect(page / loudness.cut).toBeGreaterThan(0.8);
    expect(page / loudness.cut).toBeLessThan(1.25);
  }
});

test('分割の音は毎回同じ大きさ：鳴り始めが遅れても、雑音が毎回でも、大きさが変わらない', async ({ app }) => {
  // 音声処理が音を拾うまでの遅れ（0〜20ミリ秒。スマホでは十数ミリ秒になることがある）を、録音の中でわざと作る
  const result = await app.page.evaluate(async () => {
    const fn = window.SLR!.fn,
      rate = 48000;
    /** 分割の音を録音して、いちばん大きい50ミリ秒の大きさ（dB）を返す。delayMs：鳴り始めの遅れ */
    async function loudness(delayMs: number) {
      const ac = new OfflineAudioContext(1, rate * 0.4, rate),
        original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode) {
        return original.call(this, delayMs / 1000);
      } as typeof original;
      try {
        fn.cutSound(ac as unknown as AudioContext);
      } finally {
        AudioBufferSourceNode.prototype.start = original;
      }
      const d = (await ac.startRendering()).getChannelData(0),
        W = Math.floor(rate * 0.05);
      let best = 0;
      for (let s = 0; s + W <= d.length; s += 240) {
        let e = 0;
        for (let i = s; i < s + W; i++) e += d[i] * d[i];
        best = Math.max(best, Math.sqrt(e / W));
      }
      return 20 * Math.log10(best);
    }
    const levels: number[] = [];
    for (const delay of [0, 5, 10, 20]) for (let k = 0; k < 5; k++) levels.push(await loudness(delay));
    return { min: Math.min(...levels), max: Math.max(...levels) };
  });
  // いちばん小さいときと大きいときの差が 0.5dB 未満（聞き分けられない差）
  expect(result.max - result.min).toBeLessThan(0.5);
});

test('英文・訳・見出し・名前に入ったタグは、文字のまま表示され、実行されない', async ({ app }) => {
  const evil = '<img src=x onerror="window.__xss=1">';
  await app.page.evaluate(evil => {
    localStorage.setItem('slr-idx', JSON.stringify([{ id: 'x', name: 'Book ' + evil, n: 1, cd: 1, ts: 1 }]));
    localStorage.setItem(
      'slr-b-x',
      JSON.stringify({
        CFG: { en: 0, id: 1, idx: [1], idxHead: [evil], disp: [0], head: [evil] },
        LU: 1,
        LS: 0,
        LT: 0,
        S: [{ t: 'Hello ' + evil + ' & more', id: evil, x: [evil], b: [], u: 0, v: 0, open: false }],
      }),
    );
  }, evil);
  await app.reload();
  await expect(app.page.locator('#items .item-open b')).toHaveText('Book ' + evil);
  await app.openBook('Book');
  await expect(app.sentence(0).locator('.flat')).toHaveText('Hello ' + evil + ' & more');
  await expect(app.sentence(0).locator('.sentence-index')).toHaveText(evil);
  await expect(app.sentence(0).locator('.sentence-index')).toHaveAttribute('data-names', evil);
  await app.expand(0);
  await app.sentence(0).locator('.page-button[data-step="1"]').click();
  await expect(app.sentence(0).locator('.column-text')).toHaveText(evil);
  await expect(app.sentence(0).locator('.column-heading')).toContainText(evil);
  await app.page.locator('#find').click();
  await app.page.waitForTimeout(300);
  expect(await app.page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(app.page.locator('#sentences img')).toHaveCount(0);
});

test.describe('インデックスの列名', () => {
  /** インデックスの付いた本を置いて開く（index は文ごとのインデックス、names は列名） */
  async function openIndexed(app: import('./helpers').App, names: string[] | null) {
    await app.page.evaluate(names => {
      const sep = '\u001f';
      localStorage.setItem('slr-idx', JSON.stringify([{ id: 'ix', name: '索引つき', n: 2, cd: 1, ts: 1 }]));
      localStorage.setItem(
        'slr-b-ix',
        JSON.stringify({
          CFG: names
            ? { en: 2, id: 0, idx: [0, 1], idxHead: names, disp: [], head: [] }
            : { en: 1, id: 0, disp: [], head: [] },
          LU: 1,
          LS: 0,
          LT: 0,
          S: [
            {
              t: 'The first sentence is here.',
              id: names ? '2' + sep + '15' : '7',
              x: [],
              b: [],
              u: 0,
              v: 0,
              open: false,
            },
            { t: 'No index on this one.', id: '', x: [], b: [], u: 0, v: 0, open: false },
          ],
        }),
      );
    }, names);
    await app.reload();
    await app.openBook('索引つき');
  }
  /** 列名のポップが出ているか（CSSの ::after で出すので、計算された表示で調べる） */
  const popup = (app: import('./helpers').App) =>
    app
      .sentence(0)
      .locator('.sentence-index')
      .evaluate(e => {
        const st = getComputedStyle(e, '::after');
        return st.display === 'none' ? null : st.content;
      });

  test('マウスを乗せると列名が出て、離すと消える', async ({ app }) => {
    await openIndexed(app, ['章', '番号']);
    await expect(app.sentence(0).locator('.sentence-index')).toHaveText('2 - 15');
    expect(await popup(app)).toBeNull();
    await app.sentence(0).locator('.sentence-index').hover();
    expect(await popup(app)).toBe('"章 - 番号"');
    await app.page.locator('#book-title').hover();
    expect(await popup(app)).toBeNull();
  });

  test.describe('スマホ（タッチ）', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } });

    test('タップすると列名が出て、もう一度タップするか、ほかを押すと消える', async ({ app }) => {
      await openIndexed(app, ['章', '番号']);
      const index = app.sentence(0).locator('.sentence-index');
      await index.tap();
      expect(await popup(app)).toBe('"章 - 番号"');
      await index.tap();
      expect(await popup(app)).toBeNull();
      await index.tap();
      await app.page.locator('#book-title').tap();
      expect(await popup(app)).toBeNull();
      // インデックスを押しても、文は展開しない・分割しない
      expect(await app.state(0)).toMatchObject({ open: false, b: [[0, 5, 0]] });
    });
  });

  test('インデックスを1列しか選べなかった古い版のデータは、列名を「ID」と出す', async ({ app }) => {
    await openIndexed(app, null);
    await expect(app.sentence(0).locator('.sentence-index')).toHaveText('7');
    await app.sentence(0).locator('.sentence-index').hover();
    expect(await popup(app)).toBe('"ID"');
    await expect(app.sentence(1).locator('.sentence-index')).toHaveCount(0);
  });
});

test.describe('コピーボタン', () => {
  /** クリップボードの中身（読むには許可が要るので、テストの中で許可しておく） */
  const clipboard = (app: import('./helpers').App) => app.page.evaluate(() => navigator.clipboard.readText());
  test.beforeEach(async ({ app }) => {
    await app.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  test('文の左下のボタンで英文をコピーする（展開中・訳の表示中も英文）。文は開かず、分割もしない', async ({ app }) => {
    await app.openBook(SAMPLE);
    const text = await app.run(S => S.st.sentences[1].text);
    const copy = app.sentence(1).locator('.copy-sentence');
    await expect(copy).toHaveAttribute('aria-label', '英文をコピー');
    await copy.click();
    await expect.poll(() => clipboard(app)).toBe(text);
    await expect(app.page.locator('#book-message')).toHaveText('英文をコピーしました');
    // 押したことが分かるよう、少しのあいだ ✓ の見た目にして、元に戻す
    await expect(copy).toHaveClass(/\bcopied\b/);
    await expect(copy).not.toHaveClass(/\bcopied\b/, { timeout: 4000 });
    // 押しても文は開かない
    await expect(app.sentence(1)).not.toHaveClass(/\bopen\b/);

    // 展開して分割した文でも、和訳を表示中でも、コピーするのは英文（スラッシュの位置は入れない）
    const first = await app.run(S => S.st.sentences[0].text);
    await app.expand(0);
    await app.split(0, 3);
    const before = await app.state(0);
    await app.page.evaluate(() => navigator.clipboard.writeText(''));
    await app.sentence(0).locator('.copy-sentence').click();
    await expect.poll(() => clipboard(app)).toBe(first);
    expect(await app.state(0)).toEqual(before);
    await app.sentence(0).locator('.page-button[data-step="1"]').click();
    await app.page.evaluate(() => navigator.clipboard.writeText(''));
    await app.sentence(0).locator('.copy-sentence').click();
    await expect.poll(() => clipboard(app)).toBe(first);
  });

  test('左下に置き、本文に重ならない（折りたたみ・展開・訳の表示中）', async ({ app }) => {
    await app.openBook(SAMPLE);
    await app.expand(1);
    await app.sentence(1).locator('.page-button[data-step="1"]').click();
    await app.expand(2);
    for (const i of [0, 1, 2]) {
      const [sentence, body, toggle, copy] = await Promise.all(
        ['', '.sentence-body', '.toggle', '.copy-sentence'].map(async part => {
          const box = await (part ? app.sentence(i).locator(part) : app.sentence(i)).boundingBox();
          return box!;
        }),
      );
      // 左端：⊕⊖ の真下にそろう
      expect(Math.abs(copy.x + copy.width / 2 - (toggle.x + toggle.width / 2))).toBeLessThan(1);
      expect(copy.x - sentence.x).toBeLessThan(10);
      // 下端：文の下の余白に収まり、本文より下
      expect(sentence.y + sentence.height - (copy.y + copy.height)).toBeLessThan(8);
      expect(copy.y).toBeGreaterThanOrEqual(body.y + body.height);
      // ⊕⊖ にも重ならない（1行の短い文でも）
      expect(copy.y).toBeGreaterThanOrEqual(toggle.y + toggle.height);
      // 小さいボタン
      expect(copy.width).toBeLessThanOrEqual(24);
    }
  });

  test('クリップボードの機能が使えなければ、選択してコピーする方法で試す。それもだめなら知らせる', async ({ app }) => {
    await app.openBook(SAMPLE);
    const text = await app.run(S => S.st.sentences[2].text);
    // クリップボードの機能が断る（許可のない環境・古いブラウザの代わり）
    await app.page.evaluate(() => {
      navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    });
    const copy = app.sentence(2).locator('.copy-sentence');
    await copy.click();
    await expect.poll(() => clipboard(app)).toBe(text);
    await expect(app.page.locator('#book-message')).toHaveText('英文をコピーしました');
    // コピーに使った入力欄は残さず、フォーカスもボタンに戻す
    await expect(app.page.locator('.copy-buffer')).toHaveCount(0);
    await expect(copy).toBeFocused();
    // 選択してコピーする方法も失敗したとき
    await app.page.evaluate(() => {
      document.execCommand = () => false;
    });
    await copy.click();
    await expect(app.page.locator('#book-message')).toHaveText('コピーできませんでした');
    await expect(copy).not.toHaveClass(/\bcopied\b/);
  });
});
