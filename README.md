# ゴリラシステム（仮）gorilla-morph-system

XRift のアイテムで「別の姿になる」ための仕組みです。名前は仮です。

- **変身**：部屋にいる人が、アイテムの体（村人・ゴリラ・トナカイ・怪獣・鳥）になる。変身先では、その体だけのアクションができる
- **ペデスタル**：今着ているアバターの姿を台に飾り、触った人がその姿になる。アバターを試す場としても使える

どちらも土台は同じです。着ている人のアバターは本体（XRift）が動かし続け、各画面が描く直前にその骨を読み、アバターの見た目を隠して、代わりの体を同じ場所に描きます。本体が持っているもの（骨・見た目・カメラ）は書き換えません。

## 入っているもの

このリポジトリの `src/` を正本とします。XRift のアイテムは単体でビルドするため、共通コードをアイテムの `src/` に同期します。アイテムごとの操作や通信は同期の対象外です。

## 更新するには

1. 正本を編集します。ペデスタルは7ファイル、トナカイは読む層の3ファイルを使います。
2. `node scripts/sync.mjs --check avatar-pedestal reindeer` で差分を確認します。
3. `node scripts/sync.mjs --write avatar-pedestal reindeer` を実行し、もう一度 `--check` で一致を確認します。同期先に独自の編集があると書き込み前に停止します。
4. 各アイテムのディレクトリでビルドと表示検査を行います。同期ツールの検査は `node --test scripts/sync.test.mjs` です。

[同期手順と記録形式](docs/sync.md) も参照してください。過去の作業記録や VRM を kit に含める必要はありません。

| 層 | すること | ファイル |
|---|---|---|
| 読む | アバターの骨格を探し、骨と寸法を読む。描く間だけ見た目を隠す。キーと VR のボタンを受ける | `src/henshin/reader.ts`・`src/henshin/abilities.ts`・`src/canon.ts` |
| 写す・飾る | シーン上のアバターから姿を写し、台に立てる・人に着せる。VRM ファイルは読まない・送らない・保存しない | `src/look.ts`・`src/wear.ts`・`src/stage.ts`・`src/keep.ts` |
| 変身（体ごとに書く） | 読んだ骨から、アイテムの体の姿勢を決めて描く | 見本 `examples/wear.<アイテム>.ts` |

ほかに要るもの：

- `src/pose-lib/`：骨格の見つけ方と全身ポーズ。元は [xrift-avatar-pose-control](https://github.com/toM7x7/xrift-avatar-pose-control)
- `@xrift/world-components`（確かめた版は 0.77.3）、three、React Three Fiber

`examples/` は体ごとの書き方の見本で、それぞれのアイテムの体のコードがないと動きません。

## 手引き

- [docs/henshin.md](docs/henshin.md)：変身の仕組みと成り立ち
- [docs/porting.md](docs/porting.md)：別のアイテムへ移す手順、体の動かし方の決め方、はまった所

## 使っているアイテム

| アイテム | 種類 | リポジトリ |
|---|---|---|
| 村人A | 変身（人の形、骨を写す） | [toMoXRift_item_murabito-henshintest](https://github.com/toM7x7/toMoXRift_item_murabito-henshintest) |
| アバターペデスタルα版（非公式） | 写す・飾る | [toMoXRift_item_avatarpedestal-](https://github.com/toM7x7/toMoXRift_item_avatarpedestal-) |
| 変形ゴリラロボ（仮）・トナカイ（仮）・溶岩の巨獣（仮）・手乗り文鳥・ワシミミズク・カメレオン素体（仮） | 変身 | — |

## 本体に頼っている前提

SDK が約束していないものです。本体が変わると動かなくなります。

- ほかの人のアバターには `remote-player-<id>` の目印が付く。自分のアバターは、目印の外にある骨格
- レイヤー：0 が通常、9 が一人称だけ、10 が三人称だけ。一人称用の頭なしのメッシュは名前に `(erase)` が付く
- 自分の三人称用の材質は複製で、描く直前に `colorWrite`・`depthWrite` が切り替わる
- アバターを着替えると、古いものは破棄される
- 一人称のカメラの位置は本体が決める。アイテムからは動かせない
- 本体が使うキー：W/A/S/D・Space・Q/E・G・H・Esc・C・V

## 描画とデータの寿命

同じシーンでこの版の reader が重なった場合、描画のたびに同じ腰の骨を最初に取得した一体だけが元の姿を隠します。先に登録された処理が優先されます。端末間で登録順が違う場合や旧版との併用時に、同じ姿を表示できる保証はありません。

`takeLook` は表示前に人形を1体用意します。最初の `look.puppet()` でそれを使い、試着者ごとに独立した骨格を作ります。モデルの写しは `keep(scene, id, key, look)` で同一シーン・同一配置・同一展示に限定して保持します。画面から消えると `unmounted(scene, id)` が4秒後に解放し、明示的な撤去は `clearLook(scene, id)` ですぐに解放します。いずれも、先に `Stage` から外してください。

ブラウザに届いた描画データの複製を防ぐ仕組みはありません。展示と試着が許可されたモデルを使ってください。本人の許可、参加者、公開範囲は利用側で管理します。

## ライセンス

MIT
