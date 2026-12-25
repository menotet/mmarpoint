# mmarpoint

PowerPoint のように操作できる [Marp](https://marp.app/) エディターです。スライド上の操作は Markdown に、Markdown の編集はスライドに、その場で反映されます。

## VS Code などとの同時編集

「ファイル」タブの「VS Code で編集」を押すと、自動保存がオンになり、同じファイルが VS Code で開きます。ほかのエディターで開いても同じように同期します。

- 別のエディターで**保存**した内容は、すぐスライドに反映されます。打ちながら反映させるには、VS Code の設定に次を加えます。

  ```json
  "files.autoSave": "afterDelay",
  "files.autoSaveDelay": 200
  ```
- 違う行の変更は自動で統合します。両方で同じ行を変えたときだけ、どちらを使うか確認します。

## 主な機能

- **発表者ツール**: 「スライドショー」タブでオンにして F5(または Alt+F5)。手元にノート・次のスライド・経過時間、もう一方の画面にスライドを出します。画面が 1 つのときは、スライドは別ウィンドウになります。
- **自作テーマ**: 「デザイン」タブの「テーマを追加」で CSS ファイルを登録します。ファイルは元の場所のまま使い、保存した変更はすぐ反映されます。先頭に `/* @theme 名前 */` が必要です。
- **はみ出し警告**: 内容が収まっていないスライドに、一覧で「!」が付きます。
- **複数選択と整列**: Shift+クリック、余白からのドラッグ、Ctrl+A で選び、「オブジェクト」タブの「整列」でそろえます。固定した段は対象外です。
- **作図**: 「挿入」タブの「作図」で、Mermaid の書き方から図を作ります。図は `images/` に SVG で保存され、元のテキストも含むため、ダブルクリックで編集し直せます。

## 開発

必要なもの: Rust(MSVC)、Node.js、WebView2(Windows 11 は標準搭載)

```
npm install
npm run app         # 開発モードで起動
npm run app:build     # インストーラーを作る(src-tauri/target/release/)
npm run app:portable  # インストール不要のフォルダーと zip を作る(src-tauri/target/portable/)
```

ポータブル版は、exe の隣の `config/` に設定(`settings.json`)と内部データを保存します。`config/` がなければ `%LOCALAPPDATA%\app.mmarpoint.editor` を使います。

## テスト

```
npm test                              # スライド解析・書き換えの単体テスト
cargo test --manifest-path src-tauri/Cargo.toml
npm run app:debug && npm run e2e:all  # 実アプリをマウスとキーで操作する(3 組を並列に実行)
node tests/portable.mjs src-tauri/target/portable/mmarpoint --audience  # ポータブル版の設定の保存
```

## 構成

| 場所 | 役割 |
| --- | --- |
| `src-tauri/src/files.rs` | 開く・保存・画像の取り込み(Rust) |
| `src-tauri/src/pdf.rs` | WebView2 による PDF 出力(Rust) |
| `src-tauri/src/sync.rs`, `src/merge.ts` | 別のアプリによる変更の検知と、両方の変更の統合 |
| `src-tauri/src/present.rs`, `src/present.ts`, `src/audience.ts` | スライドショーと発表者ツール |
| `src/diagram*.ts`, `src/themes.ts`, `src/overflow.ts`, `src/arrange.ts` | 作図、自作テーマ、はみ出しの検出、整列 |
| `src/deck.ts` | Markdown の解析と書き換え。DOM に依存しない |
| `src/canvas.ts`, `src/inline.ts` | スライド上の編集と、Markdown への変換 |
| `src/store.ts` | 文書の状態。CodeMirror の Markdown が唯一の正 |

自由配置の図形や文字色は `class` と `<style scoped>` で保存します。Marp は標準で `style` 属性を取り除くため、この形なら VS Code 拡張や Marp CLI でも同じ表示になります。
