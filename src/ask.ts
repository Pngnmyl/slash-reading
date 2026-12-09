// AIに聞く：文の左下の「AI」ボタンで、AIに渡すプロンプトをクリップボードにコピーし、設定で選んだAIのチャットのページを開く。
// AIの答えをこのアプリの画面に貼り戻すと、カードの変更案（【カードの変更案】〜【ここまで】）を読み取り、
// 今の内容と並べて見せる。「反映」を押すと、カードの書き換え（reader.ts）と同じ形で保存・同期する。
//
// ・AIには直接つながない（APIキーも料金設定も要らず、ふだん使っているAIのチャットにそのまま貼れる）
// ・プロンプトに入れるのは、前5文と後ろ2文の英文と和訳（最初のカード）、対象の文のインデックス・区切り・全部のカード・メモ
// ・メモは置き換えず、解説を書き足す（AIの答えで、今までのメモが消えないように）
import { pushLayer } from './history.js';
import { findItem } from './library.js';
import { columnHeading, copyBySelection, copyText, indexPairs, renderSentences } from './reader.js';
import { AI_SERVICES, CARD_MAX_CHARS, ST, settings } from './state.js';
import type { Sentence } from './types.js';
import { $, escapeHtml } from './util.js';

/**
 * プロンプトに入れる、対象の文の前と後ろの文の数。
 * 指示語（it・this など）や省略、話の流れは前の文で決まることが多いので、前を多くする。
 * 後ろの文は「as follows」のように先を指す表現のときに役立つ程度なので、少なくしてプロンプトを短く保つ
 */
export const CONTEXT_BEFORE = 5;
export const CONTEXT_AFTER = 2;
/** AIの答えの中の、変更案のかたまりの始まりと終わりの印 */
export const CHANGES_START = '【カードの変更案】';
export const CHANGES_END = '【ここまで】';
/** 変更案の見出しのうち、メモに書き足す案を表すもの */
export const MEMO_APPEND_HEADING = 'メモに追加';

/** 読み取った変更案の1つ */
interface Proposal {
  /** column：表示用の列を置き換える、memo：メモに書き足す */
  kind: 'column' | 'memo';
  /** 置き換える列の番号（kind が column のとき） */
  column: number;
  /** 見出し（画面に出す） */
  heading: string;
  /** 新しい内容（column）、または書き足す内容（memo） */
  value: string;
  /** 反映した */
  applied: boolean;
}
/** いま聞いている文（文の番号と英文。取り込み直しなどで文が入れ替わっていないか、反映の前に確かめるため） */
let asked: { index: number; text: string } | null = null;
/** 読み取った変更案 */
let proposals: Proposal[] = [];

// ---- プロンプト ----

/** 文の表示名（インデックスがあればその値、なければ何文目か） */
const sentenceLabel = (x: Sentence, i: number) =>
  indexPairs(x)
    .map(([value]) => value)
    .join(' - ') || String(i + 1);
/** 分割した区切り（例「I think / that he will come」。分割していなければ空） */
const slashed = (x: Sentence) =>
  x.blocks.length > 1 ? x.blocks.map(b => x.words.slice(b.s, b.e).join(' ')).join(' / ') : '';
/** 複数行の内容を、行の頭をそろえて入れる（2行目からを字下げして、どこまでが1つの内容か分かるように） */
const indentLines = (text: string, indent: string) => text.replace(/\n/g, '\n' + indent);

/**
 * i 番目の文について、AIに渡すプロンプトを作る。
 * 文脈（前5文と後ろ2文の英文と和訳）、対象の文の詳しい情報、答え方の指示（和訳・ポイント解説・専門用語の誤訳・変更案の形）の順に並べる
 */
export function buildPrompt(i: number): string {
  const x = ST.sentences[i],
    first = Math.max(0, i - CONTEXT_BEFORE),
    last = Math.min(ST.sentences.length - 1, i + CONTEXT_AFTER),
    headings = x.columns.map((_, k) => columnHeading(k)),
    bookName = (ST.curBook && findItem(ST.curBook)?.name) || '';
  // 文脈：英文と、和訳（最初のカード）だけ。対象の文には印を付ける
  const context: string[] = [];
  for (let n = first; n <= last; n++) {
    const s = ST.sentences[n];
    if (n === i) context.push('▶ 対象の文');
    context.push(`[${sentenceLabel(s, n)}] ${s.text}`);
    if (s.columns[0]) context.push(`  ${columnHeading(0)}：${indentLines(s.columns[0], '  ')}`);
  }
  // 対象の文の詳しい情報：インデックス（列名つき）・区切り・全部のカード・メモ
  const detail = [`英文：${x.text}`];
  const index = indexPairs(x)
    .map(([value, name]) => `${name} ${value}`)
    .join(' / ');
  if (index) detail.push(`インデックス：${index}`);
  if (slashed(x)) detail.push(`区切り：${slashed(x)}`);
  x.columns.forEach((value, k) => detail.push(`${headings[k]}：${indentLines(value || '（空）', '  ')}`));
  detail.push(`メモ：${indentLines(x.memo || '（なし）', '  ')}`);
  // 答え方の指示。変更案は、このアプリが読み取れる決まった形で書いてもらう
  const cardRule = headings.length
    ? [
        `- カードを直したほうがよいときだけ、「■」のあとにカードの見出しを書き、その下の行に新しい内容を書いてください。今の内容と置き換えます。見出しは${headings.map(h => `「${h}」`).join('')}${headings.length > 1 ? 'のどれか' : ''}を、そのまま使ってください。`,
        '- 直さないカードは書かないでください。',
      ]
    : [];
  const example = [CHANGES_START, '■' + MEMO_APPEND_HEADING, '（書き足す内容）'];
  if (headings.length) example.push('■' + headings[0], '（新しい内容）');
  example.push(CHANGES_END);
  return [
    'あなたは英文読解の先生です。スラッシュリーディング（意味のまとまりごとに区切って読む方法）で英文を読んでいる学習者を手伝ってください。',
    bookName ? `教材：${bookName}` : '',
    '',
    `## 文脈（対象の文の前${CONTEXT_BEFORE}文と後ろ${CONTEXT_AFTER}文。英文と${headings[0] ?? '和訳'}）`,
    ...context,
    '',
    '## 対象の文の詳しい情報',
    ...detail,
    '',
    '## お願い',
    '「対象の文」について、次の順に日本語で答えてください。前後の文は、文脈として使ってください。',
    '1. 和訳',
    '2. ポイント解説（文法・語法・語句と、区切って読むときの考え方）',
    // 専門用語は、カードの和訳で誤訳されやすく、まとめて見られると覚えやすいので、対応の一覧にしてもらう
    '3. 専門用語の誤訳：カードの和訳などで専門用語が誤訳されていたら、その専門用語の対応を「英語 = 日本語」の形で1行ずつ並べてください（例：dependent type = 依存型）。誤訳がなければ「なし」と書いてください。',
    '4. 最後に、カードの変更案を、次の形のままコードブロックの中に書いてください。このアプリに貼り戻して取り込みます。',
    // 専門用語の対応もメモに残す（あとで見返して覚えられるように）
    `- 「■${MEMO_APPEND_HEADING}」には、ポイント解説を短くまとめた内容と、3の専門用語の対応（あれば。「英語 = 日本語」の形のまま1行ずつ）を書いてください。今のメモの最後に書き足します。`,
    ...cardRule,
    '',
    '```',
    ...example,
    '```',
  ]
    .filter((line, k, lines) => !(line === '' && lines[k - 1] === '')) // 教材名がないときの空行の重なりを除く
    .join('\n');
}

// ---- AIの答えの読み取り ----

/**
 * AIの答えから、変更案のかたまりを読み取る（見出しと内容の並び）。かたまりがなければ null。
 * チャットの表示の飾り（コードブロックの ``` 、行頭の - や #、見出しを囲む **）は無視する
 */
export function parseChanges(reply: string): { heading: string; value: string }[] | null {
  const start = reply.indexOf(CHANGES_START);
  if (start < 0) return null;
  let body = reply.slice(start + CHANGES_START.length);
  const end = body.indexOf(CHANGES_END);
  if (end >= 0) body = body.slice(0, end);
  const sections: { heading: string; lines: string[] }[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) continue;
    const heading = line.match(/^\s*(?:[-*>#]+\s*)?(?:\*\*)?■\s*(.*?)\s*$/);
    if (heading) sections.push({ heading: heading[1].replace(/^\*+|\*+$/g, '').trim(), lines: [] });
    else sections[sections.length - 1]?.lines.push(line);
  }
  return sections
    .map(s => ({ heading: s.heading, value: s.lines.join('\n').trim() }))
    .filter(s => s.heading && s.value);
}
/**
 * 読み取った変更案を、i 番目の文のカードに当てはめる。
 * 見出しが本のカードにないものは unknown に入れる。今と同じ内容の案、同じ見出しの2つ目以降は出さない
 */
function makeProposals(x: Sentence, sections: { heading: string; value: string }[]) {
  const result: Proposal[] = [],
    unknown: string[] = [],
    seen = new Set<string>();
  for (const { heading, value } of sections) {
    if (seen.has(heading)) continue;
    seen.add(heading);
    if (heading === MEMO_APPEND_HEADING || heading === 'メモ') {
      result.push({ kind: 'memo', column: -1, heading: MEMO_APPEND_HEADING, value, applied: false });
      continue;
    }
    const column = x.columns.findIndex((_, k) => columnHeading(k) === heading);
    if (column < 0) unknown.push(heading);
    else if (x.columns[column] !== value) result.push({ kind: 'column', column, heading, value, applied: false });
  }
  return { result, unknown };
}

// ---- 画面 ----

/** 貼り戻しの画面の案内 */
const showStatus = (message: string) => {
  $('#ask-ai-status').textContent = message;
};
/** いま聞いている文（文が入れ替わっていれば null） */
function askedSentence(): Sentence | null {
  const x = asked && ST.sentences[asked.index];
  return x && x.text === asked!.text ? x : null;
}
/** 変更案を描く（今の内容と、案を並べる。メモは、今のメモと書き足す内容） */
function renderProposals() {
  const x = askedSentence();
  $('#ask-ai-proposals').innerHTML = proposals
    .map((p, k) => {
      const current = p.kind === 'memo' ? x?.memo || '（なし）' : x?.columns[p.column] || '（空）';
      return (
        `<div class="ask-ai-proposal"><h4>${escapeHtml(p.heading)}</h4>` +
        `<p class="ask-ai-label">${p.kind === 'memo' ? '今のメモ' : '今'}</p><p class="ask-ai-current">${escapeHtml(current)}</p>` +
        `<p class="ask-ai-label">${p.kind === 'memo' ? '書き足す内容' : '案'}</p><p class="ask-ai-new">${escapeHtml(p.value)}</p>` +
        `<button class="ask-ai-apply" data-proposal="${k}"${p.applied ? ' disabled' : ''}>${p.applied ? '反映しました' : '反映'}</button></div>`
      );
    })
    .join('');
  $('#ask-ai-apply-all').hidden = proposals.filter(p => !p.applied).length < 2;
}
/**
 * 変更案を1つ反映する（文が入れ替わっていたら反映しない）。
 * 表示用の列は置き換え、メモは最後に書き足す。書き換えた時刻を記録し、描き直しのあとで保存・同期する
 */
function applyProposal(p: Proposal): boolean {
  const x = askedSentence();
  if (!x) {
    showStatus('この文は、取り込み直しや同期で変わったため、反映できません。もう一度「AI」ボタンから聞いてください。');
    return false;
  }
  const now = Date.now();
  if (p.kind === 'memo') {
    x.memo = (x.memo ? x.memo + '\n' + p.value : p.value).slice(0, CARD_MAX_CHARS);
    x.memoAt = Math.max(now, x.memoAt + 1);
  } else {
    x.columns[p.column] = p.value.slice(0, CARD_MAX_CHARS);
    x.columnsAt = Math.max(now, x.columnsAt + 1);
  }
  p.applied = true;
  return true;
}
/** 反映したあと：変更案と、文の表示を描き直す（文の描き直しのあとで保存・同期される） */
function afterApply() {
  renderProposals();
  if (asked) renderSentences([asked.index]);
}
/** 貼り付けたAIの答えから、変更案を読み取って見せる */
function readReply() {
  const x = askedSentence();
  proposals = [];
  if (!x) {
    renderProposals();
    showStatus('この文は、取り込み直しや同期で変わったため、読み取れません。もう一度「AI」ボタンから聞いてください。');
    return;
  }
  const sections = parseChanges($('#ask-ai-reply').value);
  if (!sections) {
    renderProposals();
    showStatus(
      `${CHANGES_START}が見つかりませんでした。AIの答えを最後まで全部コピーして貼り付けたか、確かめてください。`,
    );
    return;
  }
  const { result, unknown } = makeProposals(x, sections);
  proposals = result;
  renderProposals();
  const ignored = unknown.length
    ? ` ${unknown.map(h => `「${h}」`).join('')}は、この本にないカードなので取り込みませんでした。`
    : '';
  showStatus(
    (proposals.length
      ? `${proposals.length}件の変更案があります。`
      : '変更案はありませんでした（今の内容と同じです）。') + ignored,
  );
}
/** AIのページを開く（設定が「なし」なら開かない）。外のページなので、このアプリとは切り離して開く */
function openAiPage() {
  const url = AI_SERVICES[settings.aiService].url;
  if (url) window.open(url, '_blank', 'noopener');
}
/**
 * 「AI」ボタン：i 番目の文のプロンプトをコピーし、AIのページを開き、貼り戻しの画面を出す。
 * コピーは、まず選択してコピーする方法で行う（すぐに結果が分かるので、AIのページを開く前に済ませられる。
 * 先にページを開くと、このページからフォーカスが外れて、コピーが断られることがあるため）。
 * だめなら、クリップボードの機能で試す
 */
export async function askAi(i: number) {
  const x = ST.sentences[i];
  if (!x) return;
  const prompt = buildPrompt(i);
  asked = { index: i, text: x.text };
  proposals = [];
  openSheet(x, prompt);
  let copied = copyBySelection(prompt);
  if (copied) openAiPage();
  else {
    try {
      await copyText(prompt);
      copied = true;
      openAiPage();
    } catch (e) {}
  }
  const service = AI_SERVICES[settings.aiService];
  if (copied)
    showStatus(
      service.url
        ? `プロンプトをコピーしました。開いた${service.label}のページに貼り付けて送り、AIの答えを下に貼り付けてください。`
        : 'プロンプトをコピーしました。AIに貼り付けて送り、AIの答えを下に貼り付けてください。',
    );
  else {
    showStatus('プロンプトをコピーできませんでした。下のプロンプトを選んでコピーしてください。');
    $('#ask-ai-prompt-box').open = true;
  }
}
/** 貼り戻しの画面を開く（設定は閉じる。「戻る」でも閉じられるよう履歴に記録） */
function openSheet(x: Sentence, prompt: string) {
  $('#settings').hidden = true;
  $('#settings-button').setAttribute('aria-expanded', 'false');
  $('#ask-ai-sentence').textContent = x.text;
  $('#ask-ai-prompt').value = prompt;
  $('#ask-ai-prompt-box').open = false;
  $('#ask-ai-reply').value = '';
  showStatus('');
  renderProposals();
  // 開いたページがブロックされたときのため、画面からも開けるようにする（設定が「なし」なら出さない）
  const service = AI_SERVICES[settings.aiService];
  $('#ask-ai-open').hidden = !service.url;
  if (service.url) {
    $('#ask-ai-open').href = service.url;
    $('#ask-ai-open').textContent = `${service.label}を開く`;
  }
  if ($('#ask-ai').hidden) {
    $('#ask-ai').hidden = false;
    pushLayer('ask');
  }
}

// ---- 画面の操作の受け付け（main.js から1回だけ呼ぶ） ----

/** 貼り戻しの画面のボタンを登録する */
export function init() {
  $('#ask-ai-close').onclick = () => {
    $('#ask-ai').hidden = true;
  };
  $('#ask-ai-read').onclick = readReply;
  $('#ask-ai-copy').onclick = async () => {
    try {
      await copyText($('#ask-ai-prompt').value);
      showStatus('プロンプトをもう一度コピーしました。');
    } catch (e) {
      showStatus('プロンプトをコピーできませんでした。下のプロンプトを選んでコピーしてください。');
      $('#ask-ai-prompt-box').open = true;
    }
  };
  $('#ask-ai-proposals').addEventListener('click', e => {
    const button = (e.target as Element).closest<HTMLButtonElement>('[data-proposal]');
    const p = button && proposals[+button.dataset.proposal!];
    if (!p || p.applied) return;
    if (applyProposal(p)) afterApply();
  });
  $('#ask-ai-apply-all').onclick = () => {
    let applied = false;
    for (const p of proposals) if (!p.applied && applyProposal(p)) applied = true;
    if (applied) afterApply();
  };
}
