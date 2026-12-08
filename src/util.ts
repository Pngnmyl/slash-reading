// 共通の小道具：要素の取得、HTMLの文字の置き換え、一覧の要素

/** 画面にある要素（IDごとの種類）。IDの打ち間違いや、種類に合わない使い方は、変換のときに見つかる */
interface Static {
  '#top': HTMLDivElement;
  '#tms': HTMLParagraphElement;
  '#tnote': HTMLParagraphElement;
  '#so': HTMLSelectElement;
  '#srt': HTMLButtonElement;
  '#crumb': HTMLDivElement;
  '#upb': HTMLButtonElement;
  '#cp': HTMLElement;
  '#tl': HTMLDivElement;
  '#nf': HTMLButtonElement;
  '#new': HTMLButtonElement;
  '#app': HTMLDivElement;
  '#back': HTMLButtonElement;
  '#bt': HTMLElement;
  '#ms': HTMLParagraphElement;
  '#list': HTMLElement;
  '#pn': HTMLDivElement;
  '#o-snd': HTMLInputElement;
  '#o-fx': HTMLInputElement;
  '#o-ind': HTMLInputElement;
  '#o-fs': HTMLInputElement;
  '#im-open': HTMLButtonElement;
  '#im': HTMLElement;
  '#gs-login': HTMLButtonElement;
  '#gs-st': HTMLSpanElement;
  '#gs-u': HTMLInputElement;
  '#gs-tabs': HTMLButtonElement;
  '#gs-re': HTMLButtonElement;
  '#gs-tl': HTMLLabelElement;
  '#gs-sel': HTMLSelectElement;
  '#gs-go': HTMLButtonElement;
  '#gs-m': HTMLParagraphElement;
  '#im-n': HTMLInputElement;
  '#im-t': HTMLTextAreaElement;
  '#im-f': HTMLInputElement;
  '#im-dl': HTMLSelectElement;
  '#im-dh': HTMLParagraphElement;
  '#im-h': HTMLInputElement;
  '#im-m': HTMLDivElement;
  '#im-p': HTMLDivElement;
  '#im-s': HTMLParagraphElement;
  '#im-go': HTMLButtonElement;
  '#im-ok': HTMLButtonElement;
  '#im-rn': HTMLButtonElement;
  '#im-x': HTMLButtonElement;
  '#bar': HTMLElement;
  '#bl': HTMLButtonElement;
  '#un': HTMLButtonElement;
  '#re': HTMLButtonElement;
  '#fd': HTMLButtonElement;
  '#st': HTMLButtonElement;
}
/** 操作によって作られる要素（ないことがある） */
interface Dynamic {
  '#rn': HTMLInputElement;
  '#mvs': HTMLSelectElement;
  '#im-en': HTMLSelectElement;
  '#im-id': HTMLSelectElement;
  '#tl [data-sv]': HTMLButtonElement;
}

/** 要素の取得。画面にある要素は必ずあるものとして返し、作られる要素は null のことがある */
export function $<K extends keyof Static>(q: K): Static[K];
export function $<K extends keyof Dynamic>(q: K): Dynamic[K] | null;
export function $(q: string): Element | null {
  return document.querySelector(q);
}
export const listEl = $('#list');
export const escapeHtml = (s: unknown): string =>
  String(s).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  );
