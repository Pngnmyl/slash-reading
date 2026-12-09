// 取り込み：貼り付け・ファイル・スプレッドシートの読み込み、区切りと文字コードの判定、列の割り当て、反映
import { ExcelFormatError, readXlsx, type ExcelSheet } from './excel.js';
import { SUPERSEDED, sheetsGet, showLoginState, getToken } from './google.js';
import { pushLayer } from './history.js';
import { openBook, saveItems, showBookTitle } from './library.js';
import { indexPairs, render } from './reader.js';
import { INDEX_SEPARATOR, ST, makeSentence, saveBook } from './state.js';
import { $, escapeHtml } from './util.js';
import type { PlanRow, Sentence, SheetSrc } from './types.js';

/** 区切りの種類：タブ、カンマ、区切りなし（1行を1列として扱う） */
type Delimiter = '\t' | ',' | '';
/** 見出しを付けていない列の名前に使う：0 → A、1 → B … */
export const columnName = (i: number) => String.fromCharCode(65 + i);
const LINE_BREAK = /\r\n|\n|\r/;

// ---- 表の読み取り ----

/**
 * 文字列を表（行ごとの列の配列）にする。空の行は除く。
 * 引用符（"）は項目の先頭にあるときだけ囲みとして扱い、中の区切り・改行・二重の引用符（""）をそのまま読む。
 * 区切りを省略すると、自動で判定する（貼り付けとして）
 */
export function parseTable(text: string, delimiter?: string | null): string[][] {
  if (delimiter == null) delimiter = detectDelimiter(text, false);
  if (delimiter === '')
    return text
      .split(LINE_BREAK)
      .filter(s => s.trim())
      .map(s => [s]);
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter(r => r.some(v => v.trim()));
}
/**
 * 区切りの自動判定：1行目にタブがあればタブ。ファイルから読んだときだけ、全行の列数がそろった2列以上ならカンマ。
 * それ以外は区切りなし（貼り付けにカンマが入っていても、英文の一部と見なす）
 */
export function detectDelimiter(text: string, fromFile: boolean): Delimiter {
  if (text.split(LINE_BREAK, 1)[0].includes('\t')) return '\t';
  if (!fromFile) return '';
  const rows = parseTable(text, ',');
  return rows.length && rows[0].length >= 2 && rows.every(r => r.length === rows[0].length) ? ',' : '';
}
/**
 * ファイルの文字コードを判定して読む：先頭の印（BOM）でUTF-16（LE/BE）、印がなくてもUTF-16らしい並びならUTF-16。
 * それ以外はUTF-8、UTF-8として読めなければShift_JIS
 */
export function decodeText(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf),
    decode = (encoding: string, opts?: TextDecoderOptions) => new TextDecoder(encoding, opts).decode(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return decode('utf-16le');
  if (b[0] === 0xfe && b[1] === 0xff) return decode('utf-16be');
  // 英数字のUTF-16は、1バイトおきに0が並ぶ
  if (b.length >= 4 && b[0] && !b[1] && b[2] && !b[3]) return decode('utf-16le');
  if (b.length >= 4 && !b[0] && b[1] && !b[2] && b[3]) return decode('utf-16be');
  try {
    return decode('utf-8', { fatal: true });
  } catch (e) {
    return decode('shift_jis');
  }
}

// ---- 取り込み画面 ----

/** 取り込み画面を空にする（読み込み途中の内容も捨てる）。遅れて届く読み込みは importGen の違いで見分けて捨てる */
export function resetImport() {
  ST.importGen++;
  ST.importPlan = null;
  ST.importRows = [];
  ST.importFromFile = false;
  ST.headerTouched = false;
  $('#import-delimiter').value = '';
  $('#import-text').value = '';
  $('#import-columns').innerHTML = '';
  $('#import-preview').innerHTML = '';
  $('#import-delimiter-hint').textContent = '';
  $('#import-summary').textContent = '';
  $('#import-apply').hidden = true;
  showMissing([]);
  forgetExcel();
}
/** 英語らしい列（「単語 単語」を含む行がいちばん多い列）を、英文の列と見なす */
function guessEnglishColumn(body: string[][], columns: number[]) {
  let best = 0,
    bestCount = -1;
  for (const i of columns) {
    const count = body.filter(r => /[A-Za-z]+ [A-Za-z]+/.test(r[i] || '')).length;
    if (count > bestCount) {
      bestCount = count;
      best = i;
    }
  }
  return best;
}
/** 見出しが「ID」「番号」「No」の列を、インデックスの列の候補にする（最初から選んでおく） */
function guessIndexColumns(header: string[], columns: number[], english: number) {
  return columns.filter(i => i !== english && /^(id|番号|no\.?)$/i.test((header[i] || '').trim()));
}
/** 貼り付け欄の内容を読み取り、列の割り当てと、先頭の数行の見本を表示する */
export function readImportText() {
  ST.importPlan = null;
  $('#import-apply').hidden = true;
  showMissing([]);
  $('#import-summary').textContent = '';
  // 区切り文字の欄：''＝自動で判定、'n'＝区切りなし、それ以外はその文字
  const chosen = $('#import-delimiter').value,
    text = $('#import-text').value.replace(/^\uFEFF/, ''), // 先頭の見えない印（BOM）は、1列目の見出しに混ざらないよう除く
    delimiter = chosen === '' ? detectDelimiter(text, ST.importFromFile) : chosen === 'n' ? '' : chosen;
  ST.importRows = parseTable(text, delimiter);
  const delimiterName =
    delimiter === '\t' ? 'タブ区切り' : delimiter === ',' ? 'カンマ区切り' : '区切りなし（1行が1文）';
  $('#import-delimiter-hint').textContent =
    chosen === '' && text.trim() ? `判定：${delimiterName}。違うときは上の「区切り文字」で選んでください。` : '';
  const rows = ST.importRows;
  if (!rows.length) {
    $('#import-columns').innerHTML = '';
    $('#import-preview').innerHTML = '';
    return;
  }
  const width = rows.reduce((a, r) => Math.max(a, r.length), 0); // 行によって列の数が違うときは、いちばん多い行に合わせる
  // 利用者が選んでいなければ：1列で、1行目が文らしい（4語以上）なら見出しなし、それ以外は見出しあり
  if (!ST.headerTouched)
    $('#import-header').checked = !(width === 1 && rows[0].some(c => c.trim().split(/\s+/).length >= 4));
  const hasHeader = $('#import-header').checked,
    header = rows[0],
    body = rows.slice(hasHeader ? 1 : 0),
    columns = [...Array(width).keys()],
    nameOf = (i: number) => (hasHeader && header[i]?.trim() ? header[i].trim() : '列' + columnName(i)),
    english = guessEnglishColumn(body, columns),
    index = hasHeader ? guessIndexColumns(header, columns, english) : [];
  // 列の割り当ての欄：英文の列、インデックスの列（各文の左上に表示し、取り込み直しの照合にも使う）、
  // 表示用の列（英文とインデックスの列以外を最初から選んでおく）
  const option = (i: number, selected: boolean) =>
    `<option value="${i}"${selected ? ' selected' : ''}>${escapeHtml(nameOf(i))}</option>`;
  const checkbox = (cls: string, i: number, checked: boolean) =>
    `<label><input type="checkbox" class="${cls}" value="${i}"${checked ? ' checked' : ''}> ${escapeHtml(nameOf(i))}</label>`;
  $('#import-columns').innerHTML =
    `<label>英文の列<select id="import-english-column">${columns.map(i => option(i, i === english)).join('')}</select></label>` +
    `<fieldset><legend>インデックスの列（複数選べます。選ばなければ英文で照合）</legend>${columns.map(i => checkbox('index-column', i, index.includes(i))).join('')}</fieldset>` +
    `<fieldset><legend>表示用の列</legend>${columns.map(i => checkbox('shown-column', i, i !== english && !index.includes(i))).join('')}</fieldset>`;
  // 見本は先頭の3行だけ、各項目は40文字まで（長い表でも画面が埋まらないように）
  const cells = (r: string[]) => columns.map(i => `<td>${escapeHtml((r[i] || '').slice(0, 40))}</td>`).join('');
  $('#import-preview').innerHTML =
    `<table><tr class="preview-heading">${columns.map(i => `<td>${escapeHtml(nameOf(i))}</td>`).join('')}</tr>` +
    body
      .slice(0, 3)
      .map(r => `<tr>${cells(r)}</tr>`)
      .join('') +
    '</table>';
}
/**
 * 今の本の文と照らし合わせるための鍵：インデックスがあればインデックス、なければ英文。
 * 同じ鍵が複数あれば、何番目かも付ける（インデックスが「章」だけのように重なっていても、順に対応させるため）。
 * seen は鍵ごとの出てきた回数（呼ぶ側で、今の本用と取り込む表用に別々に用意する）
 */
const matchKey = (id: string, text: string, seen: Record<string, number>) => {
  const k = id ? 'i:' + id : 't:' + text;
  seen[k] = (seen[k] || 0) + 1;
  return k + '#' + seen[k];
};
/** インデックスの列の値を、1つの文字列（Sentence.id）にする。どの列も空なら空（英文で照合する） */
const indexOf = (r: string[], index: number[]) => {
  const values = index.map(j => (r[j] || '').trim());
  return values.some(v => v) ? values.join(INDEX_SEPARATOR) : '';
};
/** 表にない文の一覧に、名前を出す数（多いときは「ほか○文」とまとめる） */
const MISSING_LIST_MAX = 5;
/**
 * 表にない文（取り込み直しで、表から行が消えていた文）を知らせ、残すか消すかを選ぶ欄を出す（なければ隠す）。
 * 既定は「そのまま残す」（表の行をうっかり消したときに、分割やメモをなくさないように）
 */
function showMissing(missing: Sentence[]) {
  $('#import-missing').hidden = !missing.length;
  $('#import-missing-keep').checked = true;
  if (!missing.length) return;
  $('#import-missing-title').textContent = `表にない文が${missing.length}文あります`;
  const label = (x: Sentence) =>
    indexPairs(x)
      .map(([value]) => value)
      .join(' - ');
  $('#import-missing-list').innerHTML =
    missing
      .slice(0, MISSING_LIST_MAX)
      .map(x => `<li>${escapeHtml((label(x) ? `[${label(x)}] ` : '') + x.text)}</li>`)
      .join('') + (missing.length > MISSING_LIST_MAX ? `<li>ほか${missing.length - MISSING_LIST_MAX}文</li>` : '');
}
/**
 * 表にない文を、取り込み直した並びの中の元の位置に戻す：元の本で、その文より前にあって表にもある文のすぐ後ろ。
 * そういう文がなければ（本の先頭の文など）先頭に置く。表にない文が続いていれば、元の順のまま並べる
 */
function keepMissing(result: Sentence[], rows: PlanRow[], before: Sentence[], missing: Sentence[]): Sentence[] {
  // 元の本の文 → 取り込み直した並びでの位置（英文が変わった文も、同じ位置の文として数える）
  const positionOf = new Map<Sentence, number>();
  rows.forEach((r, k) => {
    if (r.old) positionOf.set(r.old, k);
  });
  const isMissing = new Set(missing),
    after = new Map<number, Sentence[]>(); // 位置 → その後ろに戻す文（-1 は先頭）
  let last = -1;
  for (const x of before) {
    if (isMissing.has(x)) after.set(last, [...(after.get(last) ?? []), x]);
    else if (positionOf.has(x)) last = positionOf.get(x)!;
  }
  const merged = [...(after.get(-1) ?? [])];
  result.forEach((s, k) => merged.push(s, ...(after.get(k) ?? [])));
  return merged;
}
/** 列の割り当てに従って表を文に変え、今の本と照らし合わせて、反映の内容（件数）を表示する */
export function planImport() {
  if (!ST.importRows.length) {
    $('#import-summary').textContent = '読み込むデータがありません';
    return;
  }
  const hasHeader = $('#import-header').checked,
    headingOf = (j: number) => (hasHeader ? (ST.importRows[0][j] || '').trim() : '') || '列' + columnName(j),
    english = +$('#import-english-column')!.value,
    index = [...document.querySelectorAll<HTMLInputElement>('#import-columns .index-column:checked')].map(
      e => +e.value,
    ),
    shown = [...document.querySelectorAll<HTMLInputElement>('#import-columns .shown-column:checked')].map(
      e => +e.value,
    );
  const current = new Map<string, Sentence>(),
    seenCurrent: Record<string, number> = {},
    seenNew: Record<string, number> = {};
  (ST.importingNew ? [] : ST.sentences).forEach(x => current.set(matchKey(x.id, x.text, seenCurrent), x));
  const rows: PlanRow[] = ST.importRows
    .slice(hasHeader ? 1 : 0)
    .map(
      (r): PlanRow => ({
        t: (r[english] || '').trim().replace(/\s+/g, ' '),
        id: indexOf(r, index),
        x: shown.map(j => r[j] || ''),
      }),
    )
    .filter(r => r.t);
  let added = 0,
    changed = 0,
    kept = 0;
  for (const r of rows) {
    const key = matchKey(r.id, r.t, seenNew);
    r.old = current.get(key);
    if (!r.old) added++;
    else if (r.old.text !== r.t) changed++;
    else kept++;
    current.delete(key);
  }
  if (!rows.length) {
    ST.importPlan = null;
    $('#import-apply').hidden = true;
    showMissing([]);
    $('#import-summary').textContent =
      '英文が1文も見つかりません。「英文の列」の選択と、「1行目は見出し」を確認してください。';
    return;
  }
  ST.importPlan = {
    rows,
    cfg: {
      src: ST.sheetSrc,
      en: english,
      id: index.length ? index[0] : -1,
      idx: index,
      idxHead: index.map(headingOf),
      disp: shown,
      head: shown.map(headingOf),
    },
    isNew: ST.importingNew,
    book: ST.importingNew ? null : ST.curBook,
    importedAt: ST.importedAt,
    // 表に対応する行がなかった今の本の文（Map は入れた順に並ぶので、今の本の並び順のまま）
    missing: [...current.values()],
  };
  $('#import-summary').textContent =
    `${rows.length}文を読み込みます（新規${added}・変更${changed}（状態を破棄）・表にない${current.size}・維持${kept}）`;
  showMissing(ST.importPlan.missing);
  $('#import-apply').hidden = false;
}
/** 読み込んだ内容を反映する（新しいリーディングリストを作る、または今の本を取り込み直す） */
export function applyImport() {
  const plan = ST.importPlan;
  if (!plan) return;
  // 読み込んだあとに、開いている本が変わった、またはほかの画面で取り込み直された：古い読み込みは反映しない
  const stale =
    plan.isNew !== ST.importingNew || (!plan.isNew && (plan.book !== ST.curBook || plan.importedAt !== ST.importedAt));
  if (stale) {
    ST.importPlan = null;
    $('#import-apply').hidden = true;
    $('#import-summary').textContent =
      '読み込んだあとに、リーディングリストが切り替わったか、ほかの画面で取り込み直されました。もう一度「読み込み」を押してください。';
    return;
  }
  if (ST.importingNew) {
    const id = Date.now().toString(36),
      name = $('#import-name').value.trim() || '新しいリーディングリスト';
    ST.sentences = plan.rows.map(r => makeSentence(r));
    ST.cfg = plan.cfg;
    ST.importedAt = Date.now();
    ST.lastSentence = 0;
    ST.lastSentenceAt = 0;
    ST.curBook = id;
    saveBook();
    ST.items.push({
      id,
      name,
      n: ST.sentences.length,
      p: ST.curFolder,
      cd: Date.now(),
      rd: Date.now(),
      ts: Date.now(),
      ord: Date.now(),
    });
    saveItems();
    ST.importPlan = null;
    $('#import').hidden = true;
    ST.curBook = null;
    openBook(id);
    return;
  }
  // 取り込み直し：英文が同じ文は、分割と展開の状態とメモを引き継ぐ。
  // 書き換えたカード（表示用の列）も、列の見出しが同じなら残す（表の内容より、自分で直した内容を優先する）
  const sameHeadings = JSON.stringify(plan.cfg.head) === JSON.stringify(ST.cfg.head);
  const imported = plan.rows.map(r => {
    const s = makeSentence(r);
    if (r.old && r.old.text === r.t) {
      s.blocks = r.old.blocks;
      s.open = r.old.open;
      s.memo = r.old.memo;
      s.memoAt = r.old.memoAt;
      if (r.old.columnsAt && sameHeadings) {
        s.columns = r.old.columns;
        s.columnsAt = r.old.columnsAt;
      }
    }
    return s;
  });
  // 表にない文：「そのまま残す」（既定）なら、分割・メモなども含めてそのまま、元の位置に戻す
  ST.sentences = $('#import-missing-remove').checked
    ? imported
    : keepMissing(imported, plan.rows, ST.sentences, plan.missing);
  ST.cfg = plan.cfg;
  ST.importedAt = Date.now();
  ST.undoStack = [];
  ST.redoStack = [];
  ST.importPlan = null;
  $('#import').hidden = true;
  const item = ST.items.find(b => b.id === ST.curBook),
    name = $('#import-name').value.trim();
  if (item) {
    item.n = ST.sentences.length;
    if (name) item.name = name;
    item.ts = Date.now();
    saveItems();
    showBookTitle(item.name);
  }
  render();
}
/** 名前の欄が空か、自動で入れた名前のままなら、name を入れる（利用者が入力した名前は変えない） */
function suggestName(name: string) {
  const box = $('#import-name');
  if (!box.value || box.value === ST.autoName) box.value = ST.autoName = name;
}

// ---- スプレッドシート ----

/** スプレッドシートの欄に、案内や失敗の理由を表示する（空なら消す） */
export const showSheetMessage = (message?: string) => {
  $('#sheet-message').textContent = message || '';
};
/** URL（またはID）からスプレッドシートのIDを取り出す */
export const spreadsheetId = (url: string) => {
  // URLの「/spreadsheets/d/ID/」の部分か、IDだけを貼り付けた場合（20文字以上の英数字）
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(url) || /^([a-zA-Z0-9_-]{20,})$/.exec(url.trim());
  return m && m[1];
};
/** シートの値を、タブ区切りの文字列にする（タブ・改行・引用符を含む値は引用符で囲む） */
export const toTsv = (rows: unknown[][]) =>
  rows
    .map(r =>
      r
        .map(c => {
          const s = String(c);
          return /[\t\n\r"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        })
        .join('\t'),
    )
    .join('\n');
/** スプレッドシートの欄を、前回のシート（なければ空）で準備する */
export function prepareSheetUi(src: SheetSrc | null | undefined) {
  $('#sheet-url').value = src ? 'https://docs.google.com/spreadsheets/d/' + src.id + '/edit' : '';
  $('#sheet-choice').hidden = true;
  $('#sheet-load').hidden = true;
  $('#sheet-reload').hidden = !src;
  if (src) $('#sheet-reload').textContent = '前回のシート「' + src.title + '」から再取得';
  ST.sheetSrc = null;
  showSheetMessage('');
  showLoginState();
}
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets/';
/** シートの値を読み込んで、貼り付け欄に入れる。name はリーディングリストの名前の候補 */
export async function loadSheet(id: string, title: string, name: string) {
  const gen = ST.importGen;
  // シート名は引用符で囲む（名前の中の引用符は2つ重ねる）
  const range = encodeURIComponent("'" + title.replace(/'/g, "''") + "'");
  const d = await sheetsGet<{ values?: unknown[][] }>(
    SHEETS_API + id + '/values/' + range + '?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE',
  );
  if (gen !== ST.importGen) return; // 待っている間に、取り込み画面が閉じられた
  if (!d.values || !d.values.length) {
    showSheetMessage('そのシートにはデータがありません。');
    return;
  }
  $('#import-text').value = toTsv(d.values);
  ST.importFromFile = false;
  ST.headerTouched = false;
  $('#import-delimiter').value = '\t';
  readImportText();
  ST.sheetSrc = { id, title };
  if (name) suggestName(name);
  showSheetMessage('');
  $('#import-summary').textContent =
    d.values.length + '行を読み込みました。列の割り当てを確認して、「読み込み」を押してください。';
}
/** スプレッドシートのシートの一覧を読み、選ぶ欄に並べる（URLに gid があれば、そのシートを選んでおく） */
async function listSheets() {
  const gen = ST.importGen;
  const id = spreadsheetId($('#sheet-url').value);
  if (!id) {
    showSheetMessage('スプレッドシートのURLを入力してください。');
    return;
  }
  type Meta = { properties: { title: string }; sheets: { properties: { sheetId: number; title: string } }[] };
  const d = await sheetsGet<Meta>(SHEETS_API + id + '?fields=properties.title,sheets.properties(sheetId,title)');
  if (gen !== ST.importGen) return; // 待っている間に、取り込み画面が閉じられた
  // URLの「gid=番号」は、ブラウザで開いていたシートの番号。そのシートを最初から選んでおく
  const gid = (/[#&?]gid=(\d+)/.exec($('#sheet-url').value) || [])[1];
  $('#sheet-select').innerHTML = d.sheets
    .map(({ properties: p }) => {
      const title = escapeHtml(p.title);
      return `<option value="${title}"${String(p.sheetId) === gid ? ' selected' : ''}>${title}</option>`;
    })
    .join('');
  ST.sheetId = id;
  ST.sheetTitle = d.properties.title;
  $('#sheet-choice').hidden = false;
  $('#sheet-load').hidden = false;
}
/** シート関係の操作を実行し、失敗したら理由を表示する（打ち切ったログインと、閉じた画面の失敗は表示しない） */
export const runSheetAction = async (action: () => Promise<unknown>) => {
  const gen = ST.importGen;
  try {
    showSheetMessage('');
    await action();
  } catch (e) {
    const message = (e as Error).message;
    if (message !== SUPERSEDED && gen === ST.importGen) showSheetMessage(message || String(e));
  }
};

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** 取り込み画面を開く */
function openImport() {
  $('#import').hidden = false;
  pushLayer('import');
}
// ---- Excel のファイル ----

/** 読み込んだ Excel のファイルのシート（シートを選び直したときに使う） */
let excelSheets: ExcelSheet[] = [];
/** Excel のファイルを忘れて、シートを選ぶ欄を隠す（ほかのファイルや貼り付けに切り替えたとき） */
function forgetExcel() {
  excelSheets = [];
  $('#import-excel-choice').hidden = true;
  $('#import-excel-sheet').innerHTML = '';
}
/**
 * Excel のファイルか（ファイル名の拡張子か、中身の先頭の印で見分ける。
 * 先頭が「PK」と2つの数なら ZIP（.xlsx）、D0 CF 11 E0 なら古い形式（.xls）やパスワード付きのファイル）
 */
const isExcelFile = (name: string, bytes: Uint8Array) =>
  /\.xls[xm]?$/i.test(name) ||
  (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4) ||
  (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0);
/** Excel のシート（k 番目）を、取り込みの欄に入れる（タブ区切りの表にして、Googleスプレッドシートと同じ流れで読む） */
function loadExcelSheet(k: number) {
  const sheet = excelSheets[k];
  if (!sheet) return;
  $('#import-text').value = toTsv(sheet.rows);
  ST.sheetSrc = null;
  ST.importFromFile = true;
  ST.headerTouched = false;
  $('#import-delimiter').value = '\t';
  readImportText();
  $('#import-summary').textContent = sheet.rows.length
    ? `シート「${sheet.name}」の${sheet.rows.length}行を読み込みました。列の割り当てを確認して、「読み込み」を押してください。`
    : `シート「${sheet.name}」にはデータがありません。`;
}
/** Excel のファイルを読み、保存したときに開いていたシートを取り込みの欄に入れる。シートが2つ以上なら、選ぶ欄を出す */
async function loadExcel(buf: ArrayBuffer, gen: number) {
  try {
    const { sheets, activeSheet } = await readXlsx(buf);
    if (gen !== ST.importGen) return; // 読み終わる前に、取り込み画面が閉じられた
    excelSheets = sheets;
    $('#import-excel-sheet').innerHTML = sheets
      .map((s, k) => `<option value="${k}"${k === activeSheet ? ' selected' : ''}>${escapeHtml(s.name)}</option>`)
      .join('');
    $('#import-excel-choice').hidden = sheets.length < 2;
    loadExcelSheet(activeSheet);
  } catch (err) {
    if (gen !== ST.importGen) return;
    $('#import-text').value = '';
    readImportText();
    $('#import-summary').textContent =
      err instanceof ExcelFormatError ? err.message : 'Excelのファイルを読めませんでした。';
  }
}
/** 選んだファイルを読み込む（Excel のファイルはシートの表にし、ほかは文字コードを見分けて文字にする） */
function onFileChosen() {
  const input = $('#import-file'),
    file = input.files?.[0];
  if (!file) return;
  const gen = ST.importGen;
  // 同じファイルをもう一度選べるよう、選択欄を空に戻す
  setTimeout(() => {
    input.value = '';
  }, 0);
  file.arrayBuffer().then(buf => {
    if (gen !== ST.importGen) return; // 読み終わる前に、取り込み画面が閉じられた
    forgetExcel();
    suggestName(file.name.replace(/\.[^.]+$/, ''));
    if (isExcelFile(file.name, new Uint8Array(buf, 0, Math.min(4, buf.byteLength)))) {
      loadExcel(buf, gen);
      return;
    }
    ST.sheetSrc = null;
    ST.importFromFile = true;
    ST.headerTouched = false;
    $('#import-delimiter').value = '';
    $('#import-text').value = decodeText(buf);
    readImportText();
  });
}
/** 取り込み画面の操作の受け付けを登録する */
export function init() {
  // 新しいリーディングリストの取り込み
  $('#new-import').onclick = () => {
    ST.importingNew = true;
    resetImport();
    prepareSheetUi(null);
    $('#import-rename').hidden = true;
    $('#import-name').value = ST.autoName = '';
    openImport();
  };
  // 開いている本の取り込み設定（取り込み直し、名前の変更）
  $('#open-import-settings').onclick = () => {
    ST.importingNew = false;
    resetImport();
    prepareSheetUi(ST.cfg.src);
    const item = ST.items.find(b => b.id === ST.curBook);
    $('#import-name').value = ST.autoName = item ? item.name : '';
    $('#import-rename').hidden = false;
    $('#settings').hidden = true;
    $('#settings-button').setAttribute('aria-expanded', 'false');
    openImport();
  };
  $('#import-close').onclick = () => {
    $('#import').hidden = true;
    resetImport();
  };
  $('#import-rename').onclick = () => {
    const item = ST.items.find(b => b.id === ST.curBook),
      name = $('#import-name').value.trim();
    if (item && name) {
      item.name = name;
      item.ts = Date.now();
      saveItems();
      showBookTitle(name);
      ST.autoName = name;
    }
    $('#import').hidden = true;
    resetImport();
  };
  $('#import-text').oninput = e => {
    ST.sheetSrc = null;
    // 新しく貼り付けたときは、区切りと見出しの判定をやり直す
    if (/paste|drop|cut/i.test(e.inputType || '')) {
      $('#import-delimiter').value = '';
      ST.importFromFile = false;
      ST.headerTouched = false;
    }
    readImportText();
  };
  $('#import-file').onchange = onFileChosen;
  $('#import-excel-sheet').onchange = () => loadExcelSheet(+$('#import-excel-sheet').value);
  $('#import-header').onchange = () => {
    ST.headerTouched = true;
    readImportText();
  };
  $('#import-delimiter').onchange = readImportText;
  // 列の割り当てを変えたら、読み込み直しが必要
  $('#import-columns').onchange = e => {
    // インデックスにした列は、ふつう表示用の列にはしない（同じ値が文の左上と和訳の位置の両方に出ないように）。外すのは選んだときだけ
    const box = e.target as HTMLInputElement;
    if (box.classList.contains('index-column') && box.checked) {
      const shown = document.querySelector<HTMLInputElement>(`#import-columns .shown-column[value="${box.value}"]`);
      if (shown) shown.checked = false;
    }
    $('#import-apply').hidden = true;
    ST.importPlan = null;
    showMissing([]); // 読み込み直すまで、表にない文の欄も古い結果なので隠す
  };
  $('#import-read').onclick = planImport;
  $('#import-apply').onclick = applyImport;
  $('#sheet-login').onclick = () =>
    runSheetAction(async () => {
      await getToken(true);
    });
  $('#sheet-list').onclick = () => runSheetAction(listSheets);
  $('#sheet-load').onclick = () => runSheetAction(() => loadSheet(ST.sheetId, $('#sheet-select').value, ST.sheetTitle));
  $('#sheet-reload').onclick = () =>
    runSheetAction(async () => {
      const src = ST.cfg.src;
      if (src) await loadSheet(src.id, src.title, '');
    });
}
