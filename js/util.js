// 共通の小道具：要素の取得、HTMLの文字の置き換え、一覧の要素
export const $ = q => document.querySelector(q),
  L = $('#list');
export const esc = s =>
  String(s).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
