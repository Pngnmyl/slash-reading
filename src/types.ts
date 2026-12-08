// データの形（型）の定義。実行時には何も残らない（型のチェックだけに使う）
import type { DDoc } from './sync.js';

/** 文の中のひとまとまり（ブロック）。s〜e は単語の番号の範囲（eは含まない）、d は深さ（インデント） */
export interface Block {
  s: number;
  e: number;
  d: number;
}

/** 開いている本の1文 */
export interface Sentence {
  /** 単語の配列 */
  w: string[];
  /** ブロックの並び */
  b: Block[];
  /** 展開しているか */
  open: boolean;
  /** 英文（単語を空白1つでつないだもの） */
  t: string;
  /** 取り込みのIDの列の値（なければ空） */
  id: string;
  /** 和訳などの、表示用の列の値 */
  x: string[];
  /** ブロックを最後に変えた時刻（端末間の合わせ込みに使う） */
  u: number;
  /** 展開・折りたたみを最後に変えた時刻 */
  v: number;
  /** ページめくりの位置（0は英文。保存しない） */
  pg?: number;
}

/** 文を作るときの元の値（保存データ・同期データ・取り込みから） */
export interface SentenceSource {
  t: unknown;
  id?: string;
  x?: string[];
  u?: number;
  v?: number;
}

/** 取り込んだスプレッドシート */
export interface SheetSrc {
  id: string;
  title: string;
}

/** 取り込みの設定 */
export interface Cfg {
  /** 英文の列 */
  en: number;
  /** IDの列（-1はなし） */
  id: number;
  /** 表示用の列 */
  disp: number[];
  /** 表示用の列の見出し */
  head: string[];
  /** 元のスプレッドシート */
  src?: SheetSrc | null;
}

export type SortMode = 'read' | 'date' | 'name' | 'manual';

/** リーディングリスト一覧の1項目（本、フォルダ、ルートの並び替え設定） */
export interface Entry {
  id: string;
  name: string;
  /** 'f' ならフォルダ */
  k?: 'f';
  /** 親フォルダのID（なければルート） */
  p?: string;
  /** 文の数 */
  n?: number;
  /** 作った時刻 */
  cd?: number;
  /** 最後に読んだ時刻 */
  rd?: number;
  /** 最後に変えた時刻（端末間の合わせ込みに使う） */
  ts?: number;
  /** 手動の並び順 */
  ord?: number;
  /** フォルダの並び順の方式 */
  so?: SortMode;
  /** 削除済み */
  del?: boolean;
  /** 削除済みの本のDriveファイルを片付けた */
  gone?: boolean;
}

/** 端末に保存する1文 */
export interface SavedSentence {
  t: string;
  id: string;
  x: string[];
  b: Block[];
  u: number;
  v: number;
  open: boolean;
}

/** 端末に保存する本 */
export interface SavedBook {
  CFG: Cfg;
  LU: number;
  LS: number;
  LT: number;
  S: SavedSentence[];
}

/** Driveに送る1文 */
export interface PayloadSentence {
  t: string;
  id: string;
  x: string[];
  b: Block[];
  u: number;
  o: boolean;
  v: number;
}

/** Driveに送る本 */
export interface Payload {
  lu: number;
  cfg: Cfg;
  lib: PayloadSentence[];
  ls: number;
  lt: number;
}

/** Driveに送る一覧 */
export interface IndexDoc {
  books: Entry[];
}

/** Driveから読んだ内容（Firestore風の形） */
export interface Snapshot<T> {
  exists: boolean;
  data: () => T;
  metadata: { hasPendingWrites: boolean };
}

/** 元に戻す履歴の1操作（変わった文ごとに、変更前 f と変更後 t のブロック列をJSONで持つ） */
export type UndoEntry = { i: number; x: string; f: string; t: string }[];

/** タイマーの番号（ブラウザでは数値。テストの型チェックでは Node.js の型になるため、setTimeout の戻り値の型で表す） */
export type Timer = ReturnType<typeof setTimeout>;

/** 押している・ドラッグ中のブロック */
export interface Press {
  el: HTMLElement;
  /** 文の番号 */
  s: number;
  /** ブロックの番号 */
  k: number;
  /** 押した位置 */
  x: number;
  y: number;
  id: number;
  drag: boolean;
  mouse: boolean;
  /** 押した単語 */
  w: HTMLElement | null;
  /** 左右の移動（-1:下へ、1:インデント） */
  dir: number;
  /** 直前のブロックに重ねている（再結合） */
  mg: boolean;
  /** 長押しのタイマー */
  tm?: Timer;
}

/** 取り込みの1行 */
export interface PlanRow {
  t: string;
  id: string;
  x: string[];
  /** 同じ文が今の本にあれば、その文 */
  o?: Sentence;
}

/** 取り込みで反映を待つ内容 */
export interface Plan {
  N: PlanRow[];
  cfg: Cfg;
  /** 新しいリーディングリストの取り込みか */
  newm: boolean;
  /** 読み込んだときに開いていた本 */
  book: string | null;
  /** 読み込んだときの取り込み時刻 */
  lu: number;
}

/** Driveファイルの取得口 */
export interface Collection {
  doc: (name: string) => DDoc;
}

/** Googleのログイン部品の結果 */
export interface TokenResponse {
  access_token: string;
  expires_in: number | string;
  error?: string;
  error_description?: string;
}
