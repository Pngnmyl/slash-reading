// 部品ごとのテスト：画面を使わずに、アプリの関数を直接呼んで結果を確かめる（関数はページの中で動かす）
import { test, expect } from './helpers';

test.describe('表の読み取り（parseTable）', () => {
  test('区切りなし：カンマを含む英文も1列のまま、空行は飛ばす', async ({ app }) => {
    const r = await app.run(S => S.fn.parseTable('Hello, world and more.\n\n  \nYes, it is.', ''));
    expect(r).toEqual([['Hello, world and more.'], ['Yes, it is.']]);
  });

  test('カンマ区切り：引用符で囲んだ項目の中のカンマ・改行・二重引用符', async ({ app }) => {
    const r = await app.run(S => S.fn.parseTable('a,"b,c","say ""hi"""\n"two\nlines",x', ','));
    expect(r).toEqual([
      ['a', 'b,c', 'say "hi"'],
      ['two\nlines', 'x'],
    ]);
  });

  test('項目の途中の引用符は、ただの文字として扱い、次の行を巻き込まない', async ({ app }) => {
    const r = await app.run(S => S.fn.parseTable('He said "hi" today,1\nnext line,2', ','));
    expect(r).toEqual([
      ['He said "hi" today', '1'],
      ['next line', '2'],
    ]);
  });

  test('改行コード（CRLF・CR）と、最後の改行', async ({ app }) => {
    const r = await app.run(S => S.fn.parseTable('a\tb\r\nc\td\re\tf\r\n', '\t'));
    expect(r).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
    ]);
  });

  test('区切りを指定しなければ自動で判定する（1行目にタブがあればタブ）', async ({ app }) => {
    const r = await app.run(S => S.fn.parseTable('en\tja\nHello there.\tこんにちは'));
    expect(r).toEqual([
      ['en', 'ja'],
      ['Hello there.', 'こんにちは'],
    ]);
  });
});

test('区切り文字の判定（detectDelimiter）', async ({ app }) => {
  const r = await app.run(S => ({
    tab: S.fn.detectDelimiter('a\tb\nc', false),
    pasteWithCommas: S.fn.detectDelimiter('Yes, I do.\nNo, I do not.', false),
    fileCsv: S.fn.detectDelimiter('a,b\n"c,d",e', true),
    fileRagged: S.fn.detectDelimiter('Yes, I do.\nNo, I do not, really.', true),
    fileOneColumn: S.fn.detectDelimiter('Hello\nWorld', true),
  }));
  expect(r).toEqual({ tab: '\t', pasteWithCommas: '', fileCsv: ',', fileRagged: '', fileOneColumn: '' });
});

test.describe('文字コードの判定（decodeText）', () => {
  const cases: [string, number[]][] = [
    ['UTF-8', [...Buffer.from('café 和訳', 'utf8')]],
    ['UTF-16LE（BOMあり）', [0xff, 0xfe, ...Buffer.from('café 和訳', 'utf16le')]],
    ['UTF-16BE（BOMあり）', [0xfe, 0xff, ...Buffer.from('café 和訳', 'utf16le').swap16()]],
    ['UTF-16LE（BOMなし）', [...Buffer.from('cafe 和訳', 'utf16le')]],
  ];
  for (const [name, bytes] of cases) {
    test(name, async ({ app }) => {
      const r = await app.run((S, b) => S.fn.decodeText(new Uint8Array(b).buffer), bytes);
      expect(r.replace(/^﻿/, '')).toBe(name === 'UTF-16LE（BOMなし）' ? 'cafe 和訳' : 'café 和訳');
    });
  }
  test('Shift_JIS（UTF-8として読めないとき）', async ({ app }) => {
    // 「English,和訳」をShift_JISで表したもの
    const sjis = [69, 110, 103, 108, 105, 115, 104, 44, 152, 97, 150, 243];
    const r = await app.run((S, b) => S.fn.decodeText(new Uint8Array(b).buffer), sjis);
    expect(r).toBe('English,和訳');
  });
});

test.describe('ブロック列の検証（validBlocks・limitDepths）', () => {
  test('正しいブロック列はそのまま', async ({ app }) => {
    const b = [
      { s: 0, e: 2, d: 0 },
      { s: 2, e: 4, d: 1 },
      { s: 4, e: 5, d: 2 },
    ];
    expect(await app.run((S, b) => S.fn.validBlocks(b, 5), b)).toEqual(b);
  });

  test('壊れたブロック列は、1つのブロックに戻す', async ({ app }) => {
    const broken = [
      null,
      [],
      'x',
      [{ s: 0, e: 2, d: 0 }], // 最後まで届いていない
      [
        { s: 0, e: 2, d: 0 },
        { s: 3, e: 5, d: 0 }, // すき間がある
      ],
      [
        { s: 0, e: 3, d: 0 },
        { s: 2, e: 5, d: 1 }, // 重なっている
      ],
      [{ s: 0, e: 5, d: 0.5 }], // 深さが整数でない
      [{ s: 0, e: 5, d: -1 }], // 深さが負
      [
        { s: 0, e: 0, d: 0 },
        { s: 0, e: 5, d: 0 }, // 空のブロック
      ],
    ];
    const r = await app.run((S, list) => list.map(b => S.fn.validBlocks(b, 5)), broken);
    for (const b of r) expect(b).toEqual([{ s: 0, e: 5, d: 0 }]);
  });

  test('深すぎる段差は、直前のブロックより1段深いところまでに直す', async ({ app }) => {
    const r = await app.run(S =>
      S.fn.validBlocks(
        [
          { s: 0, e: 1, d: 2 },
          { s: 1, e: 2, d: 5 },
          { s: 2, e: 3, d: 1 },
        ],
        3,
      ),
    );
    expect(r.map(b => b.d)).toEqual([0, 1, 1]);
  });
});

test('文の作成（makeSentence）：空白をそろえて単語に分ける', async ({ app }) => {
  const r = await app.run(S => S.fn.makeSentence({ t: '  Hello   big\tworld \n', id: 'a1', x: ['こんにちは'] }));
  expect(r).toMatchObject({
    text: 'Hello big world',
    words: ['Hello', 'big', 'world'],
    id: 'a1',
    columns: ['こんにちは'],
  });
  expect(r.blocks).toEqual([{ s: 0, e: 3, d: 0 }]);
});

test.describe('一覧の合わせ込み（mergeItems・repairParents）', () => {
  test('項目ごとに新しいほうを採用し、最後に読んだ時刻は大きいほう', async ({ app }) => {
    const r = await app.run(S => {
      S.st.items = [
        { id: 'a', name: '古い名前', ts: 1, rd: 50 },
        { id: 'b', name: 'B', ts: 5, rd: 1 },
      ];
      const changed = S.fn.mergeItems([
        { id: 'a', name: '新しい名前', ts: 2, rd: 10 },
        { id: 'b', name: '古いB', ts: 4, rd: 9 },
        { id: 'c', name: 'C', ts: 1 },
      ]);
      const same = S.fn.mergeItems(JSON.parse(JSON.stringify(S.st.items)));
      return { changed, same, idx: S.st.items.map(b => [b.id, b.name, b.rd ?? null]) };
    });
    expect(r.changed).toBe(true);
    expect(r.same).toBe(false);
    expect(r.idx).toEqual([
      ['a', '新しい名前', 50],
      ['b', 'B', 9],
      ['c', 'C', null],
    ]);
  });

  test('ファイルを片付けた印（gone）は、どちらかにあれば付ける', async ({ app }) => {
    const r = await app.run(S => {
      S.st.items = [{ id: 'a', name: 'A', ts: 5, del: true }];
      const c = S.fn.mergeItems([{ id: 'a', name: 'A', ts: 5, del: true, gone: true }]);
      return [c, S.st.items[0].gone];
    });
    expect(r).toEqual([true, true]);
  });

  test('一覧が同じかどうかは、並び順の違いを無視して比べる（sameItems）', async ({ app }) => {
    const r = await app.run(S => [
      S.fn.sameItems(
        [
          { id: 'a', name: 'A', ts: 1 },
          { id: 'b', name: 'B', rd: 2 },
        ],
        [
          { rd: 2, name: 'B', id: 'b' },
          { ts: 1, id: 'a', name: 'A' },
        ],
      ),
      S.fn.sameItems([{ id: 'a', name: 'A', ts: 1 }], [{ id: 'a', name: 'A', ts: 1, del: true }]),
    ]);
    expect(r).toEqual([true, false]);
  });

  test('親が循環・存在しない・削除済みなら、ルートへ戻す', async ({ app }) => {
    const r = await app.run(S => {
      S.st.items = [
        { id: 'A', name: 'A', k: 'f', p: 'B' },
        { id: 'B', name: 'B', k: 'f', p: 'A' },
        { id: 'C', name: 'C', p: 'nowhere' },
        { id: 'D', name: 'D', k: 'f', del: true },
        { id: 'E', name: 'E', p: 'D' },
        { id: 'F', name: 'F', p: 'B' },
      ];
      S.fn.repairParents();
      return Object.fromEntries(S.st.items.map(b => [b.id, S.fn.parentOf(b)]));
    });
    expect(r).toEqual({ A: 'root', B: 'A', C: 'root', D: 'root', E: 'root', F: 'B' });
  });
});

test('スプレッドシートのURLからIDを取り出す（spreadsheetId）', async ({ app }) => {
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz_-0123456789';
  const r = await app.run(
    (S, id) => [
      S.fn.spreadsheetId(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`),
      S.fn.spreadsheetId(`  ${id}  `),
      S.fn.spreadsheetId('https://example.com/'),
      S.fn.spreadsheetId('short'),
    ],
    id,
  );
  expect(r).toEqual([id, id, null, null]);
});

test('シートの値をタブ区切りにする（toTsv）：タブ・改行・引用符を含む値は囲む', async ({ app }) => {
  const r = await app.run(S =>
    S.fn.toTsv([
      ['plain', 'with\ttab', 'two\nlines'],
      ['say "hi"', 3, true],
    ]),
  );
  expect(r).toBe('plain\t"with\ttab"\t"two\nlines"\n"say ""hi"""\t3\ttrue');
  // 読み戻すと元どおり
  expect(await app.run((S, t) => S.fn.parseTable(t, '\t'), r)).toEqual([
    ['plain', 'with\ttab', 'two\nlines'],
    ['say "hi"', '3', 'true'],
  ]);
});

test.describe('⊕⊖ の画像の設定（icons.ts）', () => {
  test('回転・反転の重ね方：同じ操作を決まった回数くり返すと、元の向きに戻る', async ({ app }) => {
    const r = await app.run(S => {
      const start = { rotation: 0, flipped: false },
        repeat = (t: 'rotate-left' | 'rotate-right' | 'flip-horizontal' | 'flip-vertical', n: number) => {
          let o = start;
          for (let i = 0; i < n; i++) o = S.fn.composeTransform(o, t);
          return o;
        };
      return [
        repeat('rotate-right', 4),
        repeat('flip-horizontal', 2),
        repeat('flip-vertical', 2),
        // 左右反転と上下反転を1回ずつ ＝ 180度回転
        S.fn.composeTransform(S.fn.composeTransform(start, 'flip-horizontal'), 'flip-vertical'),
        // 右に回してから左右反転 ＝ 左右反転してから左に回す
        S.fn.composeTransform(S.fn.composeTransform(start, 'rotate-right'), 'flip-horizontal'),
      ];
    });
    expect(r).toEqual([
      { rotation: 0, flipped: false },
      { rotation: 0, flipped: false },
      { rotation: 0, flipped: false },
      { rotation: 2, flipped: false },
      { rotation: 3, flipped: true },
    ]);
  });

  test('保存・同期された値を確かめる：PNG 以外・壊れた番号・壊れた向きは使わない', async ({ app }) => {
    const r = await app.run(S =>
      S.fn.normalizeIconSettings({
        images: [
          { id: 'ok', data: 'data:image/png;base64,AAAA', ts: 2 },
          { id: 'svg', data: 'data:image/svg+xml;base64,AAAA', ts: 1 },
          { id: '<b>', data: 'data:image/png;base64,AAAA', ts: 1 },
          { id: 'gone', data: 'data:image/png;base64,AAAA', ts: 1, del: true },
          { id: 'ok', data: 'data:image/png;base64,BBBB', ts: 3 },
        ],
        slots: { open: { id: 'ok', rotation: -1, flipped: 'yes', ts: 5 }, closed: 'broken' },
      }),
    );
    expect(r).toEqual({
      // 削除の印は画像を持たない。同じ番号は最初の1つだけ。追加した順に並べる
      images: [
        { id: 'gone', ts: 1, del: true },
        { id: 'ok', data: 'data:image/png;base64,AAAA', ts: 2 },
      ],
      slots: {
        open: { id: 'ok', rotation: 3, flipped: false, ts: 5 },
        closed: { id: null, rotation: 0, flipped: false, ts: 0 },
        // スラッシュしたときの画像：前の版の保存（項目がない）なら、指定なし
        cut: { id: null, rotation: 0, flipped: false, ts: 0 },
      },
    });
  });

  test('合わせ方：画像は削除が優先、指定は ⊕⊖ ごとに新しいほう。どちらの端末で合わせても同じ結果', async ({ app }) => {
    const r = await app.run(S => {
      const png = 'data:image/png;base64,AAAA',
        choice = (id: string | null, ts: number, rotation = 0) => ({ id, rotation, flipped: false, ts }),
        a = {
          images: [
            { id: 'x', data: png, ts: 1 },
            { id: 'y', data: png, ts: 2 },
          ],
          slots: { open: choice('x', 10), closed: choice('y', 3) },
        },
        b = {
          images: [
            { id: 'x', ts: 1, del: true },
            { id: 'z', data: png, ts: 4 },
          ],
          // 同じ時刻のちがう指定も、どちらの端末でも同じほうを選ぶ
          slots: { open: choice('x', 10, 1), closed: choice('z', 5) },
        },
        ab = S.fn.normalizeIconSettings(a),
        ba = S.fn.normalizeIconSettings(b);
      S.fn.mergeIconSettings(ab, S.fn.normalizeIconSettings(b));
      S.fn.mergeIconSettings(ba, S.fn.normalizeIconSettings(a));
      return { ab, same: S.fn.sameIconSettings(ab, ba), unchanged: S.fn.mergeIconSettings(ab, ba) };
    });
    expect(r.same).toBe(true);
    expect(r.unchanged).toBe(false);
    expect(r.ab.images.map(i => [i.id, !!i.del])).toEqual([
      ['x', true],
      ['y', false],
      ['z', false],
    ]);
    expect(r.ab.slots.closed.id).toBe('z');
    expect(r.ab.slots.open.rotation).toBe(1);
  });
});
