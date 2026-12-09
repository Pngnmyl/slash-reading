// Excel のファイル（.xlsx）を読む：シートごとの表（文字の2次元配列）にする。
//
// .xlsx は ZIP の中に XML を入れたもの。ライブラリを使わず、ブラウザに入っている部品だけで読む：
// ・ZIP の解凍は DecompressionStream（deflate-raw）。.xlsx の中身は「圧縮なし」か「deflate」のどちらか
// ・XML は DOMParser
// 読むのは文字・数・TRUE/FALSE（見たとおりの形に近い文字にする）。日付は Excel の内部の数のまま。
// 古い形式（.xls）と、パスワードを付けた .xlsx は ZIP ではないので読めない（ExcelFormatError で知らせる）

/** 読めない形式のファイル（理由の文は、そのまま画面に出せる） */
export class ExcelFormatError extends Error {}

/** シート1枚：名前と、行ごとのセルの文字（どの行も同じ列数にそろえる） */
export interface ExcelSheet {
  name: string;
  rows: string[][];
}

// ---- ZIP ----

/** ZIP の各ファイルの、中身の取り出しに必要な情報（セントラルディレクトリ＝目次から読む） */
interface ZipEntry {
  /** 圧縮の方法（0：圧縮なし、8：deflate） */
  method: number;
  /** 圧縮した大きさ */
  size: number;
  /** そのファイルのローカルヘッダー（見出し）の位置 */
  offset: number;
}
/** ZIP の目次の終わりの印、目次の項目の印、ファイルごとの見出しの印 */
const END_OF_DIRECTORY = 0x06054b50,
  DIRECTORY_ENTRY = 0x02014b50,
  LOCAL_HEADER = 0x04034b50;
/** 古い形式（.xls）・パスワード付きの .xlsx の先頭の印（OLE2 複合ファイル） */
const OLE2_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0];

/** ZIP の目次を読み、ファイル名ごとの取り出し方を返す */
function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // 目次の終わりは、ファイルの最後の22バイト（後ろにコメントがあれば、さらに前）にある
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--)
    if (view.getUint32(i, true) === END_OF_DIRECTORY) {
      end = i;
      break;
    }
  if (end < 0) throw new ExcelFormatError('ZIP の目次が見つからない');
  const count = view.getUint16(end + 10, true),
    entries = new Map<string, ZipEntry>(),
    decoder = new TextDecoder();
  let p = view.getUint32(end + 16, true);
  for (let k = 0; k < count; k++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== DIRECTORY_ENTRY)
      throw new ExcelFormatError('ZIP の目次が壊れている');
    const nameLength = view.getUint16(p + 28, true),
      extraLength = view.getUint16(p + 30, true),
      commentLength = view.getUint16(p + 32, true),
      name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLength));
    entries.set(name, {
      method: view.getUint16(p + 10, true),
      size: view.getUint32(p + 20, true),
      offset: view.getUint32(p + 42, true),
    });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
/** ZIP の中の1つのファイルを、文字として取り出す（なければ null） */
async function readZipText(bytes: Uint8Array, entries: Map<string, ZipEntry>, name: string): Promise<string | null> {
  const entry = entries.get(name);
  if (!entry) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    p = entry.offset;
  if (p + 30 > bytes.length || view.getUint32(p, true) !== LOCAL_HEADER)
    throw new ExcelFormatError('ZIP の中身が壊れている');
  // 中身は、見出し（30バイト＋名前＋追加の情報）のすぐあと。大きさは目次の値を使う（見出しには書かれないことがある）
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true),
    body = bytes.slice(start, start + entry.size);
  if (entry.method === 0) return new TextDecoder().decode(body);
  if (entry.method !== 8) throw new ExcelFormatError('ZIP の圧縮の方法に対応していない');
  const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

// ---- XML ----

/** XML の文字を読む（読めなければ ExcelFormatError） */
function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new ExcelFormatError('XML が壊れている');
  return doc;
}
/** 要素の中の、名前空間を問わない子孫の要素 */
const elements = (root: Element | Document, name: string) => Array.from(root.getElementsByTagNameNS('*', name));
/**
 * 文字の要素（共有文字列の <si>、行内の文字の <is>）の文字。
 * 書式付きの文字は部分（<r>）ごとに <t> に分かれているのでつなぐ。ふりがな（<rPh> の中の <t>）は読みなので入れない
 */
const richText = (element: Element) =>
  elements(element, 't')
    .filter(t => !t.closest('rPh'))
    .map(t => t.textContent ?? '')
    .join('');
/** セルの位置（例「C12」）の列の番号（0から）。A=0、Z=25、AA=26 */
function columnIndex(reference: string): number {
  const letters = /^[A-Z]+/.exec(reference)?.[0] ?? '';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
/**
 * 数を、見たとおりの形に近い文字にする。
 * Excel は 2.3 を「2.2999999999999998」のように書くことがあるので、15けた（Excel が表示に使う精度）に丸める
 */
const numberText = (value: string) => {
  const n = Number(value);
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : value;
};
/** セル1つの文字（t：セルの種類。s＝共有文字列の番号、inlineStr＝行内の文字、str＝式の結果の文字、b＝TRUE/FALSE、ほかは数） */
function cellText(c: Element, shared: string[]): string {
  const type = c.getAttribute('t'),
    value = elements(c, 'v')[0]?.textContent ?? '';
  if (type === 's') return shared[Number(value)] ?? '';
  if (type === 'inlineStr') {
    const inline = elements(c, 'is')[0];
    return inline ? richText(inline) : '';
  }
  if (type === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  if (type === 'str' || type === 'e') return value;
  return value === '' ? '' : numberText(value);
}
/** シートの XML から、行ごとのセルの文字を作る（飛ばされた行・セルは空の文字で埋め、どの行も同じ列数にそろえる） */
function sheetRows(doc: Document, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const row of elements(doc, 'row')) {
    const r = Number(row.getAttribute('r')),
      rowIndex = Number.isInteger(r) && r > 0 ? r - 1 : rows.length; // 行の番号がなければ、前の行の次
    const cells: string[] = [];
    for (const c of elements(row, 'c')) {
      const reference = c.getAttribute('r'),
        column = reference ? columnIndex(reference) : cells.length; // 位置がなければ、前のセルの次
      if (column < 0) continue;
      while (cells.length < column) cells.push('');
      cells[column] = cellText(c, shared);
    }
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = cells;
  }
  // 最後の空の行は除き、どの行も同じ列数にそろえる（取り込みは、列の位置で英文や和訳を選ぶため）
  while (rows.length && rows[rows.length - 1].every(cell => cell === '')) rows.pop();
  const width = Math.max(0, ...rows.map(r => r.length));
  return rows.map(r => [...r, ...Array<string>(width - r.length).fill('')]);
}
/** workbook.xml からの相対パス（例「worksheets/sheet1.xml」、または「/xl/…」）を、ZIP の中の名前にする */
const workbookPath = (target: string) => (target.startsWith('/') ? target.slice(1) : 'xl/' + target);

// ---- 全体 ----

/** 先頭の印から、古い形式（.xls）・パスワード付きのファイルか */
const isOle2 = (bytes: Uint8Array) => OLE2_SIGNATURE.every((b, k) => bytes[k] === b);

/**
 * .xlsx を読み、シートの並び（ブックの中の順）と、保存したときに開いていたシートの番号を返す。
 * 読めない形式なら ExcelFormatError（message はそのまま画面に出せる）
 */
export async function readXlsx(buffer: ArrayBuffer): Promise<{ sheets: ExcelSheet[]; activeSheet: number }> {
  const bytes = new Uint8Array(buffer);
  if (isOle2(bytes))
    throw new ExcelFormatError(
      '古い形式（.xls）か、パスワードの付いたファイルは読めません。Excelで「.xlsx」の形式で保存し直してください（パスワードは外してください）。',
    );
  try {
    const entries = readZipDirectory(bytes),
      read = async (name: string) => {
        const text = await readZipText(bytes, entries, name);
        return text === null ? null : parseXml(text);
      };
    const workbook = await read('xl/workbook.xml'),
      relations = await read('xl/_rels/workbook.xml.rels');
    if (!workbook || !relations) throw new ExcelFormatError('ブックの情報がない');
    const sharedDoc = await read('xl/sharedStrings.xml'),
      shared = sharedDoc ? elements(sharedDoc, 'si').map(richText) : [];
    // シートの番号（r:id）から、シートの XML の場所を引く
    const targets = new Map(
      elements(relations, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]),
    );
    const sheets: ExcelSheet[] = [];
    for (const sheet of elements(workbook, 'sheet')) {
      const id = Array.from(sheet.attributes).find(a => a.localName === 'id')?.value ?? null, // r:id（名前空間つき）
        target = targets.get(id);
      const doc = target ? await read(workbookPath(target)) : null;
      if (doc)
        sheets.push({ name: sheet.getAttribute('name') ?? `シート${sheets.length + 1}`, rows: sheetRows(doc, shared) });
    }
    if (!sheets.length) throw new ExcelFormatError('シートがない');
    const active = Number(elements(workbook, 'workbookView')[0]?.getAttribute('activeTab') ?? 0);
    return { sheets, activeSheet: Number.isInteger(active) && active >= 0 && active < sheets.length ? active : 0 };
  } catch (err) {
    // 中身の細かい理由（ZIPやXMLのどこが壊れているか）は利用者には分からないので、まとめて1つの案内にする
    throw new ExcelFormatError(
      'Excelのファイルを読めませんでした。ファイルが壊れていないか、Excelで「.xlsx」の形式で保存し直して確かめてください。',
    );
  }
}
