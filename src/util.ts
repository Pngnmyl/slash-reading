// 共通の小道具：要素の取得、HTMLの文字の置き換え、一覧の要素

/** 画面にある要素（IDごとの種類）。IDの打ち間違いや、種類に合わない使い方は、変換のときに見つかる */
interface Static {
  '#library': HTMLDivElement;
  '#save-warning': HTMLParagraphElement;
  '#library-note': HTMLParagraphElement;
  '#sort-mode': HTMLSelectElement;
  '#manual-sort': HTMLButtonElement;
  '#folder-path': HTMLDivElement;
  '#folder-up': HTMLButtonElement;
  '#folder-name': HTMLElement;
  '#items': HTMLDivElement;
  '#new-folder': HTMLButtonElement;
  '#new-import': HTMLButtonElement;
  '#book': HTMLDivElement;
  '#book-back': HTMLButtonElement;
  '#book-title': HTMLButtonElement;
  '#book-title-box': HTMLDivElement;
  '#book-title-full': HTMLSpanElement;
  '#book-bookmarks': HTMLButtonElement;
  '#book-message': HTMLParagraphElement;
  '#sentences': HTMLElement;
  '#settings': HTMLDivElement;
  '#setting-sound': HTMLInputElement;
  '#setting-effect': HTMLInputElement;
  '#setting-indent': HTMLInputElement;
  '#setting-font-size': HTMLInputElement;
  '#setting-ai-service': HTMLSelectElement;
  '#import-excel-choice': HTMLLabelElement;
  '#import-missing': HTMLFieldSetElement;
  '#import-missing-title': HTMLLegendElement;
  '#import-missing-list': HTMLUListElement;
  '#import-missing-keep': HTMLInputElement;
  '#import-missing-remove': HTMLInputElement;
  '#import-excel-sheet': HTMLSelectElement;
  '#ask-ai': HTMLElement;
  '#ask-ai-sentence': HTMLParagraphElement;
  '#ask-ai-status': HTMLParagraphElement;
  '#ask-ai-copy': HTMLButtonElement;
  '#ask-ai-open': HTMLAnchorElement;
  '#ask-ai-prompt-box': HTMLDetailsElement;
  '#ask-ai-prompt': HTMLTextAreaElement;
  '#ask-ai-reply': HTMLTextAreaElement;
  '#ask-ai-read': HTMLButtonElement;
  '#ask-ai-proposals': HTMLDivElement;
  '#ask-ai-apply-all': HTMLButtonElement;
  '#ask-ai-close': HTMLButtonElement;
  '#open-icon-editor': HTMLButtonElement;
  '#icon-editor': HTMLElement;
  '#icon-editor-close': HTMLButtonElement;
  '#icon-message': HTMLParagraphElement;
  '#icon-library': HTMLDivElement;
  '#open-bookmarks': HTMLButtonElement;
  '#open-all-bookmarks': HTMLButtonElement;
  '#bookmarks-title': HTMLHeadingElement;
  '#bookmarks': HTMLElement;
  '#bookmarks-close': HTMLButtonElement;
  '#bookmark-list': HTMLDivElement;
  '#bookmark-message': HTMLParagraphElement;
  '#open-import-settings': HTMLButtonElement;
  '#import': HTMLElement;
  '#sheet-login': HTMLButtonElement;
  '#sheet-login-state': HTMLSpanElement;
  '#sheet-url': HTMLInputElement;
  '#sheet-list': HTMLButtonElement;
  '#sheet-reload': HTMLButtonElement;
  '#sheet-choice': HTMLLabelElement;
  '#sheet-select': HTMLSelectElement;
  '#sheet-load': HTMLButtonElement;
  '#sheet-message': HTMLParagraphElement;
  '#import-name': HTMLInputElement;
  '#import-text': HTMLTextAreaElement;
  '#import-file': HTMLInputElement;
  '#import-delimiter': HTMLSelectElement;
  '#import-delimiter-hint': HTMLParagraphElement;
  '#import-header': HTMLInputElement;
  '#import-columns': HTMLDivElement;
  '#import-preview': HTMLDivElement;
  '#import-summary': HTMLParagraphElement;
  '#import-read': HTMLButtonElement;
  '#import-apply': HTMLButtonElement;
  '#import-rename': HTMLButtonElement;
  '#import-close': HTMLButtonElement;
  '#toolbar': HTMLElement;
  '#toolbar-list': HTMLButtonElement;
  '#undo': HTMLButtonElement;
  '#redo': HTMLButtonElement;
  '#find': HTMLButtonElement;
  '#settings-button': HTMLButtonElement;
}
/** 操作によって作られる要素（ないことがある） */
interface Dynamic {
  '#rename-input': HTMLInputElement;
  '#move-target': HTMLSelectElement;
  '#import-english-column': HTMLSelectElement;
  '#items [data-save-name]': HTMLButtonElement;
}

/** 要素の取得。画面にある要素は必ずあるものとして返し、作られる要素は null のことがある */
export function $<K extends keyof Static>(q: K): Static[K];
export function $<K extends keyof Dynamic>(q: K): Dynamic[K] | null;
export function $(q: string): Element | null {
  return document.querySelector(q);
}
/** 本の文を並べる要素（描画で何度も使うので、1回だけ探しておく） */
export const listEl = $('#sentences');
/**
 * HTMLとして特別な意味を持つ文字（& < > " '）を置き換える。取り込んだ英文・名前などをHTMLに入れるときは必ず通す
 * （タグがそのまま入ると、ページの中で実行されてしまうため）
 */
export const escapeHtml = (s: unknown): string =>
  String(s).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
