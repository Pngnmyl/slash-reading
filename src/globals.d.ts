// ページ全体にある値の型（Googleのログイン部品など）
interface GisTokenClient {
  requestAccessToken(): void;
}
interface GisTokenClientConfig {
  client_id: string;
  scope: string;
  callback: (r: import('./types.js').TokenResponse) => void;
  error_callback?: (e: { type?: string }) => void;
}
interface Window {
  /** Googleのログイン部品（https://accounts.google.com/gsi/client が読み込まれると入る） */
  google?: { accounts?: { oauth2?: { initTokenClient(c: GisTokenClientConfig): GisTokenClient } } };
  /** 動作確認用（localhost のときだけ） */
  SLR?: unknown;
}

// タイマー未設定を null で表すため、clearTimeout に null も渡せるようにする（実際の動作でも null は無視される）
declare function clearTimeout(id: number | null | undefined): void;
