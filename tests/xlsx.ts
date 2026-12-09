// テスト用の Excel ファイル（.xlsx）を作る道具。
// .xlsx は ZIP の中に XML を入れたもの。Excel が実際に書く形（共有文字列・ふりがな・書式付きの文字・飛び飛びのセル）を
// 自由に作れるよう、ZIP も自分で組み立てる（圧縮は Node の deflate。無圧縮の入れ方も選べる）
import { deflateRawSync } from 'zlib';

/** CRC-32（ZIP の各ファイルの検査値） */
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** ファイル名と中身から ZIP を作る（compress：false なら無圧縮で入れる） */
export function zip(files: Record<string, string>, compress = true): Buffer {
  const locals: Buffer[] = [],
    centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, 'utf8'),
      raw = Buffer.from(text, 'utf8'),
      body = compress ? deflateRawSync(raw) : raw,
      method = compress ? 8 : 0,
      crc = crc32(raw);
    // ローカルヘッダー（ファイルごとの見出し）
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // ファイル名は UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, body);
    // セントラルディレクトリ（目次）の項目
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/**
 * .xlsx を作る。sheets：シート名と、sheetData の中身（<row>…</row> の並び）。
 * sharedStrings：共有文字列の <si>…</si> の並び（Excel は文字をここにまとめて置き、セルからは番号で指す）
 */
export function buildXlsx(
  sheets: { name: string; rows: string }[],
  options: { sharedStrings?: string; activeTab?: number; compress?: boolean } = {},
): Buffer {
  const files: Record<string, string> = {
    '[Content_Types].xml':
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    'xl/workbook.xml':
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${MAIN}" xmlns:r="${REL}">` +
      `<bookViews><workbookView activeTab="${options.activeTab ?? 0}"/></bookViews><sheets>` +
      sheets.map((s, k) => `<sheet name="${s.name}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('') +
      '</sheets></workbook>',
    // Excel は、シートの場所を workbook.xml からの相対パスで書く
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets
        .map((_, k) => `<Relationship Id="rId${k + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${k + 1}.xml"/>`)
        .join('') +
      '</Relationships>',
  };
  sheets.forEach((s, k) => {
    files[`xl/worksheets/sheet${k + 1}.xml`] =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${MAIN}"><sheetData>${s.rows}</sheetData></worksheet>`;
  });
  if (options.sharedStrings)
    files['xl/sharedStrings.xml'] =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="${MAIN}">${options.sharedStrings}</sst>`;
  return zip(files, options.compress ?? true);
}
