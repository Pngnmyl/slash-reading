// Googleのログイン（アクセストークン）と、スプレッドシートのAPI
import { ST, TOKEN_KEY } from './state.js';
import { onLateToken } from './sync.js';
import { $ } from './util.js';
import type { Timer } from './types.js';

/**
 * GoogleのOAuthのクライアントID（公開してよい値）と、求める権限：
 * スプレッドシートの読み取りだけと、Driveの「アプリ専用領域」（利用者のほかのファイルは見えない）
 */
export const CLIENT_ID = '253445604098-2ft9usle3v44ob68854b2ln3m3i3jefb.apps.googleusercontent.com',
  SCOPES = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.appdata';
/** 打ち切ったログイン要求の失敗の印（利用者には表示しない） */
export const SUPERSEDED = 'SUPERSEDED';
/** ログインが必要なことを表す失敗の印（同期の表示で、再ログインを案内する） */
export const NEED_LOGIN = 'NEEDLOGIN';

/** トークンがあり、期限まで marginMs 以上残っているか */
export const hasToken = (marginMs = 60000) => !!ST.token && Date.now() < ST.tokenExpiry - marginMs;
/** 保存したログインの形（項目名は短く。t：トークン、e：期限の時刻） */
type SavedToken = { t?: unknown; e?: unknown };
/** 受け取ったトークンを保存する（期限内に開き直したとき・ほかのタブで使えるように） */
function saveToken() {
  try {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ t: ST.token, e: ST.tokenExpiry }));
  } catch (e) {}
}
/**
 * 保存したトークンを読み込む（期限が今のものより後で、まだ使えるときだけ）。使えるトークンになったら true。
 * アプリを開いたときと、ほかのタブがログインし直したときに呼ぶ
 */
export function loadSavedToken(): boolean {
  let saved: SavedToken | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null');
  } catch (e) {}
  if (!saved || typeof saved.t !== 'string' || typeof saved.e !== 'number') return false;
  if (saved.e <= ST.tokenExpiry || saved.e <= Date.now()) return false; // 今のものより古い・期限切れ
  ST.token = saved.t;
  ST.tokenExpiry = saved.e;
  return hasToken();
}
/** トークンを忘れる（期限前でも無効になっていたとき。保存したものも消し、開き直しても使わない） */
export function forgetToken() {
  ST.token = null;
  ST.tokenExpiry = 0;
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch (e) {}
}
/** 取り込み画面のスプレッドシートの欄に、ログインしているかを表示する */
export const showLoginState = () => {
  $('#sheet-login-state').textContent = hasToken(0) ? 'ログイン済み' : '未ログイン';
};
/**
 * アクセストークンを得る（有効なものがあればそれを使い、なければログイン窓を開く）。
 * 処理中の要求があればそれを待つ。force なら、処理中の要求を打ち切って新しく窓を開く。
 * renew なら、有効なものがあっても新しく受け取る（期限が近いときに、先に延ばしておくため）
 */
export function getToken(force?: boolean, renew = false): Promise<string> {
  if (!renew && hasToken()) return Promise.resolve(ST.token!);
  if (ST.tokenRequest && !force) return ST.tokenRequest;
  const request = requestToken(renew).finally(() => {
    if (ST.tokenRequest === request) ST.tokenRequest = null;
  });
  ST.tokenRequest = request;
  return request;
}
type OAuth2 = NonNullable<NonNullable<NonNullable<Window['google']>['accounts']>['oauth2']>;
/** ログイン部品（初めて使うときに作る）。完了・失敗は、そのときの受け取り口（ST.onToken・ST.onTokenError）へ渡す */
function tokenClient(oauth2: OAuth2) {
  ST.tokenClient =
    ST.tokenClient ||
    oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
      callback: r => ST.onToken?.(r),
      error_callback: e =>
        ST.onTokenError?.(
          new Error(
            e && e.type === 'popup_closed'
              ? 'ログインのウィンドウが閉じられました'
              : 'ログインできませんでした（ポップアップがブロックされていないか確認してください）',
          ),
        ),
    });
  return ST.tokenClient;
}
/**
 * ログイン窓を開いて、トークンを受け取る。応答がないまま待ち時間の上限を過ぎたら失敗にする。
 * 上限を過ぎたあとや、打ち切ったあとに完了したログインも、トークンは受け取って同期を始める（onLateToken）
 */
export function requestToken(renew = false): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (!renew && hasToken()) return resolve(ST.token!);
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      reject(new Error('Googleのログイン部品を読み込めていません。通信を確認してください。'));
      return;
    }
    const client = tokenClient(oauth2);
    ST.onTokenError?.(new Error(SUPERSEDED)); // 前の要求は打ち切る
    let timer: Timer | 0 = 0,
      settled = false;
    // 完了・失敗・時間切れのどれか1回だけで終える（そのあとに届いたログインは onLateToken で扱う）
    const finish = (token: string | null, error?: Error) => {
        clearTimeout(timer);
        settled = true;
        if (ST.onTokenError === fail) ST.onTokenError = null;
        if (error) reject(error);
        else resolve(token!);
      },
      fail = (error: Error) => finish(null, error);
    timer = setTimeout(
      () => fail(new Error('ログインの応答がありません。もう一度、同期ボタンを押してください。')),
      ST.loginTimeout,
    );
    ST.onToken = r => {
      if (r.error) {
        fail(new Error(r.error_description || r.error));
        return;
      }
      const late = settled; // すでに時間切れ・打ち切りで終わっていた
      ST.token = r.access_token;
      ST.tokenExpiry = Date.now() + (+r.expires_in || 3600) * 1000;
      saveToken();
      showLoginState();
      finish(r.access_token);
      setTimeout(() => onLateToken(late), 0);
    };
    ST.onTokenError = fail;
    client.requestAccessToken();
  });
}
/** スプレッドシートのAPIを呼ぶ（必要ならログインを求める）。失敗したら、理由を利用者向けの文で返す */
export async function sheetsGet<T>(url: string): Promise<T> {
  // true：前のログイン窓が開いたままでも、新しく窓を開く（押したボタンに応えるため）
  const token = await getToken(true),
    r = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (r.status === 401) {
    forgetToken();
    showLoginState();
    throw new Error('ログインの期限が切れました。もう一度「Googleでログイン」を押してください。');
  }
  if (r.ok) return r.json();
  let detail = '';
  try {
    detail = (await r.json()).error.message;
  } catch (e) {}
  if (r.status === 403) throw new Error('権限がないか、APIが有効になっていません（' + detail + '）');
  if (r.status === 404) throw new Error('スプレッドシートが見つかりません。URLとアクセス権を確認してください。');
  throw new Error('読み込みに失敗しました（' + r.status + '）');
}
