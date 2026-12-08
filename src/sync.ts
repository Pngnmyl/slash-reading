// 同期：Googleドライブ（アプリ専用領域）との読み書き、端末間・タブ間の合わせ込み
import { SUP, gtoken } from './google.js';
import { afterIdx, fixIdx, mergeIdx, saveIdx } from './library.js';
import { applyO, fit, markLast, rdr, render, renderS, toLast } from './reader.js';
import { ST, T, mk, save, vb } from './state.js';
import type { Entry, IndexDoc, Payload, SavedBook, Snapshot } from './types.js';
export const MAXP = 2000000;
// 押している間は描き直さない（最長約6秒）
export const setSync = (t: string) =>
  document.querySelectorAll('.sy').forEach(e => {
    e.textContent = '同期：' + t;
  });
export const syb = (t: string) =>
  document.querySelectorAll('.sybtn').forEach(e => {
    e.textContent = t;
  });
export const isSample = () => ST.S.length === T.length && ST.S.every((x, i) => x.t === T[i]);
export function payload(): Payload {
  if (!ST.LU && !isSample()) {
    ST.LU = Date.now();
    save();
  }
  return {
    lu: ST.LU,
    cfg: ST.CFG,
    lib: ST.S.map(x => ({ t: x.t, id: x.id, x: x.x, b: x.b, u: x.u, o: x.open, v: x.v })),
    ls: ST.LS,
    lt: ST.LT,
  };
}
export function push() {
  clearTimeout(ST.pend);
  ST.pend = null;
  if (!ST.REF || !ST.READY) return;
  ST.pend = setTimeout(doPush, 800);
}
export async function doPush() {
  ST.pend = null;
  // 文が1つもない＝この端末にまだ中身がない本。空の本を送って、ほかの端末の中身を消さない
  if (!ST.REF || !ST.READY || !ST.S.length) return;
  const p = JSON.stringify(payload());
  if (p === ST.LAST) return;
  if (p.length > MAXP) {
    setSync('データが大きすぎて同期できません');
    return;
  }
  ST.LAST = p;
  try {
    await ST.REF.set(JSON.parse(p));
    setSync('同期済み');
  } catch (e) {
    ST.LAST = '';
    syncErr(e);
  }
}
// アプリが裏に回る・閉じるときは、0.8秒待たずに送る（スマホは裏に回るとすぐ処理が止まるため）
export function flush() {
  if (ST.pend) {
    clearTimeout(ST.pend);
    doPush();
  }
}
// 中身の形は送る側で決まっているが、古い版や壊れたデータもあり得るため、値ごとに確かめて使う
export function remote(snap: Snapshot<Payload>) {
  if (snap.metadata.hasPendingWrites) return;
  if (!snap.exists) {
    ST.READY = true;
    if (!ST.S.length) {
      // 一覧には届いたが、本の中身はまだ（元の端末からの送信が終わっていない、失敗した など）。届くまで待つ
      setSync('このリーディングリストの中身は、まだ届いていません（元の端末で同期すると届きます）');
      return;
    }
    setSync('同期済み');
    push();
    return;
  }
  const d = snap.data();
  // 中身が壊れている、または空（古い版のアプリが送った空の本など）なら採用せず、この端末の内容で直す
  if (!Array.isArray(d.lib) || (!d.lib.length && ST.S.length)) {
    ST.READY = true;
    ST.LAST = '';
    push();
    return;
  }
  const p = JSON.stringify({ lu: d.lu, cfg: d.cfg, lib: d.lib, ls: d.ls, lt: d.lt });
  if ((d.lt || 0) > ST.LT) {
    ST.LS = d.ls || 0;
    ST.LT = d.lt;
    if (!ST.READY) setTimeout(toLast, 60);
  }
  ST.READY = true;
  if (p === ST.LAST) return;
  if (
    (d.lu || 0) > ST.LU ||
    !ST.S.length ||
    (isSample() && !(d.lib.length === ST.S.length && d.lib.every((r, i) => ST.S[i].t === r.t)))
  ) {
    if (ST.P) {
      clearTimeout(ST.P.tm);
      ST.P = null;
    }
    ST.S = d.lib.map((r, i) => {
      const s = mk(r);
      s.b = vb(r.b, s.w.length);
      s.u = r.u || 0;
      s.open = !!r.o;
      s.v = r.v || 0;
      return s;
    });
    ST.CFG = d.cfg;
    ST.LU = d.lu || 0;
    ST.U = [];
    ST.R = [];
    ST.LAST = p;
    setSync('同期済み');
    render();
  } else if ((d.lu || 0) < ST.LU) {
    ST.LAST = '';
    push();
  } else {
    // 文ごとに新しいほうを採用する。この端末のほうが新しい文があれば、送り直す
    // （ほかの端末が古い内容で上書きしたときに、この端末の変更が同期先から消えたままにならないように）
    let mine = false;
    d.lib.forEach((r, i) => {
      const s = ST.S[i];
      if (s && s.t === r.t) {
        if ((r.u || 0) > s.u) {
          if (ST.P && ST.P.s === i) {
            clearTimeout(ST.P.tm);
            ST.P = null;
          }
          s.b = vb(r.b, s.w.length);
          s.u = r.u;
        }
        if ((r.v || 0) > (s.v || 0) || ((r.v || 0) === (s.v || 0) && r.o && !s.open)) {
          s.open = !!r.o;
          s.v = r.v || 0;
        }
        if (s.u > (r.u || 0) || (s.v || 0) > (r.v || 0)) mine = true;
      }
    });
    if (mine) ST.LAST = '';
    setSync('同期済み');
    rdr();
  }
}
// 同じ端末のほかのタブが保存した本を合わせる。取り込みが新しければ丸ごと採用、同じなら文ごとに新しいほう
export function fromTab(j: SavedBook | null) {
  if (!j || !Array.isArray(j.S)) return;
  const lt = (j.LT || 0) > ST.LT;
  if (lt) {
    ST.LS = j.LS || 0;
    ST.LT = j.LT;
  }
  if ((j.LU || 0) > ST.LU) {
    if (ST.P) {
      clearTimeout(ST.P.tm);
      ST.P = null;
    }
    ST.S = j.S.map(r => {
      const s = mk(r);
      s.b = vb(r.b, s.w.length);
      s.u = r.u || 0;
      s.open = !!r.open;
      s.v = r.v || 0;
      return s;
    });
    ST.CFG = j.CFG || ST.CFG;
    ST.LU = j.LU;
    ST.U = [];
    ST.R = [];
    render();
    return;
  }
  if ((j.LU || 0) < ST.LU) {
    if (lt) markLast();
    return;
  }
  const ch: number[] = [];
  j.S.forEach((r, i) => {
    const s = ST.S[i];
    if (!s || !r || s.t !== r.t) return;
    let c = false;
    if ((r.u || 0) > s.u) {
      if (ST.P && ST.P.s === i) {
        clearTimeout(ST.P.tm);
        ST.P = null;
      }
      s.b = vb(r.b, s.w.length);
      s.u = r.u;
      c = true;
    }
    if ((r.v || 0) > (s.v || 0)) {
      s.open = !!r.open;
      s.v = r.v;
      c = true;
    }
    if (c) ch.push(i);
  });
  if (ch.length) renderS(ch);
  else if (lt) markLast();
}
export function pushIdx() {
  if (!ST.IREF || !ST.IREADY) return;
  const p = JSON.stringify(ST.IDX);
  if (p === ST.IL) return;
  ST.IL = p;
  ST.IREF.set({ books: JSON.parse(p) }).catch(() => {
    ST.IL = '';
  });
}
export function remoteIdx(snap: Snapshot<IndexDoc>) {
  if (snap.metadata.hasPendingWrites) return;
  ST.IREADY = true;
  setSync('同期済み');
  if (snap.exists && Array.isArray(snap.data().books)) {
    const books = snap.data().books;
    mergeIdx(books);
    fixIdx();
    // 合わせた結果が同期先の内容と違えば（この端末だけが知っている変更があれば）送る。同じなら送らない。
    // ほかの端末が古い一覧で上書きしても、この端末の変更（削除など）が同期先から消えたままにならないように
    ST.IL = sameIdx(ST.IDX, books) ? JSON.stringify(ST.IDX) : '';
    if (!ST.GONE) {
      ST.GONE = true;
      ST.IDX.filter(b => b.del && b.k !== 'f' && !b.gone).forEach(b =>
        ST.COL!.doc(b.id === 'main' ? 'library' : 'b-' + b.id)
          .delete()
          .then(() => {
            b.gone = true;
            try {
              localStorage.setItem('slr-idx', JSON.stringify(ST.IDX));
            } catch (e) {}
          })
          .catch(() => {}),
      );
    }
    ST.IDX.filter(b => b.del && b.id !== ST.CUR).forEach(b => {
      try {
        localStorage.removeItem('slr-b-' + b.id);
      } catch (e) {}
    });
    try {
      localStorage.setItem('slr-idx', JSON.stringify(ST.IDX));
    } catch (e) {}
    afterIdx();
  }
  pushIdx();
}
/** 2つの一覧が同じ内容か（項目の並び順や、項目の中の値の並び順の違いは無視する） */
export function sameIdx(a: Entry[], b: Entry[]) {
  const k = (l: Entry[]) =>
    l
      .map(e => JSON.stringify(e, Object.keys(e).sort()))
      .sort()
      .join('\n');
  return k(a) === k(b);
}
export function subscribeBook() {
  if (!ST.COL || !ST.CUR) return;
  ST.REF = ST.COL.doc(ST.CUR === 'main' ? 'library' : 'b-' + ST.CUR);
  setSync('接続中…');
  ST.UNSUB = ST.REF.onSnapshot(remote, syncErr);
  setTimeout(() => {
    if (!ST.READY && ST.REF) setSync('同期先に届いていません');
  }, 10000);
}
export const DR = 'https://www.googleapis.com/drive/v3/',
  DU = 'https://www.googleapis.com/upload/drive/v3/',
  POLL: (() => Promise<void>)[] = [];
// NOASK：ログイン窓を閉じたあと、この時刻まで自動では開かない
export async function dr(
  url: string,
  opt: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Response> {
  if (!(ST.TK && Date.now() < ST.TKX - 30000)) throw new Error('NEEDLOGIN');
  const r = await fetch(url, {
    ...opt,
    headers: { Authorization: 'Bearer ' + ST.TK, ...(opt.headers || {}) },
  });
  if (r.status === 401) {
    ST.TKX = 0;
    throw new Error('NEEDLOGIN');
  }
  if (!r.ok) throw new Error('Drive ' + r.status);
  return r;
}
export const DC = new Map<string, DDoc>();
export class DDoc {
  /** ファイル名 */
  declare n: string;
  /** DriveのファイルID（まだ分からなければ null） */
  declare id: string | null;
  /** 最後に読んだ・書いた版 */
  declare ver: string | null;
  /** 最後に知らせた状態（'e'：ある、'n'：ない） */
  declare st: 'e' | 'n' | null;
  /** 書き込みの順番待ち */
  declare q: Promise<unknown>;
  constructor(n: string) {
    this.n = n + '.json';
    this.id = null;
    this.ver = null;
    this.st = null;
    this.q = Promise.resolve();
  }
  // 同名ファイルが複数あるときは、いちばん古いものを使う（端末間で同じファイルを選ぶため）
  async fid(): Promise<string | null> {
    if (this.id) return this.id;
    const r = await (
      await dr(
        DR +
          'files?spaces=appDataFolder&pageSize=10&orderBy=createdTime&fields=files(id,createdTime)&q=' +
          encodeURIComponent("name='" + this.n + "' and trashed=false"),
      )
    ).json();
    return (this.id = (r.files && r.files[0] && r.files[0].id) || null);
  }
  // 書き込みは1件ずつ順番に実行する（同時実行による二重作成と、古い内容の上書きを防ぐ）
  set(o: unknown): Promise<void> {
    const run = () => this.put(o),
      p = this.q.then(run, run);
    this.q = p.catch(() => {});
    return p;
  }
  async put(o: unknown, retry = true): Promise<void> {
    const body = JSON.stringify(o);
    let id = await this.fid();
    try {
      if (!id) {
        const c = await (
          await dr(DR + 'files?fields=id', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: this.n, parents: ['appDataFolder'] }),
          })
        ).json();
        id = this.id = c.id;
      }
      const j = await (
        await dr(DU + 'files/' + id + '?uploadType=media&fields=id,version', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body,
        })
      ).json();
      this.id = j.id;
      this.ver = String(j.version);
    } catch (e) {
      if (retry && (e as Error).message === 'Drive 404') {
        this.id = null;
        this.ver = null;
        return this.put(o, false);
      }
      throw e;
    }
  }
  async delete() {
    await this.q.catch(() => {});
    const id = await this.fid();
    if (id) {
      await dr(DR + 'files/' + id, { method: 'DELETE' });
      this.id = null;
    }
  }
  async read(): Promise<unknown> {
    const id = await this.fid();
    if (!id) return null;
    let m;
    try {
      m = await (await dr(DR + 'files/' + id + '?fields=version')).json();
    } catch (e) {
      if ((e as Error).message === 'Drive 404') {
        this.id = null;
        this.ver = null;
        return null;
      }
      throw e;
    }
    if (String(m.version) === this.ver) return 'same';
    const d = await (await dr(DR + 'files/' + id + '?alt=media')).json();
    this.ver = String(m.version);
    return d;
  }
  onSnapshot<T>(cb: (s: Snapshot<T>) => void, err?: (e: unknown) => void): () => void {
    let on = true;
    this.ver = null;
    this.st = null;
    const tick = async () => {
      if (!on) return;
      try {
        const d = await this.read();
        if (d === 'same') return;
        if (!d && this.st === 'n') return;
        this.st = d ? 'e' : 'n';
        cb({ exists: !!d, data: () => d as T, metadata: { hasPendingWrites: false } });
      } catch (e) {
        err && err(e);
      }
    };
    const vis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    const iv = setInterval(tick, 20000);
    document.addEventListener('visibilitychange', vis);
    POLL.push(tick);
    tick();
    return () => {
      on = false;
      clearInterval(iv);
      document.removeEventListener('visibilitychange', vis);
      const k = POLL.indexOf(tick);
      if (k >= 0) POLL.splice(k, 1);
    };
  }
}
export const syncErr = (e: unknown) =>
  setSync(
    e && (e as Error).message === 'NEEDLOGIN'
      ? Date.now() < ST.NOASK
        ? '再ログインが必要です（設定または一覧画面の同期ボタンを押してください）'
        : '再ログインが必要です（画面を1回タップしてください）'
      : '同期エラー（通信を確認してください）',
  );
export function startSync() {
  if (ST.COL) return;
  ST.COL = {
    doc: (n: string) => {
      let d = DC.get(n);
      if (!d) {
        d = new DDoc(n);
        DC.set(n, d);
      }
      return d;
    },
  };
  ST.IREF = ST.COL.doc('index');
  ST.IREADY = false;
  ST.IREF.onSnapshot(remoteIdx, syncErr);
  if (ST.CUR) subscribeBook();
}
// 今すぐ同期：先に同期先を読んで合わせてから送る（読む前に送ると、ほかの端末の新しい変更を古い内容で上書きしてしまう）
export function syncNow() {
  Promise.all(POLL.slice().map(f => f())).finally(() => {
    ST.LAST = '';
    push();
    ST.IL = '';
    pushIdx();
  });
}
export function beginSync() {
  ST.WANT = false;
  ST.NOASK = 0;
  try {
    localStorage.setItem('slr-sync', '1');
  } catch (x) {}
  ST.SYNCON = true;
  if (ST.COL) syncNow();
  else startSync();
  syb('今すぐ同期');
}
export function lateToken(late?: boolean) {
  if (ST.WANT) beginSync();
  else if (late && ST.SYNCON) {
    ST.NOASK = 0;
    syncNow();
  }
}
// 画面の操作の受け付けなど（main.js から1回だけ呼ぶ）
export function init() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  addEventListener('pagehide', flush);
  addEventListener('storage', e => {
    if (!e.newValue) return;
    let j;
    try {
      j = JSON.parse(e.newValue);
    } catch (x) {
      return;
    }
    if (e.key === 'slr-idx' && Array.isArray(j)) {
      if (mergeIdx(j)) {
        fixIdx();
        saveIdx();
        afterIdx();
      }
    } else if (ST.CUR && e.key === 'slr-b-' + ST.CUR) fromTab(j);
    else if (e.key === 'slr-opt') {
      applyO(j);
      if (ST.CUR) rdr();
      else fit();
    }
  });
  document.querySelectorAll<HTMLElement>('.sybtn').forEach(
    b =>
      (b.onclick = async () => {
        ST.WANT = true;
        try {
          if (!(ST.TK && Date.now() < ST.TKX - 60000)) await gtoken(true);
          if (ST.WANT) beginSync();
        } catch (e) {
          if ((e as Error).message !== SUP) setSync((e as Error).message || 'ログインできませんでした');
        }
      }),
  );
  document.addEventListener(
    'click',
    e => {
      if (!ST.SYNCON || ST.RENEWING || (ST.TK && Date.now() < ST.TKX - 60000) || Date.now() < ST.NOASK)
        return;
      const tg = e.target as Element;
      if (tg.closest && tg.closest('#gs-login,.sybtn,#gs-tabs,#gs-go,#gs-re')) return;
      ST.RENEWING = true;
      gtoken()
        .then(() => {
          ST.RENEWING = false;
          syncNow();
        })
        .catch(e => {
          ST.RENEWING = false;
          if (e.message === SUP) return;
          ST.NOASK = Date.now() + 300000;
          syncErr({ message: 'NEEDLOGIN' });
        });
    },
    true,
  );
}
