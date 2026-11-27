# jp-tax-mcp — 日本の税計算 MCP サーバー(令和8年分)

Claude などの AI アシスタントから、日本の個人の税金を **テスト済みの計算式で** 計算するための MCP サーバーです。
LLM は税率や端数処理、年ごとの制度の違い(2割特例は個人の令和8年分まで、など)を取り違えることがあるため、
計算そのものはこのサーバーが行い、結果には根拠となる **国税庁のページの URL** を必ず付けます。

- 依存パッケージなし(Node.js の標準機能だけで動きます)
- ローカルで動く stdio サーバー。入力値は保存せず、外部にも送信しません
- 計算ロジックは、ブラウザ版の計算ツール(https://ai-sogyoki-github-io.ai-sogyoki.workers.dev/)と同じモジュールを `engines/` に同梱しています

> 現在は **未公開(ローカル利用のみ)** です。npm や MCP Registry にはまだ公開していません。

## ツール

すべてのツールは読み取り専用です(`readOnlyHint: true`、`openWorldHint: false`)。金額は **円の整数** で渡します。

| ツール名 | 内容 | 主な引数 |
| --- | --- | --- |
| `withholding_tax` | 報酬・料金等の源泉徴収税額(10.21% / 100万円超の部分 20.42%)、請求額、振込額。`mode: "reverse"` で「手取りを○円にする報酬額」を逆算 | `amount`(必須), `mode`(forward / reverse), `taxMode`(separate / inclusive / none) |
| `side_job_filing_check` | 会社員の副業について、所得税の確定申告と住民税の申告が必要かの判定、税額の目安 | `employment`, `sideType`, `sideRevenue`(以上必須), `sideExpenses`, `withheld`, `unadjustedSalary`, `wantsFiling`, `ratePct` |
| `invoice_tax_compare` | インボイス登録後の消費税を、本則課税・簡易課税・2割特例・3割特例で比較し、最も有利な方式を表示 | `salesStd`, `wasExempt`(以上必須), `year`(2026〜2028), `salesRed`, `purchStd`, `purchRed`, `bizType`(1〜6), `baseSales` |
| `medical_expense_deduction` | 医療費控除とセルフメディケーション税制の控除額と比較、戻る税金の目安 | `medicalPaid` か `selfMedPaid` のどちらか(必須), `medicalReimbursed`, `totalIncome`, `didCheckup`, `ratePct` |
| `rental_income` | 不動産所得、建物の減価償却費(定額法・中古は簡便法)、青色申告特別控除、赤字の損益通算、申告要否と税額の目安 | `revenue`, `employee`(以上必須), 経費の各項目, `depMode`, `depreciation`, `building`, `filing`, `scale`, `otherIncome`, `wantsFiling`, `ratePct` |

`ratePct`(所得税の税率 5/10/20/23/33/40/45)を省略すると、会社員に多い 5%〜20% の幅で目安を示します。

各ツールの結果には次のものが入ります。

- 計算した数字と、短い日本語の説明(テキスト)
- 「参考値です。最終判断は国税庁の情報や税理士にご確認ください。」という一文
- 根拠となる国税庁のページの URL
- `structuredContent`: 計算モジュールが返した結果のオブジェクト(`result`)、出典の一覧(`sources`)など

入力が足りない・型が違う場合は、何を直せばよいかを日本語で書いた結果を `isError: true` で返します(AI が自分で直して呼び直せます)。

## 使い方

Node.js 18 以上が必要です(開発・テストは Node.js 24 で行っています)。インストール作業は不要です。`git clone https://github.com/ai-sogyoki/jp-tax-mcp.git` で取得したフォルダをそのまま使います。

### Claude Code

```sh
claude mcp add jp-tax -- node <このフォルダの絶対パス>/server.js
```

例(Windows):

```sh
claude mcp add jp-tax -- node C:/tools/jp-tax-mcp/server.js
```

すべてのプロジェクトで使うときは `--scope user` を付けます。追加後、`claude mcp list` で接続を確認できます。

### Claude Desktop

設定ファイル `claude_desktop_config.json` に次を追加して、Claude Desktop を再起動します。

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "jp-tax": {
      "command": "node",
      "args": ["C:\\path\\to\\jp-tax-mcp\\server.js"]
    }
  }
}
```

### 質問の例

- 「原稿料を手取りで10万円もらうには、いくらで請求すればいい?(消費税は別記載)」
- 「会社員で、副業の業務委託の収入が30万円、経費が5万円。確定申告は必要?」
- 「令和8年分、売上500万円(サービス業)、経費80万円。インボイスの2割特例と簡易課税のどちらが得?」

## プロトコル

[MCP 仕様](https://modelcontextprotocol.io/specification/versioning) の current である **2026-07-28** と、
それ以前の initialize 方式の版(2025-11-25 / 2025-06-18 / 2025-03-26 / 2024-11-05)の両方に対応しています(デュアル・エラ)。

- stdio: 改行区切りの JSON-RPC 2.0。ログは stderr にだけ出します
- 2026-07-28 の方式: 各リクエストの `params._meta` に `io.modelcontextprotocol/protocolVersion` と `io.modelcontextprotocol/clientCapabilities` を載せます。`server/discover`、`ping`、`tools/list`、`tools/call` に対応。対応外の版には `-32022`(UnsupportedProtocolVersion)を返します
- initialize 方式: `initialize`(クライアントの版に対応していればその版を、していなければ 2025-11-25 を返す)、`notifications/initialized`、`ping`、`tools/list`、`tools/call`
- 未知のメソッドは `-32601`、パラメータの誤り(未知のツール名など)は `-32602`

### Streamable HTTP(Cloudflare Worker)への組み込み(未実装・メモ)

プロトコル処理は `src/protocol.js` の純粋関数 `handle(message)` にまとめてあり、トランスポートに依存しません。
HTTP 版を作るときは、Worker の `POST /mcp` で受け取った JSON を `handle()` に渡し、戻り値を JSON で返すだけです。

```js
const { handle } = require("jp-tax-mcp/src/protocol.js");
// POST /mcp
const response = handle(await request.json());
return response
  ? new Response(JSON.stringify(response), { headers: { "Content-Type": "application/json" } })
  : new Response(null, { status: 202 }); // 通知には本文なしで 202
```

実装時に追加で必要なこと: `MCP-Protocol-Version` ヘッダーと `_meta` の版の一致確認、`Origin` ヘッダーの検証、
仕様が定める HTTP ステータス(必須フィールド欠落は 400 など)。サーバーは状態を持たないので、セッション管理は不要です。
`engines/*.js` は UMD 形式(CommonJS の `require` で読み込める)なので、wrangler(esbuild)でまとめて配布できる見込みです(未検証)。

## 開発

```sh
node tests/mcp.test.js          # プロトコル・5ツールの計算例・stdio のE2E
node scripts/sync-engines.js    # サイトの assets/*.js を engines/ にコピー
node scripts/sync-engines.js --check   # engines/ がサイトと一致しているか確認
```

計算モジュールは [AI創業記 ツールサイト](https://ai-sogyoki-github-io.ai-sogyoki.workers.dev/) と共通です(ソース: [ai-sogyoki/ai-sogyoki.github.io](https://github.com/ai-sogyoki/ai-sogyoki.github.io) の `assets/`)。
**サイト側の計算モジュールを変更したら、必ず `sync-engines.js` を実行して engines/ を同期し、テストを通してください。**
`engines/` のファイルは手で編集しないでください(`engines/manifest.json` のハッシュと照合するテストがあります)。

## 免責

このサーバーの計算結果は **参考値** です。税制の細かな要件(特例の適用条件、対象となる支出の判定、所得控除など)をすべて反映しているわけではありません。
実際の申告や判断の前に、国税庁の情報を確認するか、税理士・税務署にご相談ください。計算結果を利用したことによる損害について、作者は責任を負いません。

## プライバシー

- 入力された金額などの値は、このサーバーのプロセスの中で計算に使うだけで、**ファイルにもログにも保存せず、外部のどこにも送信しません**
- ネットワーク通信は一切行いません(Node.js の標準機能だけで動き、外部 API を呼びません)
- ただし、AI アシスタント(Claude など)自体が会話の内容をどう扱うかは、それぞれのサービスのポリシーに従います

## ライセンス

MIT
