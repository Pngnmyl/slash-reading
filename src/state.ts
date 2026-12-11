// 共有の状態（ST）と、本の保存・読み込み、ブロック列の検証、画面の設定
import { updateFindUi } from './reader.js';
import { $ } from './util.js';
import type {
  Block,
  Bookmark,
  CardEdit,
  Cfg,
  Collection,
  Entry,
  IconSettings,
  Plan,
  Press,
  SavedBook,
  SavedSentence,
  Sentence,
  SentenceSource,
  SheetSrc,
  Timer,
  TokenResponse,
  UndoEntry,
} from './types.js';
import type { DriveDoc } from './sync.js';

// ---- この端末の保存場所（localStorage のキー）。変えると、保存済みのデータが読めなくなる ----

/** リーディングリスト一覧 */
export const ITEMS_KEY = 'slr-idx';
/** 本1冊ぶんのデータ */
export const bookKey = (id: string) => 'slr-b-' + id;
/** 同期を使っていたかどうか */
export const SYNC_KEY = 'slr-sync';
/**
 * ログイン（アクセストークン）の保存場所。期限内に開き直したとき、ログインし直さずに同期を続けるため。
 * 保存するのは最長1時間で使えなくなるトークンだけで、権限もスプレッドシートの読み取りとアプリ専用領域に限られる
 */
export const TOKEN_KEY = 'slr-token';
/** 一覧のいちばん上の階層（ルート）のID */
export const ROOT = 'root';
/**
 * 文のIDの中で、インデックスの値を区切る文字（ふつうの文章には出てこない制御文字「ユニット区切り」）。
 * インデックスを複数の列にしても、古い版と同じ1つの文字列（Sentence.id）として保存・同期できるように、この文字でつなぐ
 */
export const INDEX_SEPARATOR = '\u001f';

/** 共有の状態：画面や同期のあいだで読み書きする値。参照は ST.名前 */
export interface State {
  // ---- 開いている本 ----
  /** 開いている本のID（一覧のときは null） */
  curBook: string | null;
  /** 開いている本の文 */
  sentences: Sentence[];
  /** 取り込みの設定（英文の列、表示する列とその見出し、元のシート） */
  cfg: Cfg;
  /** 取り込んだ時刻（端末間では、新しい取り込みを優先する） */
  importedAt: number;
  /** 最後に展開した文の番号 */
  lastSentence: number;
  /** 最後に展開した時刻（0 ならまだない） */
  lastSentenceAt: number;
  /** 元に戻す履歴 */
  undoStack: UndoEntry[];
  /** やり直す履歴 */
  redoStack: UndoEntry[];
  /** 押している・ドラッグ中のブロック */
  press: Press | null;
  /** 書き換え中のカード（文の番号・英文・カードの位置・書きかけ）。描き直しても書きかけが消えないよう、ここに持つ */
  cardEdit: CardEdit | null;
  /** 効果音の再生部品（初めて鳴らすときに作る） */
  audio: AudioContext | undefined;
  /** 案内を消すタイマー */
  noteTimer: Timer | 0;
  /** インデント幅を変えたあとの、描き直しの予約 */
  indentFrame: number;
  /** 本の保存に失敗している */
  bookSaveFailed: boolean;

  // ---- 一覧 ----
  /** リーディングリスト一覧（本とフォルダ。削除したものも、削除の印を付けて残す） */
  items: Entry[];
  /** 一覧で開いているフォルダ */
  curFolder: string;
  /** 手動で並び替え中 */
  sorting: boolean;
  /** 名前を変更中の項目のID */
  renaming: string | null;
  /** 移動先を選んでいる項目のID */
  moving: string | null;
  /** 一覧の案内を消すタイマー */
  topNoteTimer: Timer | 0;
  /** 一覧の保存に失敗している */
  itemsSaveFailed: boolean;

  // ---- ブックマーク ----
  /** ブックマーク（すべての本の分。削除したものも、削除の印を付けて残す） */
  bookmarks: Bookmark[];
  /** 本を開いたあとで移動するブックマークの番号（本の中身が同期で届くのを待つあいだも覚えておく） */
  pendingBookmark: string | null;

  // ---- 取り込み ----
  /** 新しいリーディングリストの取り込み中（false なら、開いている本の取り込み直し） */
  importingNew: boolean;
  /** 読み取った表 */
  importRows: string[][];
  /** 反映を待つ内容（「読み込み」を押したあと） */
  importPlan: Plan | null;
  /** ファイルから読んだ（カンマ区切りかどうかの判定に使う） */
  importFromFile: boolean;
  /** 「1行目は見出し」を利用者が操作した（自動の判定より優先する） */
  headerTouched: boolean;
  /** 取り込み画面を片付けた回数（片付ける前に始まった読み込みの結果を、見分けて捨てる） */
  importGen: number;
  /** 名前の欄に自動で入れた名前（利用者が入力した名前は上書きしない） */
  autoName: string;
  /** 読み込んだスプレッドシートとシート */
  sheetSrc: SheetSrc | null;
  /** 選んでいるスプレッドシートのID */
  sheetId: string;
  /** 選んでいるスプレッドシートの名前 */
  sheetTitle: string;

  // ---- Googleのログイン ----
  /** アクセストークン（メモリ上だけ。保存しない） */
  token: string | null;
  /** トークンの期限（時刻） */
  tokenExpiry: number;
  /** Googleのログイン部品 */
  tokenClient: GisTokenClient | null;
  /** ログインの完了を受け取る */
  onToken: ((r: TokenResponse) => void) | null;
  /** ログインの失敗を受け取る */
  onTokenError: ((e: Error) => void) | null;
  /** 処理中のログイン要求（同時に何度も窓を開かないように） */
  tokenRequest: Promise<string> | null;
  /** ログインの応答を待つ上限（ミリ秒） */
  loginTimeout: number;

  // ---- 同期 ----
  /** 同期を使っている */
  syncOn: boolean;
  /** 前回、同期を使っていた（保存されていた値） */
  syncWasOn: string | null;
  /** 同期ボタンが押されたが、まだ始められていない（ログインを待っている） */
  syncWanted: boolean;
  /** 自動の再ログイン中 */
  renewing: boolean;
  /** この時刻までは、自動ではログイン窓を開かない（窓を閉じられたあと） */
  noAutoLoginUntil: number;
  /** Driveのファイルの取得口（同期を始めると作る） */
  drive: Collection | null;
  /** 開いている本のDriveファイル */
  bookDoc: DriveDoc | null;
  /** 開いている本の、最初の読み込みが済んだ */
  bookReady: boolean;
  /** 最後に送った本の内容（同じ内容は送らない） */
  bookSent: string;
  /** 本を送るまでの待ちのタイマー */
  pushTimer: Timer | null;
  /** 一覧のDriveファイル */
  itemsDoc: DriveDoc | null;
  /** 一覧の、最初の読み込みが済んだ */
  itemsReady: boolean;
  /** 最後に送った一覧（同じ内容は送らない） */
  itemsSent: string;

  /** 開いている本の見張りをやめる */
  unwatchBook: (() => void) | null;
  /** 削除済みの本のDriveファイルの片付けを、この回の起動で済ませた */
  cleanedUp: boolean;
}
/** 取り込みの設定の初期値（英文は1列目、インデックスの列なし、表示用の列なし） */
const emptyCfg = (): Cfg => ({ en: 0, id: -1, disp: [], head: [] });
export const ST: State = {
  curBook: null,
  sentences: [],
  cfg: emptyCfg(),
  importedAt: 0,
  lastSentence: 0,
  lastSentenceAt: 0,
  undoStack: [],
  redoStack: [],
  press: null,
  cardEdit: null,
  audio: undefined,
  noteTimer: 0,
  indentFrame: 0,
  bookSaveFailed: false,
  items: [],
  curFolder: ROOT,
  sorting: false,
  renaming: null,
  moving: null,
  topNoteTimer: 0,
  itemsSaveFailed: false,
  bookmarks: [],
  pendingBookmark: null,
  importingNew: false,
  importRows: [],
  importPlan: null,
  importFromFile: false,
  headerTouched: false,
  importGen: 0,
  autoName: '',
  sheetSrc: null,
  sheetId: '',
  sheetTitle: '',
  token: null,
  tokenExpiry: 0,
  tokenClient: null,
  onToken: null,
  onTokenError: null,
  tokenRequest: null,
  loginTimeout: 180000, // 3分（ログイン窓で、アカウントを選んだり2段階認証をしたりする時間）
  syncOn: false,
  syncWasOn: null,
  syncWanted: false,
  renewing: false,
  noAutoLoginUntil: 0,
  drive: null,
  bookDoc: null,
  bookReady: false,
  bookSent: '',
  pushTimer: null,
  itemsDoc: null,
  itemsReady: false,
  itemsSent: '',

  unwatchBook: null,
  cleanedUp: false,
};

// ---- 文とブロック ----

/** カード1枚（表示用の列・メモ）の長さの上限（文字数）。保存容量と同期の大きさを使いすぎないように */
export const CARD_MAX_CHARS = 2000;
/** カードの文字として使える値か確かめる（保存・同期された値は壊れていることもあるため。文字でなければ空） */
export const cardText = (value: unknown) => (typeof value === 'string' ? value.slice(0, CARD_MAX_CHARS) : '');
/** 時刻として使える値（数でなければ 0） */
const timeOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
/** 文を作る（英文の空白はそろえる。ブロックは文全体で1つ） */
export function makeSentence(r: SentenceSource): Sentence {
  const words = String(r.t).trim().split(/\s+/);
  return {
    words,
    blocks: [{ s: 0, e: words.length, d: 0 }],
    open: false,
    text: words.join(' '),
    id: r.id || '',
    columns: Array.isArray(r.x) ? r.x.map(cardText) : [],
    memo: cardText(r.m),
    blocksAt: r.u || 0,
    openAt: r.v || 0,
    columnsAt: timeOf(r.xw),
    memoAt: timeOf(r.mw),
  };
}
/** 深さを、先頭は0、それ以降は直前のブロックより1段深いところまでに直す */
export function limitDepths(blocks: Block[]) {
  blocks[0].d = 0;
  for (let i = 1; i < blocks.length; i++) blocks[i].d = Math.min(blocks[i].d, blocks[i - 1].d + 1);
}
/**
 * 保存データ・同期データのブロック列を確かめる：先頭から隙間なく並び、最後の単語まで届き、深さは0以上の整数。
 * 壊れていたら、文全体で1つのブロックに戻す。wordCount は文の単語の数
 */
export function validBlocks(blocks: unknown, wordCount: number): Block[] {
  const whole = [{ s: 0, e: wordCount, d: 0 }];
  if (!Array.isArray(blocks) || !blocks.length) return whole;
  let next = 0;
  for (const b of blocks) {
    const ok =
      b &&
      Number.isInteger(b.s) &&
      Number.isInteger(b.e) &&
      Number.isInteger(b.d) &&
      b.s === next &&
      b.e > b.s &&
      b.d >= 0;
    if (!ok) return whole;
    next = b.e;
  }
  if (next !== wordCount) return whole;
  const copy = blocks.map(b => ({ s: b.s, e: b.e, d: b.d }));
  limitDepths(copy);
  return copy;
}

// ---- 本の保存と読み込み ----

/** この端末への保存に失敗していれば知らせる（直れば元の表示に戻す） */
export function showSaveFailure() {
  const failed = ST.bookSaveFailed || ST.itemsSaveFailed,
    message = failed
      ? 'この端末への保存に失敗しました（保存容量がいっぱいかもしれません）。変更が残らない恐れがあります。'
      : '';
  $('#save-warning').textContent = message;
  if (failed) $('#book-message').textContent = message;
  else updateFindUi();
}
/** この端末への保存に失敗したことを記録して、知らせる */
export function markSaveFailed(what: 'items' | 'book') {
  if (what === 'items') ST.itemsSaveFailed = true;
  else ST.bookSaveFailed = true;
  showSaveFailure();
}
/** 開いている本を、この端末に保存する */
export function saveBook() {
  try {
    if (ST.curBook) {
      const saved: SavedBook = {
        CFG: ST.cfg,
        LU: ST.importedAt,
        LS: ST.lastSentence,
        LT: ST.lastSentenceAt,
        // 保存データの項目名は、古い版と同じ短い名前のまま（types.ts の SavedBook）
        S: ST.sentences.map(
          (x): SavedSentence => ({
            t: x.text,
            id: x.id,
            x: x.columns,
            b: x.blocks,
            u: x.blocksAt,
            v: x.openAt,
            open: x.open,
            m: x.memo,
            xw: x.columnsAt,
            mw: x.memoAt,
          }),
        ),
      };
      localStorage.setItem(bookKey(ST.curBook), JSON.stringify(saved));
    }
    if (ST.bookSaveFailed) {
      ST.bookSaveFailed = false;
      showSaveFailure();
    }
  } catch (e) {
    markSaveFailed('book');
  }
}
/** 本を、この端末の保存データから読み込む（なければ空の本）。読めたら true */
export function loadBook(id: string): boolean {
  ST.sentences = [];
  ST.cardEdit = null; // 書き換え中のカードは、前の本のもの
  ST.cfg = emptyCfg();
  ST.importedAt = 0;
  ST.lastSentence = 0;
  ST.lastSentenceAt = 0;
  try {
    const saved: SavedBook | null = JSON.parse(localStorage.getItem(bookKey(id)) ?? 'null');
    if (!saved?.S) return false;
    ST.cfg = saved.CFG || ST.cfg;
    ST.importedAt = saved.LU || 0;
    ST.lastSentence = saved.LS || 0;
    ST.lastSentenceAt = saved.LT || 0;
    ST.sentences = saved.S.map(r => {
      const s = makeSentence(r);
      s.blocks = validBlocks(r.b, s.words.length);
      s.open = !!r.open;
      return s;
    });
    return true;
  } catch (e) {
    return false;
  }
}

// ---- サンプル（初めて開いたときの本） ----

export const SAMPLE_EN = [
  'I think that he will come to the party tomorrow if the weather is fine.',
  'The book that I borrowed from the library last week turned out to be much more interesting than I had expected.',
  'She said she would call me as soon as she arrived at the station.',
];
export const SAMPLE_JA = [
  '彼は、天気がよければ明日パーティーに来ると思います。',
  '図書館から先週借りた本は、思っていたよりずっとおもしろいことがわかった。',
  '彼女は、駅に着いたらすぐに私に電話すると言った。',
];
/** サンプルの本を、開いている本として用意する（和訳の列付き。取り込み時刻 0 は「サンプル」の印にもなる） */
export function loadSample() {
  ST.sentences = SAMPLE_EN.map((t, i) => makeSentence({ t, x: [SAMPLE_JA[i]] }));
  ST.cfg = { en: 0, id: -1, disp: [0], head: ['和訳'] };
  ST.importedAt = 0;
  ST.lastSentence = 0;
  ST.lastSentenceAt = 0;
}

// ---- 画面の設定 ----

/**
 * ⊕⊖ の画像のライブラリと、⊕⊖ それぞれに使う画像の指定（この端末に保存し、Driveで同期する）。
 * 中身の入れ替えは icons.ts で行う（ほかのファイルからは読むだけ）
 */
export const iconSettings: IconSettings = {
  images: [],
  slots: {
    open: { id: null, rotation: 0, flipped: false, ts: 0 },
    closed: { id: null, rotation: 0, flipped: false, ts: 0 },
    cut: { id: null, rotation: 0, flipped: false, ts: 0 },
  },
};
/**
 * ⊕⊖ の代わりに、いま表示している画像（iconSettings から、回転・反転を済ませて作ったPNG の data URL。なければ null）。
 * open：展開したとき（⊖ の代わり）、closed：折りたたみのとき（⊕ の代わり）、cut：スラッシュしたとき
 */
export const customIcons: Record<'open' | 'closed' | 'cut', string | null> = { open: null, closed: null, cut: null };

/** 画面の設定（この端末だけ）と、検索モード */
/**
 * 「AIに聞く」でプロンプトをコピーしたあとに開く、AIのチャットのページ（設定で選ぶ。none はコピーだけ）。
 * 並び順は、設定の選択肢（index.html の #setting-ai-service）と同じ
 */
export const AI_SERVICES = {
  none: { label: 'なし（コピーだけ）', url: '' },
  claude: { label: 'Claude', url: 'https://claude.ai/new' },
  chatgpt: { label: 'ChatGPT', url: 'https://chatgpt.com/' },
  gemini: { label: 'Gemini', url: 'https://gemini.google.com/app' },
  copilot: { label: 'Copilot', url: 'https://copilot.microsoft.com/' },
} as const;
export type AiService = keyof typeof AI_SERVICES;
/** 保存された値が、AIの選択肢の1つか */
export const isAiService = (value: unknown): value is AiService =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_SERVICES, value);

export const settings = {
  /** 分割したときに効果音を鳴らす */
  sound: true,
  /** 分割したときに切れ目の効果を見せる */
  effect: true,
  /** インデント1段の幅（px） */
  indent: 24,
  /** 文字の大きさ（px） */
  fontSize: 18,
  /** 「AIに聞く」で開くAIのページ */
  aiService: 'claude' as AiService,
  /** 検索モード（単語をタップすると辞書を開く） */
  findMode: false,
};
