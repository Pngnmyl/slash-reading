// データの形（型）の定義。実行時には何も残らない（型のチェックだけに使う）
//
// 保存データ（SavedBook）・同期データ（Payload）・一覧（Entry）・ブロック（Block）の項目名は短いが、
// 端末に保存済みのデータや、ほかの端末（古い版を含む）と読み書きする形なので、変えない。
import type { DriveDoc } from './sync.js';

/** 文の中のひとまとまり（ブロック） */
export interface Block {
  /** 最初の単語の番号 */
  s: number;
  /** 最後の単語の次の番号（この番号の単語は含まない） */
  e: number;
  /** 深さ（インデントの段数。0から） */
  d: number;
}

/** 開いている本の1文 */
export interface Sentence {
  /** 単語の配列 */
  words: string[];
  /** ブロックの並び */
  blocks: Block[];
  /** 展開しているか */
  open: boolean;
  /** 英文（単語を空白1つでつないだもの） */
  text: string;
  /** インデックスの列の値（複数の列は INDEX_SEPARATOR でつなぐ。なければ空）。取り込み直しの照合にも使う */
  id: string;
  /** 和訳などの、表示用の列の値（カードとして1枚ずつめくって見る。書き換えられる） */
  columns: string[];
  /** メモ（カードの最後尾。書き換えられる） */
  memo: string;
  /** ブロックを最後に変えた時刻（端末間の合わせ込みに使う） */
  blocksAt: number;
  /** 展開・折りたたみを最後に変えた時刻 */
  openAt: number;
  /** 表示用の列のカードを最後に書き換えた時刻。0 なら書き換えていない（取り込んだまま） */
  columnsAt: number;
  /** メモを最後に書き換えた時刻（0 なら書いていない） */
  memoAt: number;
  /** ページめくりの位置（0は英文、1〜列の数は表示用の列、その次はメモ。保存しない） */
  page?: number;
}

/** 書き換え中のカード（State.cardEdit） */
export interface CardEdit {
  /** 文の番号 */
  index: number;
  /** その文の英文（取り込み直しや同期で、文が入れ替わっていないか確かめるため） */
  text: string;
  /** カードの位置（Sentence.page と同じ数え方） */
  page: number;
  /** 書きかけの文字 */
  draft: string;
}

/** 文を作るときの元の値（保存データ・同期データ・取り込みの行。項目の意味は Sentence と同じ） */
export interface SentenceSource {
  /** 英文 */
  t: unknown;
  id?: string;
  /** 表示用の列の値 */
  x?: unknown;
  /** メモ */
  m?: unknown;
  /** 表示用の列のカードを最後に書き換えた時刻 */
  xw?: number;
  /** メモを最後に書き換えた時刻 */
  mw?: number;
  /** ブロックを最後に変えた時刻 */
  u?: number;
  /** 展開・折りたたみを最後に変えた時刻 */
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
  /** インデックスの最初の列（-1はなし）。インデックスを1列しか選べなかった古い版との互換のために残す */
  id: number;
  /** インデックスの列（複数選べる。ない古いデータは id の1列だけ） */
  idx?: number[];
  /** インデックスの列の見出し（各文の左上のインデックスに、マウスを乗せる・タップすると出す） */
  idxHead?: string[];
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

/** 端末に保存する1文（Sentence の、保存する項目） */
export interface SavedSentence {
  /** 英文（Sentence.text） */
  t: string;
  id: string;
  /** 表示用の列の値（Sentence.columns） */
  x: string[];
  /** ブロック（Sentence.blocks） */
  b: Block[];
  /** ブロックを最後に変えた時刻（Sentence.blocksAt） */
  u: number;
  /** 展開・折りたたみを最後に変えた時刻（Sentence.openAt） */
  v: number;
  open: boolean;
  /** メモ（Sentence.memo。メモのない古い版の保存データにはない） */
  m?: string;
  /** 表示用の列のカードを最後に書き換えた時刻（Sentence.columnsAt。古い版の保存データにはない） */
  xw?: number;
  /** メモを最後に書き換えた時刻（Sentence.memoAt。古い版の保存データにはない） */
  mw?: number;
}

/** 端末に保存する本（項目の意味は State の同じ名前の値：CFG＝cfg、LU＝importedAt、LS＝lastSentence、LT＝lastSentenceAt） */
export interface SavedBook {
  CFG: Cfg;
  LU: number;
  LS: number;
  LT: number;
  /** 文 */
  S: SavedSentence[];
}

/** Driveに送る1文（SavedSentence と同じ。展開しているかは o） */
export interface PayloadSentence {
  t: string;
  id: string;
  x: string[];
  b: Block[];
  u: number;
  o: boolean;
  v: number;
  m?: string;
  xw?: number;
  mw?: number;
}

/** Driveに送る本（lu＝取り込み時刻、ls・lt＝最後に読んだ文とその時刻、lib＝文） */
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

/**
 * ⊕⊖ の画像のライブラリの1枚（この端末に保存し、Driveの icons.json で同期する）。
 * 画像は追加したあと変わらない（回転・反転は、使う側の IconChoice に持つ）。削除しても印（del）だけ残し、
 * ほかの端末の古い内容と合わせたときに、削除した画像が生き返らないようにする
 */
export interface IconImage {
  /** 画像の番号（端末ごとにでたらめに作るので、端末どうしで重ならない） */
  id: string;
  /** 縮小したPNGの data URL（削除した画像にはない） */
  data?: string;
  /** 追加した時刻（ライブラリの並び順） */
  ts: number;
  /** 削除した印 */
  del?: boolean;
}

/** ⊕ または ⊖ に使う画像の指定。ライブラリの元の画像は変えず、向きはここに持つ */
export interface IconChoice {
  /** ライブラリの画像の番号（null：元の記号） */
  id: string | null;
  /** 右回りの回転（90度の何倍か。0〜3） */
  rotation: number;
  /** 回転の前に左右反転する */
  flipped: boolean;
  /** 指定を変えた時刻（同期で、端末どうしの指定がちがうときは新しいほうを使う） */
  ts: number;
}

/** ⊕⊖ の画像の設定の全体（この端末の保存と、Driveに送る内容は同じ形） */
export interface IconSettings {
  images: IconImage[];
  /**
   * open：展開したとき（⊖ の代わり）、closed：折りたたみのとき（⊕ の代わり）、
   * cut：スラッシュしたとき（その文の ⊕⊖ を少しのあいだ切り替える。指定がなければ切り替えない。前の版の保存にはない）
   */
  slots: Record<'open' | 'closed' | 'cut', IconChoice>;
}

/**
 * ブックマークした文（この端末に保存し、Driveの bookmarks.json で同期する）。
 * 文は、英文（text）と、ブックマークしたときの文の番号（position）で探す（取り込み直しで文の順や数が
 * 変わっても、同じ英文の文に付いたままにするため。同じ英文が何回もあれば、番号のいちばん近いもの）
 */
export interface Bookmark {
  /** ブックマークの番号（端末ごとにでたらめに作るので、端末どうしで重ならない） */
  id: string;
  /** 本のID */
  book: string;
  /** 文の英文 */
  text: string;
  /** ブックマークしたときの文の番号（0から） */
  position: number;
  /** ブックマークしたときのインデックス（例「2 - 15」。一覧に出す。なければ空） */
  label: string;
  /** メモ（一覧で書ける） */
  note: string;
  /** ブックマークした時刻 */
  created: number;
  /** 最後に変えた時刻（同期で、端末どうしの内容がちがうときは新しいほうを使う） */
  ts: number;
  /** 削除した印（ほかの端末の古い内容と合わせたときに、生き返らないように残す。中身は空にする） */
  del?: boolean;
}

/** Driveから読んだ内容（Firestore風の形） */
export interface Snapshot<T> {
  exists: boolean;
  data: () => T;
  metadata: { hasPendingWrites: boolean };
}

/** 元に戻す履歴の1操作（変わった文ごとに、文の番号・英文と、変更前・変更後のブロック列をJSONで持つ） */
export type UndoEntry = { index: number; text: string; before: string; after: string }[];

/** タイマーの番号（ブラウザでは数値。テストの型チェックでは Node.js の型になるため、setTimeout の戻り値の型で表す） */
export type Timer = ReturnType<typeof setTimeout>;

/** 押している・ドラッグ中のブロック */
export interface Press {
  el: HTMLElement;
  /** 文の番号 */
  sentence: number;
  /** ブロックの番号 */
  block: number;
  /** 押した位置 */
  startX: number;
  startY: number;
  /** 押した指（またはマウス）の番号 */
  pointerId: number;
  /** ドラッグ中（長押し、またはマウスで動かした） */
  dragging: boolean;
  /** マウスで押した（タッチではない） */
  isMouse: boolean;
  /** 押した単語 */
  word: HTMLElement | null;
  /** 離したときに深さを何段変えるか（負：下へ＝浅く、正：インデント＝深く、0：変えない） */
  depthChange: number;
  /** 直前のブロックに重ねている（再結合） */
  merging: boolean;
  /** 長押しのタイマー */
  timer?: Timer;
}

/** 取り込みの1行（そのまま makeSentence に渡せる形） */
export interface PlanRow {
  /** 英文 */
  t: string;
  id: string;
  /** 表示用の列の値 */
  x: string[];
  /** 同じ文が今の本にあれば、その文 */
  old?: Sentence;
}

/** 取り込みで反映を待つ内容 */
export interface Plan {
  rows: PlanRow[];
  /** 反映後の取り込みの設定 */
  cfg: Cfg;
  /** 新しいリーディングリストの取り込みか */
  isNew: boolean;
  /** 読み込んだときに開いていた本 */
  book: string | null;
  /** 読み込んだときの取り込み時刻 */
  importedAt: number;
  /** 取り込み直しで、表にない文（今の本の並び順）。反映するとき、残すか消すかを選べる */
  missing: Sentence[];
}

/** Driveファイルの取得口 */
export interface Collection {
  doc: (name: string) => DriveDoc;
}

/** Googleのログイン部品の結果 */
export interface TokenResponse {
  access_token: string;
  expires_in: number | string;
  error?: string;
  error_description?: string;
}
