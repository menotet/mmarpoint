# mmarpoint

PowerPoint のように操作できる [Marp](https://marp.app/) エディターです。スライド上の操作は Markdown に、Markdown の編集はスライドに、その場で反映されます。

## 開発

必要なもの: Rust(MSVC)、Node.js、WebView2(Windows 11 は標準搭載)

```
npm install
npm run app         # 開発モードで起動
npm run app:build   # 配布用ビルド(src-tauri/target/release/)
```

## テスト

```
npm test                              # スライド解析・書き換えの単体テスト
cargo test --manifest-path src-tauri/Cargo.toml
npm run app:debug && npm run e2e      # 実アプリをマウスとキーで操作する
```

## 構成

| 場所 | 役割 |
| --- | --- |
| `src-tauri/src/files.rs` | 開く・保存・画像の取り込み(Rust) |
| `src-tauri/src/pdf.rs` | WebView2 による PDF 出力(Rust) |
| `src/deck.ts` | Markdown の解析と書き換え。DOM に依存しない |
| `src/canvas.ts`, `src/inline.ts` | スライド上の編集と、Markdown への変換 |
| `src/store.ts` | 文書の状態。CodeMirror の Markdown が唯一の正 |

自由配置の図形や文字色は `class` と `<style scoped>` で保存します。Marp は標準で `style` 属性を取り除くため、この形なら VS Code 拡張や Marp CLI でも同じ表示になります。
