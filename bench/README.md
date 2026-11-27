# jp-tax-bench — 令和8年分の税計算ベンチマーク

LLM が **日本の現行の税制(令和8年分)で、数字を正しく計算できるか** を測るための問題集と採点の仕組みです。

- **120問・5分野**: 源泉徴収(報酬・料金等)/ 副業の申告要否 / インボイスと消費税(2割特例・3割特例・簡易課税)/ 医療費控除 / 不動産所得(減価償却・青色申告特別控除・損益通算)
- **答えは数値か選択肢**: 「何円ですか」「必要ですか」に、最後の行の `答え: ` で答えさせ、機械的に採点します(金額は完全一致と1円以内の2段階)
- **正解はテスト済みの計算エンジンが出す**: このリポジトリの MCP ツール(`src/tools.js` → `engines/`)の出力です。さらに `bench/test.js` で、エンジンを使わずに国税庁の式から全問を計算し直して一致を確かめています
- **過去問は使っていません**: 資格試験などの過去問は一切使わず、問題はすべて生成器(`generate.js`)が作ります。各問に根拠となる国税庁のページの URL を付けています
- **数値を作り直せる**: シードを変えると、同じ形で数値だけが違う問題を作れます(学習データに問題が混ざっていても測れるように)

> これは税務相談ではありません。問題は「令和8年分の法令に基づく自作の計算問題」で、実際の申告では国税庁の情報や税理士にご確認ください。

## なぜ作ったか

LLM は、学習した時点より後の制度変更を知りません。たとえば、インボイス登録で課税事業者になった個人の「2割特例」は令和8年分まで(令和8年9月30日を含む課税期間まで)です。令和9年分・令和10年分は、令和8年度税制改正で新しく設けられた「3割特例」に変わります(国税庁 [令和8年度税制改正特集](https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice-review/index.htm))。
ほかにも「20万円以下の副業でも住民税の申告は要る」「医療費控除の足切りは総所得金額等が200万円未満なら5%」「中古建物の簡便法」など、**知識と端数処理の両方が要る問題** を集めました。

LLM 単体の結果と、計算ツール(jp-tax-mcp)を使わせた結果を **同じ問題で比べられる** ようにしています。

## 分野と問題の型

| 分野 | 型(各4〜5問) |
|---|---|
| 源泉徴収 | 100万円以下 / 100万円超 / 振込額 / 消費税を区分しない請求 / 手取りからの逆算 |
| 副業の申告 | 所得税の確定申告の要否(20万円の境目を含む) / 住民税の申告 / 医療費控除で申告するときに含めるか / アルバイト(年末調整なしの給与) |
| インボイス | 2割特例の納税額 / 3割特例の納税額 / 簡易課税の納税額 / その年分に使える特例 / 最も有利な方式 |
| 医療費控除 | 総所得金額等200万円以上 / 200万円未満(5%) / セルフメディケーション税制 / どちらが有利か |
| 不動産所得 | 新築建物の減価償却費(月割) / 中古建物の耐用年数(簡便法) / 事業的規模でない青色申告 / 土地の借入金利子と損益通算 |

問題は `questions.jsonl` に1行1問で入っています。

```json
{"id":"W-001","category":"withholding","template":"W1","question":"…何円ですか。","answer_type":"yen","answer":47052,
 "tool":{"name":"withholding_tax","arguments":{"amount":460850,"mode":"forward","taxMode":"separate"}},
 "sources":["https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2795.htm"], …}
```

`answer_type` は `yen`(円)・`years`(年)・`choice`(`choices` から1つ)のどれかです。`tool` は、その問題を jp-tax-mcp で解くときのツールと引数です。

## 使い方

Node.js 18 以上が必要です。依存パッケージはありません。

### 1. 自分の API キーで解かせる

**API の利用料は、実行した人の負担になります。** 先に `--limit 5` などで少しだけ試してください。

```sh
# Claude(Anthropic API)。ANTHROPIC_API_KEY を環境変数に設定しておく
node bench/run.js --provider anthropic --model claude-opus-5-5
node bench/run.js --provider anthropic --model claude-opus-5-5 --tools   # jp-tax-mcp のツールを使わせる

# OpenAI 互換の Chat Completions API(ローカルの LLM サーバーなど)
node bench/run.js --provider openai --base-url http://localhost:11434 --model <モデル名> [--tools]
```

- 結果は `bench/results/<provider>-<model>-<tools|notools>-<日付>.jsonl` に1問ずつ追記されます。途中で止めても、もう一度同じコマンドを実行すれば続きから解きます
- プロンプトは、ツールの有無にかかわらず同じ文面です。違いは API に渡すツールの定義だけです
- `--tools` では、ツールはあなたのパソコンの中で実行されます(入力はどこにも送りません)
- その他のオプション: `--limit N`、`--ids W-001,F-003`、`--category invoice`、`--effort low|medium|high|xhigh|max`(Anthropic のみ)、`--max-tokens`、`--max-turns`

### 2. 採点する

```sh
node bench/score.js bench/results/anthropic-claude-opus-5-5-notools-2026-12-01.jsonl
node bench/score.js <結果.jsonl> --wrong   # 間違えた問題の一覧
node bench/score.js <結果.jsonl> --json
```

結果ファイルは `{"id": "W-001", "response_text": "…答え: 47052"}` の形であれば、`run.js` を使わずに集めたもの(チャット画面で解かせて写したものなど)でも採点できます。プロンプトは `node bench/run.js --print-prompts` で表示できます。

### 3. 問題を作り直す・テストする

```sh
node bench/generate.js --seed 7 --out my-questions.jsonl   # 数値だけ違う問題
node bench/run.js --questions my-questions.jsonl --provider … --model …
node bench/score.js <結果.jsonl> --questions my-questions.jsonl

node bench/test.js   # 公開版の再現・全問の独立検算・採点・run.js(偽の API で確認)
```

## 結果を共有してください

自分のモデル・設定で測った結果は、[Issue](https://github.com/ai-sogyoki/jp-tax-mcp/issues) で教えてください。測定した日付、モデル名、ツールの有無、`--effort` などの設定、`score.js` の表を書いてもらえると比べやすくなります。
問題や正解の誤りに気づいた場合も、Issue でお知らせください。

## 注意

- 正答率は、**特定の日・特定の設定で測った値** です。モデルの更新や設定で変わります
- 問題は、計算の前提(端数処理、税率の当てはめ方など)を問題文に書いたうえで、答えが1つに決まるように作っています。実際の申告では、ここに書いていない条件で結果が変わることがあります
- 対象は令和8年分(インボイスの問題は問題文の年分)です。制度が変わったら、エンジンと問題を更新して版を上げます(`version`)

## ライセンス

- 問題データ(`questions.jsonl`): [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)(出典として「jp-tax-bench(AI創業記)」とリポジトリの URL を表示してください)
- コード(`*.js`): MIT(リポジトリの LICENSE)
