# kit からアイテムに反映する

共通コードの修正先は、このリポジトリの `src/` です。各アイテムには単体でビルドできるように必要なファイルだけを入れます。

## 手順

`gorilla-morph-system/` と `items/` が同じ親フォルダーにある構成で、Node.js 22 を使います。同期用の npm 依存関係はありません。

```powershell
cd ./gorilla-morph-system
node scripts/sync.mjs --check avatar-pedestal reindeer
node scripts/sync.mjs --write avatar-pedestal reindeer
node scripts/sync.mjs --check avatar-pedestal reindeer
```

対象は一つだけでも指定できます。`--check` は差分を表示するだけです。終了コードは一致なら 0、要同期なら 1、競合や実行エラーなら 2 です。初回は記録がないため、ファイルの内容がすべて一致していても要同期になります。

| 対象 | 同期するファイル（各 `src/` からの相対パス） |
|---|---|
| 両方 | `henshin/reader.ts`、`henshin/abilities.ts`、`canon.ts` |
| `avatar-pedestal` のみ | `keep.ts`、`look.ts`、`stage.ts`、`wear.ts` |

トナカイの `wear.ts`、各アイテムの操作や外観、別のプロジェクトから取り込んでいる `pose-lib/` はそのまま残ります。同期するファイルを増やすときは `scripts/sync.mjs` の `reader` と `profiles`、この表、テストを更新してください。

## 競合と記録

`--write` は全対象を先に検査します。前回の同期後にアイテム側で独自に変更・削除したファイルが一つでもあれば、書き込みを始めません。初回に既存の内容を置き換えられるのは、ペデスタル v2 とトナカイ v6 で確認したファイルのハッシュに一致するときだけです。競合した場合は差分を確認し、必要な変更を正本に取り込むか、個別コードへ分離してください。双方が同じ内容になれば再同期できます。

同期時に各アイテムの `src/henshin/SOURCE.json` に、対象名、kit の HEAD、同期対象に未コミットの変更があったか、日時、ファイルごとの SHA-256 を記録します。Git の履歴がない配布用の写しでは HEAD と変更の有無は `null` です。比較時は CRLF と LF を同じ扱いにします。一致していれば再実行しても日時は変わりません。記録は対応するファイルと一緒に管理してください。

## 確認

`node --test scripts/sync.test.mjs` で一時フォルダーを使って同期処理だけをテストできます。実際の更新後は対象のアイテムごとに `npm run typecheck`、`npm run build` と開発ページでの表示・操作確認を行います。同期コマンドはコミットや公開を行いません。
