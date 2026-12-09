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
  /** 動作確認用（localhost のときだけ）：内部の状態と関数。自動テスト（tests/）から使う */
  SLR?: {
    st: import('./state.js').State;
    fn: typeof import('./util.js') &
      typeof import('./state.js') &
      typeof import('./reader.js') &
      typeof import('./importer.js') &
      typeof import('./library.js') &
      typeof import('./google.js') &
      typeof import('./sync.js') &
      typeof import('./history.js') &
      typeof import('./icons.js') &
      typeof import('./bookmarks.js') &
      typeof import('./ask.js') &
      typeof import('./excel.js');
  };
}

// タイマー未設定を null で表すため、clearTimeout に null も渡せるようにする（実際の動作でも null は無視される）
declare function clearTimeout(id: ReturnType<typeof setTimeout> | 0 | null | undefined): void;
