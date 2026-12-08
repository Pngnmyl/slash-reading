// リーディングリスト一覧：フォルダ、並び替え、名前変更、移動、削除、本の開閉、起動時の準備
import { hpush } from './history.js';
import { resetIm } from './importer.js';
import { render, toLast } from './reader.js';
import { ST, loadBook, sampleS, save, saveFail, showSF } from './state.js';
import { MAXP, payload, pushIdx, setSync, subscribeBook } from './sync.js';
import { $, esc } from './util.js';
export function saveIdx() {
    try {
        localStorage.setItem('slr-idx', JSON.stringify(ST.IDX));
        if (ST.SI) {
            ST.SI = false;
            showSF();
        }
    }
    catch (e) {
        saveFail('i');
    }
    pushIdx();
}
// 一覧の合わせ込み：項目ごとに更新時刻（ts）の新しいほうを採用し、最後に読んだ時刻（rd）は大きいほう。何か変わればtrue
// 一覧が外（ほかのタブ・端末）から変わったあと：開いている本が削除されていれば、知らせて一覧へ戻す。
// 名前の入力中・移動先の選択中は、入力が消えないよう描き直さない（保存・取消・移動のときに最新を描く）
export function afterIdx() {
    if (ST.CUR && (ent(ST.CUR) || {}).del) {
        $('#im').hidden = true;
        resetIm();
        showTop();
        topNote('開いていたリーディングリストは、ほかの画面で削除されました。');
        return;
    }
    if (!$('#top').hidden) {
        if (!(ST.RN || ST.MV))
            renderTop();
    }
    else {
        const b = ent(ST.CUR);
        if (b)
            $('#bt').textContent = b.name;
    }
}
export function topNote(m) {
    clearTimeout(ST.TN);
    $('#tnote').textContent = m;
    ST.TN = setTimeout(() => {
        $('#tnote').textContent = '';
    }, 8000);
}
export function mergeIdx(books) {
    const m = new Map(ST.IDX.map(b => [b.id, b]));
    let c = false;
    books.forEach(b => {
        if (!b || !b.id)
            return;
        const o = m.get(b.id), rd = Math.max((o && o.rd) || 0, b.rd || 0);
        if (!o || (b.ts || 0) > (o.ts || 0)) {
            m.set(b.id, b);
            c = true;
        }
        const w = m.get(b.id);
        if (rd && w.rd !== rd) {
            w.rd = rd;
            c = true;
        }
    });
    ST.IDX = [...m.values()];
    return c;
}
export const ent = (id) => ST.IDX.find(b => b.id === id);
export const par = (b) => b.p || 'root';
export const kids = (pid) => ST.IDX.filter(b => !b.del && b.id !== 'root' && par(b) === pid);
export const rdOf = (b, d = 0) => b.k === 'f'
    ? d > 40
        ? b.cd || 0
        : Math.max(b.cd || 0, ...kids(b.id).map(x => rdOf(x, d + 1)))
    : b.rd || b.cd || 0;
// 親が存在しない、削除済み、または循環しているものを、ルートへ戻す（2台で別々に移動したときの対策）
export function fixIdx() {
    const t = Date.now();
    ST.IDX.forEach(b => {
        if (b.id === 'root' || b.del)
            return;
        let e = b, n = 0;
        while (e && par(e) !== 'root' && n < 60) {
            e = ent(par(e));
            n++;
            if (e && e.del)
                e = null;
        }
        if (!e || n >= 60) {
            b.p = 'root';
            b.ts = t;
        }
    });
}
export function sortKids(pid) {
    const so = (ent(pid) || {}).so || 'read', f = {
        read: (x, y) => rdOf(y) - rdOf(x),
        date: (x, y) => (y.cd || 0) - (x.cd || 0),
        name: (x, y) => x.name.localeCompare(y.name, 'ja'),
        manual: (x, y) => (x.ord ?? x.cd ?? 0) - (y.ord ?? y.cd ?? 0),
    }[so] || (() => 0);
    return kids(pid).sort(f);
}
export const path = (id) => {
    const a = [];
    let e = ent(id), n = 0;
    while (e && e.id !== 'root' && n++ < 60) {
        a.unshift(e.name);
        e = ent(par(e));
    }
    return a.join(' / ');
};
export function descIds(id, seen = new Set()) {
    if (seen.has(id))
        return [];
    seen.add(id);
    const r = [id];
    ST.IDX.filter(b => !b.del && b.id !== 'root' && par(b) === id).forEach(b => r.push(...descIds(b.id, seen)));
    return r;
}
export function renderTop() {
    if (ST.CURF !== 'root') {
        const c = ent(ST.CURF);
        if (!c || c.del)
            ST.CURF = 'root';
    }
    const so = (ent(ST.CURF) || {}).so || 'read';
    $('#crumb').hidden = ST.CURF === 'root';
    $('#cp').textContent = path(ST.CURF);
    $('#so').value = so;
    if (so !== 'manual')
        ST.SORTM = false;
    $('#srt').hidden = so !== 'manual';
    $('#srt').textContent = ST.SORTM ? '完了' : '手動で並び替え';
    const bs = sortKids(ST.CURF);
    $('#tl').innerHTML = bs.length
        ? bs
            .map(b => {
            const fd = b.k === 'f', nm = esc(b.name), bid = esc(b.id), pre = fd ? '▸ ' : '';
            if (ST.SORTM)
                return `<div class="bk2"><div class="bo"><b>${pre}${nm}</b></div><button class="bd2" data-up="${bid}" aria-label="上へ">▲</button><button class="bd2" data-dn="${bid}" aria-label="下へ">▼</button></div>`;
            if (ST.RN === b.id)
                return `<div class="bk2"><input class="rn" id="rn" value="${esc(b.name)}"><button class="bd2" data-sv="${bid}">保存</button><button class="bd2" data-cc="1">取消</button></div>`;
            if (ST.MV === b.id) {
                const ex = fd ? descIds(b.id) : [b.id], ops = [
                    ['root', 'ルート'],
                    ...ST.IDX.filter(x => !x.del && x.k === 'f' && x.id !== 'root' && !ex.includes(x.id)).map(x => [x.id, path(x.id)]),
                ];
                return `<div class="bk2"><select class="rn" id="mvs">${ops.map(([v, t]) => `<option value="${esc(v)}"${v === par(b) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select><button class="bd2" data-mo="${bid}">移動</button><button class="bd2" data-cc="1">取消</button></div>`;
            }
            return `<div class="bk2"><button class="bo" data-${fd ? 'f' : 'o'}="${bid}"><b>${pre}${nm}</b><span>${fd ? kids(b.id).length + '件' : (b.n || 0) + '文'}</span></button><button class="bd2" data-r="${bid}">名前変更</button><button class="bd2" data-mv="${bid}">移動</button><button class="bd2" data-x="${bid}"${fd ? ' data-fd="1"' : ''}>削除</button></div>`;
        })
            .join('')
        : '<p class="hint">ここにはまだ何もありません。「新しいフォルダ」や「新しいリーディングリストを取り込む」で追加してください。</p>';
    if (ST.RN) {
        const i = $('#rn');
        i && i.focus();
    }
}
export function mv(id, d) {
    const bs = sortKids(ST.CURF), t = Date.now();
    bs.forEach((b, k) => {
        if (b.ord !== k) {
            b.ord = k;
            b.ts = t;
        }
    });
    const i = bs.findIndex(b => b.id === id), j = i + d;
    if (i < 0 || j < 0 || j >= bs.length)
        return;
    const a = bs[i], c = bs[j];
    a.ord = j;
    c.ord = i;
    a.ts = c.ts = t;
    saveIdx();
    renderTop();
}
export function openBook(id) {
    ST.RN = null;
    ST.MV = null;
    if (ST.CUR)
        save();
    if (ST.UNSUB) {
        ST.UNSUB();
        ST.UNSUB = null;
    }
    ST.CUR = id;
    loadBook(id);
    ST.U = [];
    ST.R = [];
    ST.LAST = '';
    ST.READY = false;
    ST.REF = null;
    if (ST.COL)
        subscribeBook();
    else
        setSync('この端末のみ');
    const e = ST.IDX.find(b => b.id === id);
    if (e) {
        e.rd = Date.now();
        saveIdx();
    }
    $('#bt').textContent = e ? e.name : '';
    $('#top').hidden = true;
    $('#app').hidden = false;
    $('#bar').hidden = false;
    render();
    scrollTo(0, 0);
    setTimeout(toLast, 100);
    hpush('book');
}
export function showTop() {
    if (ST.CUR) {
        const e0 = ent(ST.CUR);
        clearTimeout(ST.pend);
        if (e0 && e0.del) {
            try {
                localStorage.removeItem('slr-b-' + ST.CUR);
            }
            catch (x) { }
            if (ST.COL)
                ST.COL.doc(ST.CUR === 'main' ? 'library' : 'b-' + ST.CUR)
                    .delete()
                    .then(() => {
                    e0.gone = true;
                })
                    .catch(() => { });
        }
        else {
            if (e0) {
                e0.rd = Date.now();
                saveIdx();
            }
            save();
            const r = ST.REF, p = JSON.stringify(payload());
            if (r && ST.READY && p !== ST.LAST && p.length <= MAXP) {
                ST.LAST = p;
                r.set(JSON.parse(p)).catch(() => { });
            }
        }
    }
    if (ST.UNSUB) {
        ST.UNSUB();
        ST.UNSUB = null;
    }
    ST.CUR = null;
    ST.REF = null;
    ST.READY = false;
    ST.S = [];
    ST.U = [];
    ST.R = [];
    $('#app').hidden = true;
    $('#bar').hidden = true;
    $('#pn').hidden = true;
    $('#top').hidden = false;
    renderTop();
    scrollTo(0, 0);
}
export function delBook(id) {
    const ids = descIds(id), t = Date.now();
    ids.forEach(i => {
        const e = ent(i);
        if (!e)
            return;
        e.del = true;
        e.ts = t;
        if (e.k !== 'f') {
            try {
                localStorage.removeItem('slr-b-' + i);
            }
            catch (x) { }
            if (ST.COL)
                ST.COL.doc(i === 'main' ? 'library' : 'b-' + i)
                    .delete()
                    .then(() => {
                    e.gone = true;
                })
                    .catch(() => { });
        }
    });
    saveIdx();
    renderTop();
}
export function boot() {
    let ix = [];
    try {
        ix = JSON.parse(localStorage.getItem('slr-idx') ?? 'null') || [];
    }
    catch (e) { }
    if (!ix.length) {
        let old = null;
        try {
            old = JSON.parse(localStorage.getItem('slr1') ?? 'null');
        }
        catch (e) { }
        const t = Date.now();
        if (old && old.S && old.S.length) {
            try {
                localStorage.setItem('slr-b-main', JSON.stringify(old));
            }
            catch (e) { }
            ix = [{ id: 'main', name: '取り込んだリーディングリスト', n: old.S.length, ts: t }];
        }
        else {
            sampleS();
            ST.CUR = 'sample';
            save();
            ST.CUR = null;
            ix = [{ id: 'sample', name: 'サンプル（英文3文）', n: ST.S.length, ts: t }];
            ST.S = [];
        }
    }
    ST.IDX = ix;
    ST.IDX.forEach(b => {
        if (b.cd == null)
            b.cd = b.ts || 0;
    });
    fixIdx();
    saveIdx();
    showTop();
}
// 画面の操作の受け付けなど（main.js から1回だけ呼ぶ）
export function init() {
    $('#tl').onclick = e => {
        const g = (a) => e.target.closest('[' + a + ']');
        let t;
        if ((t = g('data-o'))) {
            openBook(t.dataset.o);
            return;
        }
        if ((t = g('data-f'))) {
            ST.CURF = t.dataset.f;
            ST.SORTM = false;
            renderTop();
            hpush('f');
            return;
        }
        if ((t = g('data-r'))) {
            ST.RN = t.dataset.r;
            ST.MV = null;
            renderTop();
            return;
        }
        if ((t = g('data-mv'))) {
            ST.MV = t.dataset.mv;
            ST.RN = null;
            renderTop();
            return;
        }
        if ((t = g('data-mo'))) {
            const b = ent(t.dataset.mo);
            if (b) {
                b.p = $('#mvs').value;
                b.ts = Date.now();
                fixIdx();
                saveIdx();
            }
            ST.MV = null;
            renderTop();
            return;
        }
        if (g('data-cc')) {
            ST.RN = null;
            ST.MV = null;
            renderTop();
            return;
        }
        if ((t = g('data-sv'))) {
            const sv = t.dataset.sv, b = ST.IDX.find(b => b.id === sv), v = $('#rn').value.trim();
            if (b && v) {
                b.name = v;
                b.ts = Date.now();
                saveIdx();
            }
            ST.RN = null;
            renderTop();
            return;
        }
        if ((t = g('data-up'))) {
            mv(t.dataset.up, -1);
            return;
        }
        if ((t = g('data-dn'))) {
            mv(t.dataset.dn, 1);
            return;
        }
        const x = g('data-x');
        if (!x)
            return;
        if (!x.dataset.sure) {
            x.dataset.sure = '1';
            x.textContent = x.dataset.fd ? '中身ごと削除？' : '本当に削除';
            setTimeout(() => {
                if (x.isConnected) {
                    delete x.dataset.sure;
                    x.textContent = '削除';
                }
            }, 3000);
            return;
        }
        delBook(x.dataset.x);
    };
    $('#tl').onkeydown = e => {
        if (e.target.id !== 'rn')
            return;
        if (e.key === 'Enter') {
            const s = $('#tl [data-sv]');
            s && s.click();
        }
        else if (e.key === 'Escape') {
            ST.RN = null;
            renderTop();
        }
    };
    $('#srt').onclick = () => {
        ST.SORTM = !ST.SORTM;
        ST.RN = null;
        renderTop();
    };
    $('#bl').onclick = showTop;
    $('#so').onchange = e => {
        let f = ent(ST.CURF);
        if (!f) {
            f = { id: 'root', k: 'f', name: 'ルート' };
            ST.IDX.push(f);
        }
        f.so = e.target.value;
        f.ts = Date.now();
        ST.SORTM = false;
        saveIdx();
        renderTop();
    };
    $('#nf').onclick = () => {
        const id = 'f' + Date.now().toString(36), t = Date.now();
        ST.IDX.push({ id, name: '新しいフォルダ', k: 'f', p: ST.CURF, cd: t, ts: t, so: 'read' });
        saveIdx();
        ST.RN = id;
        ST.MV = null;
        renderTop();
    };
    $('#upb').onclick = () => {
        const c = ent(ST.CURF);
        ST.CURF = c ? par(c) : 'root';
        ST.SORTM = false;
        renderTop();
    };
    $('#back').onclick = showTop;
}
