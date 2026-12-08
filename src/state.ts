// 共有の状態（ST）と、リーディングリストの保存・読み込み、ブロック列の検証
import { syncUI } from './reader.js';
import { $ } from './util.js';
import type { Block, Cfg, Collection, Entry, Plan, Press, SavedBook, Sentence, SentenceSource, SheetSrc, Timer, TokenResponse, UndoEntry } from './types.js';
import type { DDoc } from './sync.js';

/** 共有の状態の型（各項目の意味は、下の ST の説明を参照） */
export interface State {
  CUR: string | null;
  IDX: Entry[];
  S: Sentence[];
  LU: number;
  LS: number;
  LT: number;
  CFG: Cfg;
  SB: boolean;
  SI: boolean;
  U: UndoEntry[];
  R: UndoEntry[];
  P: Press | null;
  AC: AudioContext | undefined;
  NT: Timer | 0;
  IR: number;
  RAW: string[][];
  PL: Plan | null;
  FF: boolean;
  HT: boolean;
  IMG: number;
  REF: DDoc | null;
  READY: boolean;
  LAST: string;
  pend: Timer | null;
  GONE: boolean;
  AUTO: string;
  SORTM: boolean;
  RN: string | null;
  CURF: string;
  MV: string | null;
  NEWM: boolean;
  COL: Collection | null;
  IREF: DDoc | null;
  IREADY: boolean;
  IL: string;
  UNSUB: (() => void) | null;
  TN: Timer | 0;
  TK: string | null;
  TKX: number;
  TC: GisTokenClient | null;
  TCB: ((r: TokenResponse) => void) | null;
  TNG: ((e: Error) => void) | null;
  SRC: SheetSrc | null;
  GSID: string;
  GSN: string;
  GP: Promise<string> | null;
  GTO: number;
  SYNCON: boolean;
  RENEWING: boolean;
  NOASK: number;
  WANT: boolean;
  WAS: string | null;
}
// 共有の状態：画面や同期のあいだで書き換える値。参照は ST.名前
export const ST: State = {
  CUR: null, // 開いている本のID（一覧のときは null）
  IDX: [], // リーディングリスト一覧（本とフォルダ）
  S: [], // 開いている本の文の配列
  LU: 0, // 取り込んだ時刻（新しい取り込みが優先）
  LS: 0, // 最後に展開した文の番号
  LT: 0, // 最後に展開した時刻
  CFG: { en: 0, id: -1, disp: [], head: [] }, // 取り込みの設定（英文の列、表示する列、見出し、元のシート）
  SB: false, // 本の保存に失敗している
  SI: false, // 一覧の保存に失敗している
  U: [], // 元に戻す履歴
  R: [], // やり直す履歴
  P: null, // 押している・ドラッグ中のブロック
  AC: undefined, // 効果音の再生部品
  NT: 0, // 案内を消すタイマー
  IR: 0, // インデント変更の描き直し待ち
  RAW: [], // 取り込み：読み取った表
  PL: null, // 取り込み：反映を待つ内容
  FF: false, // 取り込み：ファイルから読んだ
  HT: false, // 取り込み：見出しを利用者が操作した
  IMG: 0, // 取り込み画面を片付けた回数
  REF: null, // 同期：開いている本のDriveファイル
  READY: false, // 同期：最初の読み込みが済んだ
  LAST: '', // 同期：最後に送った内容
  pend: null, // 同期：送信待ちのタイマー
  GONE: false, // 削除済みの本のDriveファイルを片付けた
  AUTO: '', // 名前欄の自動入力の値
  SORTM: false, // 手動並び替え中
  RN: null, // 名前変更中のID
  CURF: 'root', // 一覧で開いているフォルダ
  MV: null, // 移動先を選択中のID
  NEWM: false, // 新しいリーディングリストの取り込み中
  COL: null, // 同期：Driveファイルの取得口
  IREF: null, // 同期：一覧のDriveファイル
  IREADY: false, // 同期：一覧の最初の読み込みが済んだ
  IL: '', // 同期：最後に送った一覧
  UNSUB: null, // 同期：本の見張りの解除
  TN: 0, // 一覧の案内を消すタイマー
  TK: null, // Googleのアクセストークン（メモリ上だけ）
  TKX: 0, // トークンの期限
  TC: null, // ログイン部品
  TCB: null, // ログイン完了の受け取り
  TNG: null, // ログイン失敗の受け取り
  SRC: null, // 読み込んだスプレッドシート
  GSID: '', // 選択中のスプレッドシートID
  GSN: '', // 選択中のスプレッドシート名
  GP: null, // 処理中のログイン要求
  GTO: 180000, // ログインの待ち時間の上限（ミリ秒）
  SYNCON: false, // 同期を使っている
  RENEWING: false, // 自動の再ログイン中
  NOASK: 0, // この時刻まで自動ではログイン窓を開かない
  WANT: false, // 同期ボタンが押され、まだ始められていない
  WAS: null, // 前回、同期を使っていた
};
export const T = [
  'I think that he will come to the party tomorrow if the weather is fine.',
  'The book that I borrowed from the library last week turned out to be much more interesting than I had expected.',
  'She said she would call me as soon as she arrived at the station.',
];
export function mk(r: SentenceSource): Sentence {
  const w = String(r.t).trim().split(/\s+/);
  return {
    w,
    b: [{ s: 0, e: w.length, d: 0 }],
    open: false,
    t: w.join(' '),
    id: r.id || '',
    x: r.x || [],
    u: r.u || 0,
    v: r.v || 0,
  };
}
export function showSF() {
  const bad = ST.SB || ST.SI,
    m = bad
      ? 'この端末への保存に失敗しました（保存容量がいっぱいかもしれません）。変更が残らない恐れがあります。'
      : '',
    a = $('#ms'),
    t = $('#tms');
  if (t) t.textContent = m;
  if (bad) {
    if (a) a.textContent = m;
  } else syncUI();
}
export function saveFail(k: 'i' | 'b') {
  if (k === 'i') ST.SI = true;
  else ST.SB = true;
  showSF();
}
export function save() {
  try {
    if (ST.CUR)
      localStorage.setItem(
        'slr-b-' + ST.CUR,
        JSON.stringify({
          CFG: ST.CFG,
          LU: ST.LU,
          LS: ST.LS,
          LT: ST.LT,
          S: ST.S.map(x => ({ t: x.t, id: x.id, x: x.x, b: x.b, u: x.u, v: x.v, open: x.open })),
        }),
      );
    if (ST.SB) {
      ST.SB = false;
      showSF();
    }
  } catch (e) {
    saveFail('b');
  }
}
// ブロック列の検証：先頭から隙間なく並び、深さは整数。壊れていたら1ブロックに戻す
export function vb(b: unknown, n: number): Block[] {
  if (!Array.isArray(b) || !b.length) return [{ s: 0, e: n, d: 0 }];
  let p = 0;
  for (const x of b) {
    if (
      !x ||
      !Number.isInteger(x.s) ||
      !Number.isInteger(x.e) ||
      !Number.isInteger(x.d) ||
      x.s !== p ||
      x.e <= x.s ||
      x.d < 0
    )
      return [{ s: 0, e: n, d: 0 }];
    p = x.e;
  }
  if (p !== n) return [{ s: 0, e: n, d: 0 }];
  const c = b.map(x => ({ s: x.s, e: x.e, d: x.d }));
  norm(c);
  return c;
}
export function loadBook(id: string): boolean {
  ST.S = [];
  ST.CFG = { en: 0, id: -1, disp: [], head: [] };
  ST.LU = 0;
  ST.LS = 0;
  ST.LT = 0;
  try {
    const j: SavedBook | null = JSON.parse(localStorage.getItem('slr-b-' + id) ?? 'null');
    if (j && j.S) {
      ST.CFG = j.CFG || ST.CFG;
      ST.LU = j.LU || 0;
      ST.LS = j.LS || 0;
      ST.LT = j.LT || 0;
      ST.S = j.S.map(r => {
        const s = mk(r);
        s.b = vb(r.b, s.w.length);
        s.open = !!r.open;
        return s;
      });
      return true;
    }
  } catch (e) {}
  return false;
}
export const JA = [
  '彼は、天気がよければ明日パーティーに来ると思います。',
  '図書館から先週借りた本は、思っていたよりずっとおもしろいことがわかった。',
  '彼女は、駅に着いたらすぐに私に電話すると言った。',
];
export function sampleS() {
  ST.S = T.map((t, i) => mk({ t, x: [JA[i]] }));
  ST.CFG = { en: 0, id: -1, disp: [0], head: ['和訳'] };
  ST.LU = 0;
  ST.LS = 0;
  ST.LT = 0;
}
/** 設定（効果音、分割の効果、インデント幅、文字サイズ）と、検索モード */
export const O: { snd: boolean; fx: boolean; ind: number; fs?: number; find: boolean } = {
  snd: true,
  fx: true,
  ind: 24,
  find: false,
};
export function norm(b: Block[]) {
  b[0].d = 0;
  for (let i = 1; i < b.length; i++) b[i].d = Math.min(b[i].d, b[i - 1].d + 1);
}
