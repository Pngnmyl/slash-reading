# 開発のきまり（スラッシュリーディング・ツリー）

- 機能を追加・変更するときは、必ずテストも追加・更新する（tests/*.spec.ts）。
  不具合を直すときは、その不具合を再現するテストを加え、直す前のコードでは失敗することを確かめる。
- ソースは src/*.ts（TypeScript）。js/ は変換結果なのでリポジトリに入れない。
- 確認：`npm run check`（型チェックと書式の確認）、`npm test`（変換＋Playwrightのテスト）。書式は `npm run format` で整える（Prettier）。
- 名前は、略さずに意味が分かるものにする（例：`ST.curBook`、`renderSentences`、画面の部品も `#import-text`、`.sentence`、`data-sentence`）。決まった値は名前の付いた定数にする。
  ただし、保存データ・同期データ・一覧の項目名（SavedBook、Payload、Entry、Block の短い名前）は、
  保存済みのデータやほかの端末との互換のため変えない。
- コードを追加・変更するときは、適切な注釈を必ず書く（src・tests・css/style.css・sw.js・index.html のどれでも）。
  関数には、何をするか・なぜそうするかを日本語の説明（/** … */）で書く。分かりにくい処理や数値には、意図を注釈で残す。
  コードを変えたら、古くなった注釈も直す。
- 画面の部品の名前（ID・クラス・data-○○）を変えるときは、index.html・css・src・tests をすべて検索する
  （`className = '…'` のように、文字列で書いた箇所も見落とさない）。
- テストの共通部品は tests/helpers.ts（偽のGoogleログイン・ドライブ・スプレッドシート、アプリ操作の道具）。
  どのテストでも、ページのエラーとCSP違反があれば失敗になる。
- 公開は GitHub Actions（.github/workflows/pages.yml）：main に push すると、型チェックとテストに合格したときだけ公開される。
- ファイルを増やしたら、sw.js の FILES と pages.yml の公開ファイルの一覧にも加える。
  配信する中身が変わったら、sw.js のキャッシュ名（slr-vNN）を上げる。
- 利用者とのやりとりは日本語で、平易に説明する。
