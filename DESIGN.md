# 授業で使う英語表現の練習　画面設計仕様

学生が練習範囲を選び、自分のペースで英語を確認し、苦手な表現に戻れることを優先する。画面の構成は Apple Human Interface Guidelines（HIG）の視覚的階層、可読性、操作性を主軸に決める。Web上での検証には [WCAG 2.2](https://www.w3.org/TR/WCAG22/) の該当達成基準を使う。

## 6つのデザインシステムの比較

表中の数値は各システムの例である。各社のポイント、dp、sp、CSSピクセルは別の単位であり、教材に適用する値は次節にまとめた。表の文字サイズと行の高さは「文字サイズ／行の高さ」の順で示す。

| 公式資料 | 余白とグリッド | 文字と画面幅への対応 | この教材への適用 |
| --- | --- | --- | --- |
| Apple HIG [レイアウト](https://developer.apple.com/design/human-interface-guidelines/layout)・[文字](https://developer.apple.com/design/human-interface-guidelines/typography)・[アクセシビリティ](https://developer.apple.com/design/human-interface-guidelines/accessibility)・[ボタン](https://developer.apple.com/design/human-interface-guidelines/buttons) | 端末の安全領域とガイドに沿って配置。iOS／iPadOSの操作領域の標準値は44×44pt | iOS／iPadOSの文字の標準値は17pt。文字拡大、ウィンドウの変化、明暗両方に対応 | 各状態で主操作を1つに絞る。システム書体、文字拡大、十分な押下領域を優先 |
| Google Material 3 [適応型レイアウト](https://developer.android.com/codelabs/adaptive-material-guidance)・[幅の区分](https://developer.android.com/develop/adaptive-apps/guides/use-window-size-classes)・[文字](https://developer.android.com/develop/ui/compose/designsystems/material3) | 利用できる幅に合わせて余白や領域を再構成。幅の区分に600dpと840dpの境界がある | 見出し、本文、ラベルなどを用途別に整理。大きい本文は16／24 | 端末名に依存しない3段階の配置と、文字量による再配置を併用 |
| Microsoft Fluent 2 [レイアウト](https://fluent2.microsoft.design/layout)・[文字](https://fluent2.microsoft.design/typography)・[トークン](https://fluent2.microsoft.design/design-tokens) | 4px基準。アイコン調整用の例外値もある。列グリッドの例は12列 | Webの本文例は14／20px。幅に応じて外余白と列間を変更 | 4px基準を採用。アイコン専用の例外値は使わず、余白を共通変数で管理 |
| IBM Carbon [余白](https://carbondesignsystem.com/elements/spacing/overview/)・[グリッド](https://carbondesignsystem.com/elements/2x-grid/overview/)・[文字](https://carbondesignsystem.com/elements/typography/type-sets/) | 2・4・8の倍数による段階と、領域を二分していく2xグリッド | 本文に14／20px、16／24pxなどを用意。幅の区分ごとに使う段階を選ぶ | 変数の数値は固定し、画面幅に合わせて外余白・内余白の参照先を変更 |
| Atlassian [余白](https://atlassian.design/foundations/spacing/)・[グリッド](https://atlassian.design/foundations/grid/)・[文字](https://atlassian.design/foundations/typography/) | 8pxを基準に分数倍も定義。画面幅によって2・6・12列などに変更 | 本文例は14／20px、大きい本文は16／24px。列間と外余白も変化 | ラベルと入力欄を近づけ、別の操作群との間は広くする。独自の8px系列は追加しない |
| Ant Design [グリッド](https://ant.design/components/grid/)・[文字](https://ant.design/docs/spec/font/) | 24列を分割し、列間に16＋8n pxを推奨 | 基本文字例は14／22px。幅に応じて列の占有幅や列間を変更 | 2・3・4等分を利用。教材のフォームは必要な列数だけをCSS Gridで作る |

## 共通の数値と適用範囲

### 余白

すべての画面で**4 CSS pxを1単位**とする。要素間の距離、内側の余白、外側の余白には次の系列だけを使う。数値を直接書く代わりに、共通変数か用途別の参照名を指定する。

| 値 | CSS変数 | 用途 |
| ---: | --- | --- |
| 0 | 0 | 既定の余白の解除 |
| 4px | `--s1` | 説明文とラベルの間、スイッチのつまみの内側 |
| 8px | `--s2` | 入力欄とラベル、アイコンと本文、自己評価の選択肢の間 |
| 12px | `--s3` | 狭い画面の列間、操作ボタンの間 |
| 16px | `--s4` | 小画面の外余白、設定項目の区切り |
| 24px | `--s6` | 中・大画面のパネル内余白、グループの間 |
| 32px | `--s8` | 大画面の外余白、見出しと次のグループの間 |
| 48px | `--s12` | 検索アイコンを避ける入力欄の左余白 |

中央寄せの残り幅は自動配分する。端末の安全領域が外余白を超えるときは、安全領域を確保する。文字、罫線、角丸、フォーカス枠の寸法は余白とは別に管理する。

### 画面幅と列

ヘッダー、本文、フッターの外枠は最大60remで中央にそろえる。幅の境界は37.5emと52.5em。表のpx換算はブラウザの既定文字サイズが16pxの場合である。

| 配置 | 外余白／パネル内／列間 | 練習方法・検索条件 | 出題順・音声・速度 | 結果 |
| --- | --- | --- | --- | --- |
| 600px未満 | 16／16／12px | 上から1列 | 初期表示では折り畳み、展開時は1列 | 2列 |
| 600〜839px | 24／24／16px | 2列 | 出題順を全幅、音声と速度を2列 | 4列 |
| 840px以上 | 32／24／16px | 2列 | 3列 | 4列 |

- 文字拡大で内容幅が31rem未満になると、設定は1列、結果は2列に戻す。18rem未満では結果も1列にし、説明に不要なアイコンを省く。
- 自己評価は欄の幅が18rem未満なら縦に並べる。18rem以上では文言の長さに応じた3列、30rem以上では均等な3列とする。
- 画面の拡大や回転で設定値と解答を失わない。スクロールに追従する固定ボタンで内容を覆わない。

### 文字と色

端末のシステム書体を使い、本文と入力文字を1rem、補足や件数を0.875rem、節見出しを1.125remにする。日本語の問題文は1.25〜1.5rem、英語例と画面見出しは1.5／1.75／2rem。本文の行高は1.6、補足は1.5、複数行の英語は1.4とする。個々の欄の高さを固定せず、選択値も折り返す。

| 用途 | ライト | ダーク |
| --- | --- | --- |
| 背景／パネル | #F5F6FA／#FFFFFF | #0D0F14／#17191F |
| 本文／補足 | #171C28／#525E73 | #F3F5FB／#B6BED0 |
| 主操作の地色／文字 | #1458D6／#FFFFFF | #97BDFF／#082452 |
| 選択面／操作部の境界 | #EDF4FF／#838B9C | #1B2B46／#80899C |
| フォーカス／警告文字 | #7731CB／#AB2339 | #E0B1FF／#FFACB3 |

初回は端末の明暗設定に従い、手動で変更した後はブラウザに保存した選択を優先する。通常の文字は[4.5対1以上](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)、操作に必要な境界と状態の識別は[3対1以上](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)を確保する。

## 画面と操作の規則

| 対象 | 優先する操作と状態の伝え方 |
| --- | --- |
| 開始 | 練習方法をラジオボタンで選択。選択中はチェックと枠で示す。検索結果が0件なら理由を示し、開始を無効にする。教材の読み込み失敗時は再読み込みを提供 |
| 出題・解答 | 日本語、英語、補足、自己評価の順で読む。出題中は「英語を表示」、解答後は「次へ」または「練習を終える」、一時停止中は「再開する」を強調 |
| 自己評価・お気に入り | 押下状態を支援技術に伝える。自己評価はチェックと文言、お気に入りは星の塗りでも区別。未評価のまま進める |
| 結果 | 「言えた」「少し迷った」「言えなかった」「未評価」を同じ順で表示。要復習があればその再練習を、なければ「もう一度練習する」を強調 |
| 記録・エラー | 保存、読み込み、消去を区別し、記録統合と消去の前に確認する。音声の失敗時は文字で続ける方法と再試行を提示 |

- 操作領域は縦横とも48 CSS px以上。ボタンや入力欄の角丸は0.75rem、パネルは1.25rem。フォーカスは3pxの輪郭と4pxの間隔で示す。[操作領域の基準](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)を踏まえた本教材の採用値である。
- キーボード操作では本文への移動、見出し、現在の問題、表示された英文へ順に移動できるようにする。入力中は標準操作を優先する。[英字1文字のショートカット](https://www.w3.org/WAI/WCAG22/Understanding/character-key-shortcuts.html)は無効にできる。
- 時間制限なしと音声なしを初期値とする。動きを減らす設定では残り時間を整数秒で表示し、連続的に縮むバーを隠す。

## 変更時の確認

余白、配色、ラベルの参照先は自動テストで検査する。ブラウザでは開始、設定の展開、記録の引き継ぎ、検索結果なし、出題、休止、解答、結果、読み込み失敗と復帰を確認する。特に[幅320 CSS pxでの折り返し](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)、[文字の200％拡大](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html)、[文字間隔の変更](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html)、明暗両方の配色、キーボードだけでの操作を点検する。
