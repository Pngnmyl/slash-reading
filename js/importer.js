// 取り込み：貼り付け・ファイル・スプレッドシートの読み込み、区切りの判定、反映
import { SUP, gj, gst, gtoken } from './google.js';
import { hpush } from './history.js';
import { openBook, saveIdx } from './library.js';
import { render } from './reader.js';
import { ST, mk, save } from './state.js';
import { $, esc } from './util.js';
/** 列の番号を A, B, C… に */
export const colN = (i) => String.fromCharCode(65 + i);
// 区切り文字d：'\t'（タブ）、','（カンマ）、''（区切りなし＝1行を1列として扱う）。引用符は、項目の先頭にあるときだけ引用符として扱う
export function parse(t, d) {
    if (d == null)
        d = delim(t, false);
    if (d === '')
        return t
            .split(/\r\n|\n|\r/)
            .filter(s => s.trim())
            .map(s => [s]);
    const rows = [];
    let r = [], c = '', q = false;
    for (let i = 0; i < t.length; i++) {
        const ch = t[i];
        if (q) {
            if (ch === '"') {
                if (t[i + 1] === '"') {
                    c += '"';
                    i++;
                }
                else
                    q = false;
            }
            else
                c += ch;
        }
        else if (ch === '"' && c === '')
            q = true;
        else if (ch === d) {
            r.push(c);
            c = '';
        }
        else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && t[i + 1] === '\n')
                i++;
            r.push(c);
            rows.push(r);
            r = [];
            c = '';
        }
        else
            c += ch;
    }
    if (c || r.length) {
        r.push(c);
        rows.push(r);
    }
    return rows.filter(r => r.some(v => v.trim()));
}
// 区切り文字の自動判定：1行目にタブがあればタブ。ファイルから読んだときだけ、全行の列数がそろった2列以上ならカンマ。それ以外は区切りなし（貼り付けにカンマが入っていても、英文の一部と見なす）
export function delim(t, file) {
    if (t.split(/\r\n|\n|\r/, 1)[0].includes('\t'))
        return '\t';
    if (!file)
        return '';
    const rs = parse(t, ',');
    return rs.length && rs[0].length >= 2 && rs.every(r => r.length === rs[0].length) ? ',' : '';
}
export function resetIm() {
    ST.IMG++;
    ST.PL = null;
    ST.RAW = [];
    ST.FF = false;
    ST.HT = false;
    $('#im-dl').value = '';
    $('#im-t').value = '';
    $('#im-m').innerHTML = '';
    $('#im-p').innerHTML = '';
    $('#im-dh').textContent = '';
    $('#im-s').textContent = '';
    $('#im-ok').hidden = true;
}
export function read() {
    ST.PL = null;
    $('#im-ok').hidden = true;
    $('#im-s').textContent = '';
    const dl = $('#im-dl').value, txt = $('#im-t').value.replace(/^\uFEFF/, ''), dd = dl === '' ? delim(txt, ST.FF) : dl === 'n' ? '' : dl;
    ST.RAW = parse(txt, dd);
    $('#im-dh').textContent =
        dl === '' && txt.trim()
            ? '判定：' +
                (dd === '\t' ? 'タブ区切り' : dd === ',' ? 'カンマ区切り' : '区切りなし（1行が1文）') +
                '。違うときは上の「区切り文字」で選んでください。'
            : '';
    if (!ST.RAW.length) {
        $('#im-m').innerHTML = '';
        $('#im-p').innerHTML = '';
        return;
    }
    const n = ST.RAW.reduce((a, r) => Math.max(a, r.length), 0);
    if (!ST.HT)
        $('#im-h').checked = !(n === 1 && ST.RAW[0].some(c => c.trim().split(/\s+/).length >= 4)); // 1列で、1行目が文らしければ見出しなし
    const h = $('#im-h').checked, nm = (i) => (h && ST.RAW[0][i] && ST.RAW[0][i].trim() ? ST.RAW[0][i].trim() : '列' + colN(i)), body = ST.RAW.slice(h ? 1 : 0), idx = [...Array(n).keys()];
    let en = 0, best = -1;
    for (const i of idx) {
        const c = body.filter(r => /[A-Za-z]+ [A-Za-z]+/.test(r[i] || '')).length;
        if (c > best) {
            best = c;
            en = i;
        }
    }
    let id = -1;
    if (h)
        for (const i of idx)
            if (i !== en && /^(id|番号|no\.?)$/i.test((ST.RAW[0][i] || '').trim())) {
                id = i;
                break;
            }
    const opt = (i, s) => `<option value="${i}"${s ? ' selected' : ''}>${esc(nm(i))}</option>`;
    $('#im-m').innerHTML =
        `<label>英文の列<select id="im-en">${idx.map(i => opt(i, i === en)).join('')}</select></label><label>IDの列<select id="im-id"><option value="-1">なし（英文で照合）</option>${idx.map(i => opt(i, i === id)).join('')}</select></label><fieldset><legend>表示用の列</legend>${idx.map(i => `<label><input type="checkbox" class="dc" value="${i}"${i !== en && i !== id ? ' checked' : ''}> ${esc(nm(i))}</label>`).join('')}</fieldset>`;
    $('#im-p').innerHTML =
        '<table><tr class="hd">' +
            idx.map(i => `<td>${esc(nm(i))}</td>`).join('') +
            '</tr>' +
            body
                .slice(0, 3)
                .map(r => '<tr>' + idx.map(i => `<td>${esc((r[i] || '').slice(0, 40))}</td>`).join('') + '</tr>')
                .join('') +
            '</table>';
}
export function plan() {
    if (!ST.RAW.length) {
        $('#im-s').textContent = '読み込むデータがありません';
        return;
    }
    const h = $('#im-h').checked, en = +$('#im-en').value, id = +$('#im-id').value, disp = [...document.querySelectorAll('#im-m .dc:checked')].map(e => +e.value);
    const ky = (r, c) => {
        if (r.id)
            return 'i:' + r.id;
        const k = 't:' + r.t;
        c[k] = (c[k] || 0) + 1;
        return k + '#' + c[k];
    };
    const old = new Map(), c0 = {}, c1 = {};
    (ST.NEWM ? [] : ST.S).forEach(x => old.set(ky(x, c0), x));
    const N = ST.RAW.slice(h ? 1 : 0)
        .map((r) => ({
        t: (r[en] || '').trim().replace(/\s+/g, ' '),
        id: id >= 0 ? (r[id] || '').trim() : '',
        x: disp.map(j => r[j] || ''),
    }))
        .filter(r => r.t);
    let a = 0, b = 0, k = 0;
    N.forEach(r => {
        const key = ky(r, c1), o = old.get(key);
        r.o = o;
        if (!o)
            a++;
        else if (o.t !== r.t)
            b++;
        else
            k++;
        old.delete(key);
    });
    if (!N.length) {
        ST.PL = null;
        $('#im-ok').hidden = true;
        $('#im-s').textContent =
            '英文が1文も見つかりません。「英文の列」の選択と、「1行目は見出し」を確認してください。';
        return;
    }
    ST.PL = {
        N,
        cfg: {
            src: ST.SRC,
            en,
            id,
            disp,
            head: disp.map(j => (h ? (ST.RAW[0][j] || '').trim() : '列' + colN(j))),
        },
        newm: ST.NEWM,
        book: ST.NEWM ? null : ST.CUR,
        lu: ST.LU,
    };
    $('#im-s').textContent =
        `${N.length}文を読み込みます（新規${a}・変更${b}（状態を破棄）・削除${old.size}・維持${k}）`;
    $('#im-ok').hidden = false;
}
export function apply() {
    const PL = ST.PL;
    if (!PL)
        return;
    if (PL.newm !== ST.NEWM || (!PL.newm && (PL.book !== ST.CUR || PL.lu !== ST.LU))) {
        ST.PL = null;
        $('#im-ok').hidden = true;
        $('#im-s').textContent =
            '読み込んだあとに、リーディングリストが切り替わったか、ほかの画面で取り込み直されました。もう一度「読み込み」を押してください。';
        return;
    }
    if (ST.NEWM) {
        const id = Date.now().toString(36), nm = $('#im-n').value.trim() || '新しいリーディングリスト';
        ST.S = PL.N.map(r => mk(r));
        ST.CFG = PL.cfg;
        ST.LU = Date.now();
        ST.LS = 0;
        ST.LT = 0;
        ST.CUR = id;
        save();
        ST.IDX.push({
            id,
            name: nm,
            n: ST.S.length,
            p: ST.CURF,
            cd: Date.now(),
            rd: Date.now(),
            ts: Date.now(),
            ord: Date.now(),
        });
        saveIdx();
        ST.PL = null;
        $('#im').hidden = true;
        ST.CUR = null;
        openBook(id);
        return;
    }
    ST.S = PL.N.map(r => {
        const s = mk(r);
        if (r.o && r.o.t === r.t) {
            s.b = r.o.b;
            s.open = r.o.open;
        }
        return s;
    });
    ST.CFG = PL.cfg;
    ST.LU = Date.now();
    ST.U = [];
    ST.R = [];
    ST.PL = null;
    $('#im').hidden = true;
    const e = ST.IDX.find(b => b.id === ST.CUR), nm = $('#im-n').value.trim();
    if (e) {
        e.n = ST.S.length;
        if (nm)
            e.name = nm;
        e.ts = Date.now();
        saveIdx();
        $('#bt').textContent = e.name;
    }
    render();
}
// 文字コードの判定：先頭の印（BOM）でUTF-16（LE/BE）、印がなくてもUTF-16らしい並びならUTF-16。それ以外はUTF-8、だめならShift_JIS
export function decodeText(buf) {
    const u = new Uint8Array(buf), D = (e, o) => new TextDecoder(e, o).decode(buf);
    if (u[0] === 0xff && u[1] === 0xfe)
        return D('utf-16le');
    if (u[0] === 0xfe && u[1] === 0xff)
        return D('utf-16be');
    if (u.length >= 4 && u[0] && !u[1] && u[2] && !u[3])
        return D('utf-16le');
    if (u.length >= 4 && !u[0] && u[1] && !u[2] && u[3])
        return D('utf-16be');
    try {
        return D('utf-8', { fatal: true });
    }
    catch (e) {
        return D('shift_jis');
    }
}
export const gmsg = (t) => {
    $('#gs-m').textContent = t || '';
};
/** URL（またはID）からスプレッドシートのIDを取り出す */
export const sid = (u) => {
    const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(u) || /^([a-zA-Z0-9_-]{20,})$/.exec(u.trim());
    return m && m[1];
};
/** シートの値を、タブ区切りの文字列にする（必要なら引用符で囲む） */
export const tsv = (rows) => rows
    .map(r => r
    .map(c => {
    const s = String(c);
    return /[\t\n\r"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
})
    .join('\t'))
    .join('\n');
export function gsPre(s) {
    $('#gs-u').value = s ? 'https://docs.google.com/spreadsheets/d/' + s.id + '/edit' : '';
    $('#gs-tl').hidden = true;
    $('#gs-go').hidden = true;
    $('#gs-re').hidden = !s;
    if (s)
        $('#gs-re').textContent = '前回のシート「' + s.title + '」から再取得';
    ST.SRC = null;
    gmsg('');
    gst();
}
export async function loadSheet(id, title, name) {
    const g = ST.IMG;
    const d = await gj('https://sheets.googleapis.com/v4/spreadsheets/' +
        id +
        '/values/' +
        encodeURIComponent("'" + title.replace(/'/g, "''") + "'") +
        '?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE');
    if (g !== ST.IMG)
        return;
    if (!d.values || !d.values.length) {
        gmsg('そのシートにはデータがありません。');
        return;
    }
    $('#im-t').value = tsv(d.values);
    ST.FF = false;
    ST.HT = false;
    $('#im-dl').value = '\t';
    read();
    ST.SRC = { id, title };
    const n = $('#im-n');
    if (name && (!n.value || n.value === ST.AUTO))
        n.value = ST.AUTO = name;
    gmsg('');
    $('#im-s').textContent =
        d.values.length + '行を読み込みました。列の割り当てを確認して、「読み込み」を押してください。';
}
/** シート関係の操作を実行し、失敗したら案内を出す（古い回の失敗は出さない） */
export const guard = async (f) => {
    const g = ST.IMG;
    try {
        gmsg('');
        await f();
    }
    catch (e) {
        if (e.message !== SUP && g === ST.IMG)
            gmsg(e.message || String(e));
    }
};
// 画面の操作の受け付けなど（main.js から1回だけ呼ぶ）
export function init() {
    $('#im-open').onclick = () => {
        ST.NEWM = false;
        resetIm();
        gsPre(ST.CFG.src);
        {
            const e = ST.IDX.find(b => b.id === ST.CUR);
            $('#im-n').value = ST.AUTO = e ? e.name : '';
        }
        $('#im-rn').hidden = false;
        $('#pn').hidden = true;
        $('#st').setAttribute('aria-expanded', 'false');
        $('#im').hidden = false;
        hpush('im');
    };
    $('#im-x').onclick = () => {
        $('#im').hidden = true;
        resetIm();
    };
    $('#im-t').oninput = e => {
        ST.SRC = null;
        if (/paste|drop|cut/i.test(e.inputType || '')) {
            $('#im-dl').value = '';
            ST.FF = false;
            ST.HT = false;
        }
        read();
    };
    $('#im-h').onchange = () => {
        ST.HT = true;
        read();
    };
    $('#im-dl').onchange = read;
    $('#im-go').onclick = plan;
    $('#im-ok').onclick = apply;
    $('#im-m').onchange = () => {
        $('#im-ok').hidden = true;
        ST.PL = null;
    };
    $('#im-f').onchange = () => {
        const inp = $('#im-f'), f = inp.files?.[0];
        if (!f)
            return;
        const g = ST.IMG;
        setTimeout(() => {
            inp.value = '';
        }, 0);
        f.arrayBuffer().then(b => {
            if (g !== ST.IMG)
                return;
            ST.SRC = null;
            ST.FF = true;
            ST.HT = false;
            $('#im-dl').value = '';
            $('#im-t').value = decodeText(b);
            {
                const n = $('#im-n'), nm = f.name.replace(/\.[^.]+$/, '');
                if (!n.value || n.value === ST.AUTO)
                    n.value = ST.AUTO = nm;
            }
            read();
        });
    };
    $('#im-rn').onclick = () => {
        const e = ST.IDX.find(b => b.id === ST.CUR), nm = $('#im-n').value.trim();
        if (e && nm) {
            e.name = nm;
            e.ts = Date.now();
            saveIdx();
            $('#bt').textContent = nm;
            ST.AUTO = nm;
        }
        $('#im').hidden = true;
        resetIm();
    };
    $('#new').onclick = () => {
        ST.NEWM = true;
        resetIm();
        gsPre(null);
        $('#im-rn').hidden = true;
        $('#im-n').value = ST.AUTO = '';
        $('#im').hidden = false;
        hpush('im');
    };
    $('#gs-login').onclick = () => guard(async () => {
        await gtoken(true);
    });
    $('#gs-tabs').onclick = () => guard(async () => {
        const g = ST.IMG;
        const id = sid($('#gs-u').value);
        if (!id) {
            gmsg('スプレッドシートのURLを入力してください。');
            return;
        }
        const d = await gj('https://sheets.googleapis.com/v4/spreadsheets/' +
            id +
            '?fields=properties.title,sheets.properties(sheetId,title)');
        if (g !== ST.IMG)
            return;
        const gid = (/[#&?]gid=(\d+)/.exec($('#gs-u').value) || [])[1], sel = $('#gs-sel');
        sel.innerHTML = d.sheets
            .map(s => `<option value="${esc(s.properties.title)}"${String(s.properties.sheetId) === gid ? ' selected' : ''}>${esc(s.properties.title)}</option>`)
            .join('');
        ST.GSID = id;
        ST.GSN = d.properties.title;
        $('#gs-tl').hidden = false;
        $('#gs-go').hidden = false;
    });
    $('#gs-go').onclick = () => guard(() => loadSheet(ST.GSID, $('#gs-sel').value, ST.GSN));
    $('#gs-re').onclick = () => guard(async () => {
        const s = ST.CFG.src;
        if (s)
            await loadSheet(s.id, s.title, '');
    });
}
