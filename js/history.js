// 「戻る」操作：画面を開くたびに履歴へ記録し、「戻る」でいちばん上の画面を閉じる
import { resetIm } from './importer.js';
import { ent, par, renderTop, showTop } from './library.js';
import { ST } from './state.js';
import { $ } from './util.js';
// 記録するのは、本・取り込み画面・設定・フォルダ。ボタンで閉じた画面の履歴は残るので、「戻る」のときに、すでに閉じている分は飛ばして次を閉じる
// RUN：ページを読み込んだ回ごとの印。再読み込みの前に記録した履歴は、この印が違うので見分けて飛ばす
export const HS = [], RUN = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export function hpush(n) {
    HS.push(n);
    try {
        history.pushState({ slr: HS.length, run: RUN }, '');
    }
    catch (e) { }
}
export function isOpen(n) {
    return n === 'im'
        ? !$('#im').hidden
        : n === 'pn'
            ? !$('#pn').hidden
            : n === 'book'
                ? !!ST.CUR
                : n === 'f'
                    ? ST.CURF !== 'root'
                    : false;
}
export function closeLayer(n) {
    if (n === 'im') {
        $('#im').hidden = true;
        resetIm();
    }
    else if (n === 'pn') {
        $('#pn').hidden = true;
        $('#st').setAttribute('aria-expanded', 'false');
    }
    else if (n === 'book')
        showTop();
    else if (n === 'f') {
        const c = ent(ST.CURF);
        ST.CURF = c ? par(c) : 'root';
        ST.SORTM = false;
        ST.RN = null;
        ST.MV = null;
        renderTop();
    }
}
// 画面の操作の受け付けなど（main.js から1回だけ呼ぶ）
export function init() {
    addEventListener('popstate', e => {
        const st = e.state;
        if (!st || st.run !== RUN) {
            history.back();
            return;
        }
        const d = st.slr || 0;
        if (d >= HS.length)
            return;
        let done = false;
        while (HS.length > d) {
            const n = HS.pop();
            if (isOpen(n)) {
                closeLayer(n);
                done = true;
            }
        }
        if (!done && HS.length)
            history.back();
    });
    try {
        history.replaceState({ slr: 0, run: RUN }, '');
    }
    catch (e) { }
}
