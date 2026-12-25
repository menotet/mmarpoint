/** [name, Mermaid text] to start a diagram from. */
export const TEMPLATES: [string, string][] = [
  ['フローチャート', 'flowchart LR\n  A[申し込み] --> B{内容を確認}\n  B -->|問題なし| C[承認]\n  B -->|不備あり| D[差し戻し]\n  D --> A'],
  ['シーケンス図', 'sequenceDiagram\n  participant U as 利用者\n  participant S as サーバー\n  U->>S: ログイン\n  S-->>U: 結果を返す'],
  ['ガントチャート', 'gantt\n  title 開発計画\n  dateFormat YYYY-MM-DD\n  axisFormat %m/%d\n  section 設計\n  要件定義 :a1, 2026-04-01, 10d\n  画面設計 :a2, after a1, 7d\n  section 開発\n  実装 :b1, after a2, 14d'],
  ['状態遷移図', 'stateDiagram-v2\n  [*] --> 待機\n  待機 --> 実行中: 開始\n  実行中 --> 待機: 完了\n  実行中 --> [*]: 中止'],
  ['クラス図', 'classDiagram\n  Animal <|-- Dog\n  Animal <|-- Cat\n  class Animal {\n    +String name\n    +speak()\n  }'],
  ['ER 図', 'erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ ITEM : contains'],
  ['マインドマップ', 'mindmap\n  root((新製品))\n    市場\n      国内\n      海外\n    機能\n    価格'],
  ['円グラフ', 'pie showData\n  title 売上の内訳\n  "製品 A" : 45\n  "製品 B" : 30\n  "その他" : 25'],
]
