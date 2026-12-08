// 本の画面：描画、分割・移動・再結合、元に戻す、ページめくり、検索、効果音、設定
import { hpush } from './history.js';
import { O, ST, norm, save } from './state.js';
import { push } from './sync.js';
import { $, L, esc } from './util.js';
export function mark(i) {
    ST.LS = i;
    ST.LT = Date.now();
}
export function toLast() {
    const a = document.querySelectorAll('.sn')[ST.LS];
    if (ST.LT && a)
        a.scrollIntoView({ block: 'start' });
}
// 元に戻す履歴：1回の操作で変わった文だけを、[{i:文の番号, x:英文, f:変更前, t:変更後}] として記録する。
// 戻すときは、文が変更後のままのときだけ戻す（ほかの端末から届いた変更は戻さない）
export function commit(s, f) {
    const x = ST.S[s], fb = JSON.stringify(x.b);
    f();
    norm(x.b);
    const tb = JSON.stringify(x.b);
    if (fb !== tb) {
        ST.U.push([{ i: s, x: x.t, f: fb, t: tb }]);
        if (ST.U.length > 200)
            ST.U.shift();
        ST.R = [];
        x.u = Date.now();
    }
    renderS([s]);
}
export function hist(e, cur, to) {
    const t = Date.now(), ch = [];
    e.forEach(c => {
        const x = ST.S[c.i];
        if (x && x.t === c.x && JSON.stringify(x.b) === c[cur]) {
            x.b = JSON.parse(c[to]);
            x.u = t;
            x.pg = 0;
            if (!x.open) {
                x.open = true;
                x.v = t;
            }
            ch.push(c.i);
        }
    });
    return ch;
}
export function undo() {
    const e = ST.U.pop();
    if (!e)
        return;
    const ch = hist(e, 't', 'f');
    if (ch.length)
        ST.R.push(e);
    else
        note('ほかの端末で変更されたため、戻せませんでした');
    renderS(ch);
}
export function redo() {
    const e = ST.R.pop();
    if (!e)
        return;
    const ch = hist(e, 'f', 't');
    if (ch.length)
        ST.U.push(e);
    else
        note('ほかの端末で変更されたため、やり直せませんでした');
    renderS(ch);
}
export function note(m) {
    clearTimeout(ST.NT);
    $('#ms').textContent = m;
    ST.NT = setTimeout(() => {
        if (!(ST.SB || ST.SI))
            syncUI();
    }, 4000);
}
export const band = (i, d) => {
    const x = ST.S[i], n = x.x.length, p = x.pg || 0, off = d > 0 ? p >= n : p <= 0;
    return `<button class="pgb" data-s="${i}" data-d="${d}" aria-label="${d > 0 ? '次の列' : '前の列'}"${off ? ' disabled' : ''}>${d > 0 ? '▶' : '◀'}</button>`;
};
// ページめくり中の文（x.pg が1以上）だけに使う
export const cv = (x) => {
    const i = ST.S.indexOf(x), p = x.pg, n = x.x.length;
    return `<div class="cn">${esc(ST.CFG.head[p - 1] || '列' + p)}　${p + 1} / ${n + 1}</div><p class="ct">${esc(x.x[p - 1] || '（空）')}</p><button class="bk" data-s="${i}">元の英文に戻る</button>`;
};
export const art = (x, i) => `<article class="sn${x.open ? ' open' : ''}${x.pg ? ' pg' : ''}${x.open && x.x.length ? ' cx' : ''}${ST.LT && i === ST.LS ? ' last' : ''}"><button class="tg" data-t="${i}" aria-label="${x.open ? '折りたたむ' : '展開する'}">${x.open ? '⊖' : '⊕'}</button>${x.pg ? band(i, -1) : ''}<div class="bd">` +
    (x.pg
        ? cv(x)
        : x.open
            ? x.b
                .map((b, k) => `<div class="blk" data-s="${i}" data-k="${k}" data-d="${b.d}">` +
                x.w
                    .slice(b.s, b.e)
                    .map((w, j) => wd(w, b.s + j))
                    .join(' ') +
                '</div>')
                .join('')
            : `<p class="flat">${O.find ? x.w.map((w, j) => wd(w, j)).join(' ') : x.w.map(w => esc(w)).join(' ')}</p>`) +
    '</div>' +
    (x.open && x.x.length ? band(i, 1) : '') +
    '</article>';
// ブロックの深さ（インデント）を、HTMLのstyle属性ではなくJSから指定する（CSPでstyle属性を禁止しているため）
export function depth(root) {
    root.querySelectorAll('.blk').forEach(e => e.style.setProperty('--d', e.dataset.d));
}
export function setInd(v) {
    O.ind = v;
    document.documentElement.style.setProperty('--ind', v + 'px');
}
export function render() {
    if (ST.P && !ST.P.drag) {
        clearTimeout(ST.P.tm);
        ST.P = null;
    }
    ST.S.forEach(x => {
        if (!x.open)
            x.pg = 0;
    });
    L.innerHTML = ST.S.map(art).join('');
    depth(L);
    done();
}
// 指定した文だけを描き直す（多数ある場合や、画面と文の数が合わないときは全体を描き直す）
export function renderS(a) {
    a = [...new Set(a)].filter(i => ST.S[i]);
    if (a.length > 40 || L.children.length !== ST.S.length)
        return render();
    const els = a.map(i => {
        const x = ST.S[i], old = L.children[i], ae = document.activeElement, sel = old.contains(ae)
            ? ae.classList.contains('tg')
                ? '.tg'
                : ae.classList.contains('pgb')
                    ? `.pgb[data-d="${ae.dataset.d}"]`
                    : ae.classList.contains('bk')
                        ? '.pgb[data-d="1"]'
                        : null
            : null;
        if (!x.open)
            x.pg = 0;
        const t = document.createElement('template');
        t.innerHTML = art(x, i);
        const n = t.content.firstElementChild;
        depth(n);
        L.replaceChild(n, old);
        if (sel) {
            let g = n.querySelector(sel);
            if (!g || g.disabled)
                g = n.querySelector('.pgb:not(:disabled)') || n.querySelector('.tg');
            g && g.focus();
        }
        return n;
    });
    markLast();
    done(els);
}
export function markLast() {
    const n = ST.LT && L.children[ST.LS];
    L.querySelectorAll('.sn.last').forEach(e => {
        if (e !== n)
            e.classList.remove('last');
    });
    if (n && !n.classList.contains('last'))
        n.classList.add('last');
}
export function done(els) {
    $('#un').disabled = !ST.U.length;
    $('#re').disabled = !ST.R.length;
    fit(els);
    save();
    push();
}
export function syncUI() {
    $('#fd').setAttribute('aria-pressed', String(O.find));
    $('#ms').textContent = O.find ? '単語をタップすると、辞書で検索します' : '';
}
export function fit(list) {
    const rs = [];
    (list || document.querySelectorAll('.sn.open')).forEach((sn) => {
        if (!sn.classList.contains('open'))
            return;
        const bs = sn.querySelectorAll('.blk');
        if (!bs.length)
            return;
        const a = sn.getBoundingClientRect(), c = (e) => {
            const r = e.getBoundingClientRect();
            return r.top + r.height / 2 - a.top;
        };
        rs.push([sn, bs[0], c(bs[bs.length - 1]), c(bs[0]) <= 63]);
    });
    rs.forEach(([sn, b0, tr, near]) => {
        sn.style.setProperty('--tr', tr + 'px');
        b0.classList.toggle('near', near);
    });
}
// 効果音：再生部品がOSに止められていたら（アプリが裏に回った、着信があった など）、再開してから鳴らす
export function snd() {
    try {
        ST.AC = ST.AC || new AudioContext();
        if (ST.AC.state !== 'running') {
            ST.AC.resume().then(beep, () => { });
            return;
        }
        beep();
    }
    catch (e) { }
}
export function beep() {
    try {
        const ac = ST.AC, t = ac.currentTime, n = ac.sampleRate * 0.14, buf = ac.createBuffer(1, n, ac.sampleRate), a = buf.getChannelData(0);
        for (let i = 0; i < n; i++)
            a[i] = (Math.random() * 2 - 1) * (1 - i / n);
        const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
        src.buffer = buf;
        f.type = 'bandpass';
        f.Q.value = 1.2;
        f.frequency.setValueAtTime(7000, t);
        f.frequency.exponentialRampToValueAtTime(1800, t + 0.14);
        g.gain.setValueAtTime(0.5, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        src.connect(f).connect(g).connect(ac.destination);
        src.start();
    }
    catch (e) { }
}
export function fx(r, s, k) {
    const d = document.createElement('i');
    d.className = 'cut';
    d.style.cssText = `left:${r.left - 2}px;top:${r.top - 8}px;height:${r.height + 16}px`;
    document.body.append(d);
    setTimeout(() => d.remove(), 500);
    const n = L.querySelector(`[data-s="${s}"][data-k="${k}"]`);
    n && n.classList.add('in');
}
export const lk = (w) => 'https://www.oxfordlearnersdictionaries.com/search/english/?q=' +
    encodeURIComponent(w.replace(/[^A-Za-z'’-]/g, '').toLowerCase());
export const wd = (w, i) => O.find
    ? `<a class="w" href="${lk(w)}" target="_blank" rel="noopener noreferrer" data-i="${i}">${esc(w)}</a>`
    : `<span class="w" data-i="${i}">${esc(w)}</span>`;
export function tap(s, k, i, el) {
    const b = ST.S[s].b[k];
    if (O.find)
        return;
    if (i <= b.s)
        return;
    const r = el.getBoundingClientRect();
    mark(s);
    commit(s, () => ST.S[s].b.splice(k, 1, { s: b.s, e: i, d: b.d }, { s: i, e: b.e, d: b.d + 1 }));
    if (O.fx)
        fx(r, s, k + 1);
    if (O.snd)
        snd();
}
// 設定はこの端末のブラウザにだけ保存する（同期はしない）
export function saveO() {
    try {
        localStorage.setItem('slr-opt', JSON.stringify({ snd: O.snd, fx: O.fx, ind: O.ind, fs: O.fs }));
    }
    catch (e) { }
}
export function setFs(v) {
    O.fs = v;
    document.documentElement.style.setProperty('--fs', v + 'px');
}
export function applyO(o) {
    o = o && typeof o === 'object' ? o : {};
    const num = (v, a, b, d) => Number.isFinite(+v) && v !== null && v !== '' ? Math.min(b, Math.max(a, +v)) : d;
    O.snd = o.snd !== false;
    O.fx = o.fx !== false;
    setInd(num(o.ind, 12, 48, 24));
    setFs(num(o.fs, 14, 32, 18));
    $('#o-snd').checked = O.snd;
    $('#o-fx').checked = O.fx;
    $('#o-ind').value = String(O.ind);
    $('#o-fs').value = String(O.fs);
}
// 同期データの上限（文字数）。端末の保存容量に合わせた値
export function rdr(n = 0) {
    if (ST.P && n < 15)
        setTimeout(() => rdr(n + 1), 400);
    else
        render();
}
// 画面の操作の受け付けなど（main.js から1回だけ呼ぶ）
export function init() {
    L.addEventListener('click', e => {
        const g = e.target.closest('.pgb,.bk');
        if (g && !g.disabled) {
            const x = ST.S[+g.dataset.s];
            x.pg = g.classList.contains('bk') ? 0 : Math.max(0, Math.min(x.x.length, (x.pg || 0) + +g.dataset.d));
            renderS([+g.dataset.s]);
            return;
        }
        const t = e.target.closest('.tg');
        if (t) {
            const x = ST.S[+t.dataset.t];
            x.open = !x.open;
            x.v = Date.now();
            if (x.open)
                mark(+t.dataset.t);
            renderS([+t.dataset.t]);
            return;
        }
        if (O.find && e.target.closest('a.w')) {
            O.find = false;
            setTimeout(() => {
                syncUI();
                render();
            }, 0);
        }
    });
    L.addEventListener('pointerdown', e => {
        if (ST.P) {
            clearTimeout(ST.P.tm);
            const d = ST.P.drag;
            ST.P = null;
            if (d)
                render();
        }
        const el = e.target.closest('.blk');
        if (!el || e.button > 0)
            return;
        ST.P = {
            el,
            s: +el.dataset.s,
            k: +el.dataset.k,
            x: e.clientX,
            y: e.clientY,
            id: e.pointerId,
            drag: false,
            mouse: e.pointerType === 'mouse',
            w: e.target.closest('.w'),
            dir: 0,
            mg: false,
        };
        ST.P.tm = setTimeout(() => {
            if (!ST.P || ST.P.k === 0)
                return;
            ST.P.drag = true;
            ST.P.el.classList.add('lift');
            try {
                ST.P.el.setPointerCapture(ST.P.id);
            }
            catch (x) { }
            navigator.vibrate && navigator.vibrate(12);
        }, 350);
    });
    L.addEventListener('pointermove', e => {
        if (!ST.P)
            return;
        const dx = e.clientX - ST.P.x, dy = e.clientY - ST.P.y;
        if (!ST.P.drag) {
            if (ST.P.mouse && ST.P.k > 0 && Math.hypot(dx, dy) > 5) {
                clearTimeout(ST.P.tm);
                ST.P.drag = true;
                ST.P.el.classList.add('lift');
                try {
                    ST.P.el.setPointerCapture(ST.P.id);
                }
                catch (x) { }
            }
            else {
                if (Math.hypot(dx, dy) > 14) {
                    clearTimeout(ST.P.tm);
                    ST.P = null;
                }
                return;
            }
        }
        const b = ST.S[ST.P.s] && ST.S[ST.P.s].b, cur = b && b[ST.P.k], pv = b && b[ST.P.k - 1], pe = L.querySelector(`[data-s="${ST.P.s}"][data-k="${ST.P.k - 1}"]`);
        if (!cur || !pv || !pe) {
            clearTimeout(ST.P.tm);
            const d = ST.P.drag;
            ST.P = null;
            if (d)
                render();
            return;
        }
        const pr = pe.getBoundingClientRect();
        ST.P.mg = e.clientX >= pr.left && e.clientX <= pr.right && e.clientY >= pr.top && e.clientY <= pr.bottom;
        let dir = dx <= -30 ? -1 : dx >= 30 ? 1 : 0;
        const nd = cur.d + dir;
        if (nd < 0 || nd > pv.d + 1)
            dir = 0;
        ST.P.dir = ST.P.mg ? 0 : dir;
        ST.P.el.style.transform = `translate(${dx}px,${dy}px)`;
        ST.P.el.dataset.h = ST.P.mg ? '再結合' : ST.P.dir < 0 ? '下へ' : ST.P.dir > 0 ? 'インデント' : '';
        if (!ST.P.el.dataset.h)
            delete ST.P.el.dataset.h;
    });
    L.addEventListener('pointerup', () => {
        if (!ST.P)
            return;
        clearTimeout(ST.P.tm);
        const p = ST.P;
        ST.P = null;
        if (p.drag) {
            if (p.mg)
                commit(p.s, () => {
                    const b = ST.S[p.s].b;
                    b.splice(p.k - 1, 2, { s: b[p.k - 1].s, e: b[p.k].e, d: b[p.k - 1].d });
                });
            else if (p.dir)
                commit(p.s, () => {
                    const b = ST.S[p.s].b, d0 = b[p.k].d;
                    for (let j = p.k; j < b.length && (j === p.k || b[j].d > d0); j++)
                        b[j].d += p.dir;
                });
            else
                renderS([p.s]);
            return;
        }
        if (p.w)
            tap(p.s, p.k, +p.w.dataset.i, p.w);
    });
    L.addEventListener('pointercancel', () => {
        if (ST.P) {
            clearTimeout(ST.P.tm);
            ST.P = null;
            render();
        }
    });
    L.addEventListener('lostpointercapture', () => {
        if (ST.P && ST.P.drag) {
            clearTimeout(ST.P.tm);
            ST.P = null;
            render();
        }
    });
    addEventListener('blur', () => {
        if (ST.P) {
            clearTimeout(ST.P.tm);
            ST.P = null;
            render();
        }
    });
    L.addEventListener('touchmove', e => {
        if (ST.P && ST.P.drag)
            e.preventDefault();
    }, { passive: false });
    L.addEventListener('contextmenu', e => {
        if (e.target.closest('.blk'))
            e.preventDefault();
    });
    $('#un').onclick = undo;
    $('#re').onclick = redo;
    $('#fd').onclick = () => {
        O.find = !O.find;
        syncUI();
        render();
    };
    $('#st').onclick = () => {
        const p = $('#pn');
        p.hidden = !p.hidden;
        $('#st').setAttribute('aria-expanded', String(!p.hidden));
        if (!p.hidden)
            hpush('pn');
    };
    document.addEventListener('pointerdown', e => {
        const p = $('#pn');
        if (!p.hidden && !p.contains(e.target) && !$('#st').contains(e.target)) {
            p.hidden = true;
            $('#st').setAttribute('aria-expanded', 'false');
        }
    });
    addEventListener('resize', () => fit());
    {
        let o = null;
        try {
            o = JSON.parse(localStorage.getItem('slr-opt') ?? 'null');
        }
        catch (e) { }
        applyO(o);
    }
    $('#o-snd').onchange = e => {
        O.snd = e.target.checked;
        saveO();
    };
    $('#o-fx').onchange = e => {
        O.fx = e.target.checked;
        saveO();
    };
    $('#o-ind').oninput = e => {
        setInd(+e.target.value);
        saveO();
        if (!ST.IR)
            ST.IR = requestAnimationFrame(() => {
                ST.IR = 0;
                render();
            });
    };
    $('#o-fs').oninput = e => {
        setFs(+e.target.value);
        saveO();
        fit();
    };
    document.addEventListener('keydown', e => {
        if (!(e.ctrlKey || e.metaKey) ||
            $('#app').hidden ||
            e.target.closest('#im,textarea,select,input[type=text],input[type=url]'))
            return;
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) {
            e.preventDefault();
            undo();
        }
        else if (k === 'y' || (k === 'z' && e.shiftKey)) {
            e.preventDefault();
            redo();
        }
    });
}
