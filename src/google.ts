// Googleのログイン（アクセストークン）と、スプレッドシートのAPI
import { ST } from './state.js';
import { lateToken } from './sync.js';
import { $ } from './util.js';
import type { Timer } from './types.js';
export const GID = '253445604098-2ft9usle3v44ob68854b2ln3m3i3jefb.apps.googleusercontent.com',
  GSC = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.appdata';
export const gst = () => {
  $('#gs-st').textContent = ST.TK && Date.now() < ST.TKX ? 'ログイン済み' : '未ログイン';
};
export const SUP = 'SUPERSEDED';
export function gtoken(force?: boolean): Promise<string> {
  if (ST.TK && Date.now() < ST.TKX - 60000) return Promise.resolve(ST.TK);
  if (ST.GP && !force) return ST.GP;
  const p = gtok().finally(() => {
    if (ST.GP === p) ST.GP = null;
  });
  ST.GP = p;
  return p;
}
export function gtok(): Promise<string> {
  return new Promise<string>((ok, ng) => {
    if (ST.TK && Date.now() < ST.TKX - 60000) return ok(ST.TK);
    const oa = window.google?.accounts?.oauth2;
    if (!oa) {
      ng(new Error('Googleのログイン部品を読み込めていません。通信を確認してください。'));
      return;
    }
    const tc = (ST.TC =
      ST.TC ||
      oa.initTokenClient({
        client_id: GID,
        scope: GSC,
        callback: r => ST.TCB && ST.TCB(r),
        error_callback: e =>
          ST.TNG &&
          ST.TNG(
            new Error(
              e && e.type === 'popup_closed'
                ? 'ログインのウィンドウが閉じられました'
                : 'ログインできませんでした（ポップアップがブロックされていないか確認してください）',
            ),
          ),
      }));
    if (ST.TNG) ST.TNG(new Error(SUP)); // 前の要求は打ち切る（遅れて完了しても、トークンは下のTCBで受け取る）
    let tm: Timer | 0 = 0,
      done = false;
    const fin = (t: string | null, er?: Error) => {
        clearTimeout(tm);
        done = true;
        if (ST.TNG === rej) ST.TNG = null;
        er ? ng(er) : ok(t as string);
      },
      rej = (er: Error) => fin(null, er);
    tm = setTimeout(
      () => rej(new Error('ログインの応答がありません。もう一度、同期ボタンを押してください。')),
      ST.GTO,
    );
    ST.TCB = r => {
      if (r.error) {
        rej(new Error(r.error_description || r.error));
        return;
      }
      const late = done;
      ST.TK = r.access_token;
      ST.TKX = Date.now() + (+r.expires_in || 3600) * 1000;
      gst();
      fin(r.access_token);
      setTimeout(() => lateToken(late), 0);
    };
    ST.TNG = rej;
    tc.requestAccessToken();
  });
}
/** スプレッドシートのAPIを呼ぶ（必要ならログインを求める） */
export async function gj<T>(url: string): Promise<T> {
  const t = await gtoken(true),
    r = await fetch(url, { headers: { Authorization: 'Bearer ' + t } });
  if (r.status === 401) {
    ST.TK = null;
    ST.TKX = 0;
    gst();
    throw new Error('ログインの期限が切れました。もう一度「Googleでログイン」を押してください。');
  }
  if (!r.ok) {
    let m = '';
    try {
      m = (await r.json()).error.message;
    } catch (e) {}
    throw new Error(
      r.status === 403
        ? '権限がないか、APIが有効になっていません（' + m + '）'
        : r.status === 404
          ? 'スプレッドシートが見つかりません。URLとアクセス権を確認してください。'
          : '読み込みに失敗しました（' + r.status + '）',
    );
  }
  return r.json();
}
