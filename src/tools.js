// MCP ツールの定義と実行。計算は engines/(ツールサイトの assets/*.js のコピー)に任せ、
// ここでは入力の検証、エンジンへの受け渡し、日本語の説明文と出典URLの付与だけを行う。
// 入力値はどこにも保存・送信しない(このファイルは状態を持たない)。
"use strict";

const Withholding = require("../engines/withholding.js");
const Fukugyo = require("../engines/fukugyo.js");
const Invoice = require("../engines/invoice.js");
const Iryohi = require("../engines/iryohi.js");
const Fudosan = require("../engines/fudosan.js");
const { validate } = require("./validate.js");

const DISCLAIMER = "参考値です。最終判断は国税庁の情報や税理士にご確認ください。";
const MAX_YEN = 1000000000000; // 1兆円。整数演算が安全な範囲に収まるよう上限を置く

// 出典(URL はエンジンの冒頭コメントとサイトの各ページに載っているものと同じ)
const SOURCES = {
  NTA2795: ["国税庁 タックスアンサー No.2795(報酬・料金等の源泉徴収税額)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2795.htm"],
  NTA2792: ["国税庁 タックスアンサー No.2792(源泉徴収が必要な報酬・料金等)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/gensen/2792.htm"],
  NTA1900: ["国税庁 タックスアンサー No.1900(給与所得者で確定申告が必要な人)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1900.htm"],
  NTA1900QA: ["国税庁 No.1900 Q&A", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1900_qa.htm"],
  NTA2250: ["国税庁 タックスアンサー No.2250(損益通算)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2250.htm"],
  NTA2260: ["国税庁 タックスアンサー No.2260(所得税の税率)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2260.htm"],
  CITY: ["お住まいの市区町村の住民税申告の案内", null],
  NTA2WARI: ["国税庁 2割特例 特設ページ", "https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice_2tokurei.htm"],
  NTA3WARI: ["国税庁 令和8年度税制改正特集(3割特例)", "https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice-review/index.htm"],
  NTA6505: ["国税庁 タックスアンサー No.6505(簡易課税制度)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6505.htm"],
  NTA1120: ["国税庁 タックスアンサー No.1120(医療費控除)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1120.htm"],
  NTA1122: ["国税庁 タックスアンサー No.1122(医療費控除の対象となる医療費)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1122.htm"],
  NTA1129: ["国税庁 タックスアンサー No.1129(セルフメディケーション税制)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1129.htm"],
  NTA1370: ["国税庁 タックスアンサー No.1370(不動産収入を受け取ったとき)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1370.htm"],
  NTA1373: ["国税庁 タックスアンサー No.1373(事業的規模の判定)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1373.htm"],
  NTA1391: ["国税庁 タックスアンサー No.1391(不動産所得の赤字と損益通算)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1391.htm"],
  NTA2072: ["国税庁 タックスアンサー No.2072(青色申告特別控除)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2072.htm"],
  NTA2100: ["国税庁 タックスアンサー No.2100(減価償却のあらまし)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2100.htm"],
  NTA2106: ["国税庁 タックスアンサー No.2106(定額法と定率法)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm"],
  NTA2108: ["国税庁 タックスアンサー No.2108(中古資産の耐用年数・簡便法)", "https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2108.htm"],
  AOFUDO: ["国税庁 青色申告決算書(不動産所得用)の書き方", "https://www.nta.go.jp/taxes/shiraberu/shinkoku/tebiki/2025/pdf/039.pdf"],
  KEISAN: ["国税庁 確定申告書等作成コーナー よくある質問(減価償却費の端数処理)", "https://www.keisan.nta.go.jp/r5yokuaru/aoiroshinkoku/hitsuyokeihi/genkashokyakuhi/hasushori.html"]
};

const ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const yen = (n) => n.toLocaleString("ja-JP") + "円";
const yenSigned = (n) => (n < 0 ? "△" + yen(-n) : yen(n));
const amount = (description) => ({ type: "integer", minimum: 0, maximum: MAX_YEN, description: description });
const RATE_SCHEMA = {
  type: "integer",
  enum: [5, 10, 20, 23, 33, 40, 45],
  description: "所得税の税率(%)。分からなければ省略すると、会社員に多い5%〜20%の幅で目安を示す"
};

// 本文・出典・注意書きをまとめて、MCP の CallToolResult を作る
function buildResult(title, lines, notes, sourceKeys, raw, extra) {
  const keys = sourceKeys.filter((k, i) => sourceKeys.indexOf(k) === i);
  const sources = keys.map((k) => ({ label: SOURCES[k][0], url: SOURCES[k][1] }));
  const text = ["【" + title + "】"]
    .concat(lines)
    .concat(notes.length ? ["", "【説明】"].concat(notes.map((n) => "・" + n)) : [])
    .concat(["", DISCLAIMER, "国税庁などの該当ページ:"])
    .concat(sources.map((s) => "・" + s.label + (s.url ? " " + s.url : "")))
    .join("\n");
  const structured = Object.assign({}, extra || {}, {
    result: raw,
    sources: sources,
    disclaimer: DISCLAIMER
  });
  return {
    content: [
      { type: "text", text: text },
      // 仕様の推奨(structuredContent を返すときは JSON も TextContent で返す)に従う
      { type: "text", text: JSON.stringify(structured) }
    ],
    structuredContent: structured
  };
}

function rateLines(estimateRates, values, fmt) {
  return estimateRates.map((p, i) => "  ・税率" + p + "%の場合: " + fmt(values[i], i));
}

// ---------------------------------------------------------------------------
// 1. 源泉徴収税額(順算・逆算)
// ---------------------------------------------------------------------------
const TAX_MODE_LABEL = {
  separate: "消費税を区分記載(源泉徴収は税抜の報酬にかかる)",
  inclusive: "税込で一括記載(源泉徴収は税込額にかかる)",
  none: "消費税を請求しない"
};

const withholdingTool = {
  name: "withholding_tax",
  title: "源泉徴収税額の計算・逆算(報酬・料金等)",
  description:
    "個人に支払う原稿料・講演料・デザイン料などの報酬・料金等から源泉徴収される所得税及び復興特別所得税を計算する。" +
    "税率は支払額100万円以下の部分が10.21%、100万円を超える部分が20.42%(1円未満切捨て)。消費税は標準税率10%で、請求額(税込)と振込額(手取り)も返す。" +
    "mode=\"reverse\" のときは、振込額が amount 以上になる最小の報酬額(税抜)を逆算する(「手取りで10万円ほしい」ときの請求額)。" +
    "金額はすべて円の整数。報酬が源泉徴収の対象かどうか(国税庁 No.2792)の判定、軽減税率8%、司法書士報酬などの特別な計算式には対応しない。",
  inputSchema: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: ["forward", "reverse"],
        description: "forward(既定): amount を報酬額(税抜)として税額と振込額を計算。reverse: amount を希望する振込額(手取り)として、必要な報酬額(税抜)を逆算"
      },
      amount: amount("金額(円)。forward では報酬額(消費税抜き)、reverse では希望する振込額"),
      taxMode: {
        type: "string",
        enum: ["separate", "inclusive", "none"],
        description: "separate(既定): 請求書で報酬と消費税を区分して記載。inclusive: 税込金額で一括記載(源泉徴収の対象が税込額になる)。none: 消費税を請求しない(免税事業者など)"
      }
    },
    required: ["amount"],
    additionalProperties: false
  },
  run(args) {
    const mode = args.mode || "forward";
    const taxMode = args.taxMode || "separate";
    const r = mode === "reverse" ? Withholding.reverse(args.amount, taxMode) : Withholding.compute(args.amount, taxMode);
    const lines = [];
    if (mode === "reverse") {
      lines.push("振込額を " + yen(args.amount) + " 以上にするには、報酬(税抜)を " + yen(r.reward) + " にします。", "");
    }
    lines.push(
      "請求書の書き方: " + TAX_MODE_LABEL[taxMode],
      "報酬(税抜): " + yen(r.reward),
      "消費税(10%): " + yen(r.consumptionTax),
      "請求額(税込): " + yen(r.total),
      "源泉徴収の対象額: " + yen(r.base),
      "源泉徴収税額(所得税及び復興特別所得税): " + yen(r.tax),
      "振込額(手取り): " + yen(r.net)
    );
    const notes = [];
    notes.push(r.base > 1000000
      ? "源泉徴収の対象額が100万円を超えるため、100万円までは10.21%、超える部分は20.42%で計算しています。"
      : "源泉徴収の対象額が100万円以下のため、10.21%(1円未満切捨て)で計算しています。");
    if (taxMode === "separate") notes.push("請求書で報酬と消費税が明確に区分されている場合は、税抜の報酬だけを源泉徴収の対象にできます。");
    if (taxMode === "inclusive") notes.push("消費税を区分せずに記載すると、税込金額全体が源泉徴収の対象になり、振込額が少なくなります。");
    if (mode === "reverse" && r.net > args.amount) notes.push("1円未満の切捨てがあるため、振込額がちょうど目標額にならない場合は、目標額を超える最小の報酬を返しています。");
    notes.push("源泉徴収された税金は、確定申告で精算します(納めすぎなら還付されます)。");
    return buildResult(mode === "reverse" ? "源泉徴収の逆算" : "源泉徴収税額の計算", lines, notes, ["NTA2795", "NTA2792"], r, {
      mode: mode,
      taxMode: taxMode
    });
  }
};

// ---------------------------------------------------------------------------
// 2. 副業の確定申告・住民税申告の要否
// ---------------------------------------------------------------------------
const FUKUGYO_INCOME = {
  required: "必要です",
  not_required: "不要です",
  optional: "不要ですが、してもよい(還付申告・控除のための申告)",
  check: "このツールでは判定できません。税務署・税理士にご確認ください"
};
const FUKUGYO_RESIDENT = {
  required: "必要です(20万円以下でも)",
  covered: "確定申告をすれば不要です",
  covered_if_filed: "確定申告をすれば不要。しない場合は市区町村への申告が必要です",
  not_required: "不要です",
  check: "市区町村・税務署にご確認ください"
};

const sideJobTool = {
  name: "side_job_filing_check",
  title: "副業の確定申告・住民税申告の要否チェック(令和8年分)",
  description:
    "会社員(給与所得者)の副業について、令和8年分の所得税の確定申告と住民税の申告が必要かを判定し、副業の所得にかかる税額の目安を計算する。" +
    "給与所得者の20万円ルール(国税庁 No.1900)、医療費控除・ふるさと納税などで申告するときは20万円以下の所得も含めること、" +
    "雑所得の赤字は給与と損益通算できないこと(No.2250)、住民税には20万円以下の申告不要ルールがないことを反映する。" +
    "税額の目安は副業の所得の分だけで、所得税は復興特別所得税込み(×1.021)、住民税は所得割10%。所得控除や給与側の税額は計算しない。" +
    "株式・FX・暗号資産(sideType=\"other\")は課税方式が異なるため判定しない。金額はすべて円の整数。",
  inputSchema: {
    type: "object",
    properties: {
      employment: {
        type: "string",
        enum: ["one", "two", "noadjust", "over20m"],
        description: "本業の給与の状況。one: 給与1か所で年末調整あり。two: 給与2か所以上。noadjust: 年末調整を受けていない。over20m: 給与の収入が2,000万円超"
      },
      sideType: {
        type: "string",
        enum: ["misc", "business", "salary", "other"],
        description: "副業の種類。misc: 業務委託・フリーランス等の雑所得。business: 事業所得。salary: アルバイト等の給与。other: 株式・FX・暗号資産(対象外)"
      },
      sideRevenue: amount("副業の年間の収入(円)。salary のときはアルバイトの給与収入"),
      sideExpenses: amount("副業の必要経費(円)。省略時は0"),
      withheld: amount("副業の報酬から源泉徴収された税額(円)。省略時は0"),
      unadjustedSalary: amount("employment=\"two\" のとき、年末調整されなかった給与の収入(円)"),
      wantsFiling: {
        type: "boolean",
        description: "医療費控除・ふるさと納税(ワンストップ特例を使わない)・住宅ローン控除の初年度などで、確定申告をする予定があるか"
      },
      ratePct: RATE_SCHEMA
    },
    required: ["employment", "sideType", "sideRevenue"],
    additionalProperties: false
  },
  run(args) {
    const r = Fukugyo.diagnose({
      employment: args.employment,
      sideType: args.sideType,
      sideRevenue: args.sideRevenue,
      sideExpenses: args.sideExpenses || 0,
      withheld: args.withheld || 0,
      unadjustedSalary: args.unadjustedSalary || 0,
      wantsFiling: !!args.wantsFiling,
      ratePct: args.ratePct == null ? null : args.ratePct
    });
    const lines = [
      "所得税の確定申告: " + FUKUGYO_INCOME[r.incomeTax],
      "住民税の申告: " + FUKUGYO_RESIDENT[r.residentTax]
    ];
    if (args.sideType !== "other" && args.sideType !== "salary") {
      lines.push("副業の所得(収入−経費): " + yenSigned(r.rawSideIncome) + (r.rawSideIncome < 0 ? "(税額の計算上は0円)" : ""));
    }
    if (r.mustIncludeSmallIncome) lines.push("確定申告をする場合は、20万円以下の副業の所得も含めて申告します。");
    if (r.estimate) {
      const e = r.estimate;
      const withheld = args.withheld || 0;
      lines.push("", "税額の目安(副業の所得の分):");
      lines.push.apply(lines, rateLines(e.rates, e.incomeTax, (t, i) => {
        const b = e.balance[i];
        let s = "所得税(復興特別所得税込み)約" + yen(t);
        if (withheld > 0 && r.incomeTax !== "not_required") {
          s += "、源泉徴収済み" + yen(withheld) + "を差し引くと" + (b >= 0 ? "約" + yen(b) + "の納付" : "約" + yen(-b) + "の還付");
        }
        return s;
      }));
      lines.push("  ・住民税(所得割10%): 約" + yen(e.residentTax));
    }
    // 判定できない場合(株式等・年末調整なし)もエンジンは出典を返さないため、No.1900 を必ず載せる
    return buildResult("副業の確定申告・住民税申告の判定(令和8年分)", lines, r.notes, ["NTA1900"].concat(r.sources), r, { taxYear: "令和8年分" });
  }
};

// ---------------------------------------------------------------------------
// 3. インボイス: 本則・簡易・2割特例・3割特例の比較
// ---------------------------------------------------------------------------
const METHOD_LABEL = { honsoku: "本則課税", kani: "簡易課税", niwari: "2割特例", sanwari: "3割特例" };
const STATUS_LABEL = { ok: "使える", conditional: "条件付きで使える", ng: "使えない", check: "要確認", need_input: "入力が足りない" };
const YEAR_LABEL = { 2026: "令和8年分", 2027: "令和9年分", 2028: "令和10年分" };

const invoiceTool = {
  name: "invoice_tax_compare",
  title: "インボイス登録後の消費税 2割特例・3割特例・簡易課税・本則課税の比較",
  description:
    "インボイス登録した個人事業者の消費税について、本則課税・簡易課税・2割特例(個人は令和8年分まで)・3割特例(個人の令和9年分・令和10年分)の" +
    "納付税額(消費税+地方消費税)を概算して比較し、最も有利な方式を返す。課税標準額は1,000円未満切捨て、納付税額は100円未満切捨て、地方消費税は消費税額の22/78。" +
    "本則課税は課税仕入れ(税抜)を渡したときだけ計算する(仕入税額は税抜額×税率の概算)。簡易課税は事業区分 bizType(1〜6)が必要。" +
    "2割・3割特例は、免税事業者がインボイス登録で課税事業者になった場合(wasExempt=true)かつ基準期間の課税売上高1,000万円以下が対象。" +
    "金額はすべて税抜・円の整数。法人、特定期間による課税事業者判定、届出の期限は判定しない。",
  inputSchema: {
    type: "object",
    properties: {
      year: { type: "integer", enum: [2026, 2027, 2028], description: "課税期間の年(暦年)。2026=令和8年分(既定)、2027=令和9年分、2028=令和10年分" },
      salesStd: amount("課税売上(税抜)のうち標準税率10%の分(円)"),
      salesRed: amount("課税売上(税抜)のうち軽減税率8%の分(円)。省略時は0"),
      purchStd: amount("課税仕入れ・経費(税抜)のうち10%の分(円)。本則課税を比較に含めるときに渡す"),
      purchRed: amount("課税仕入れ(税抜)のうち8%の分(円)"),
      bizType: { type: "integer", enum: [1, 2, 3, 4, 5, 6], description: "簡易課税の事業区分。1: 卸売業 2: 小売業 3: 製造業等 4: その他(飲食店等) 5: サービス業等 6: 不動産業。省略すると簡易課税は比較しない" },
      baseSales: amount("基準期間(2年前)の課税売上高(円)。省略時は0(1,000万円以下)として判定"),
      wasExempt: { type: "boolean", description: "免税事業者だったが、インボイス登録をきっかけに課税事業者になったか(2割・3割特例の要件)" }
    },
    required: ["salesStd", "wasExempt"],
    additionalProperties: false
  },
  run(args) {
    const year = args.year || 2026;
    const r = Invoice.compare({
      year: year,
      salesStd: args.salesStd,
      salesRed: args.salesRed || 0,
      purchStd: args.purchStd,
      purchRed: args.purchRed,
      bizType: args.bizType == null ? 0 : args.bizType,
      baseSales: args.baseSales || 0,
      wasExempt: args.wasExempt
    });
    const lines = [YEAR_LABEL[year] + "、売上税額(国税分): " + yen(r.outputTax), ""];
    for (const k of ["niwari", "sanwari", "kani", "honsoku"]) {
      const m = r.methods[k];
      let s = METHOD_LABEL[k] + ": " + STATUS_LABEL[m.status];
      if (m.tax) s += " — 納付税額 合計" + yenSigned(m.tax.total) + "(消費税 " + yenSigned(m.tax.national) + " + 地方消費税 " + yenSigned(m.tax.local) + ")" + (m.tax.total < 0 ? "(還付)" : "");
      s += "。" + m.reason;
      lines.push(s);
    }
    lines.push("");
    if (r.best.length) {
      const total = r.methods[r.best[0]].tax.total;
      lines.push("最も有利な方式: " + r.best.map((k) => METHOD_LABEL[k]).join("・") + "(納付税額 合計" + yenSigned(total) + ")");
    } else {
      lines.push("比較できる方式がありません(入力を追加するか、要確認の条件を確認してください)。");
    }
    const notes = r.notes.slice();
    if (args.baseSales == null) notes.push("基準期間(2年前)の課税売上高が未入力のため、1,000万円以下として判定しています。");
    if (r.methods.honsoku.status === "need_input") notes.push("本則課税と比べるには purchStd / purchRed(課税仕入れ・税抜)を渡してください。");
    return buildResult("インボイス登録後の消費税の比較(" + YEAR_LABEL[year] + ")", lines, notes, ["NTA2WARI", "NTA3WARI", "NTA6505"], r, {
      taxYear: YEAR_LABEL[year]
    });
  }
};

// ---------------------------------------------------------------------------
// 4. 医療費控除とセルフメディケーション税制
// ---------------------------------------------------------------------------
const BASIS_LABEL = {
  assumed: "総所得金額等が未入力のため10万円(200万円以上と仮定)",
  fixed: "10万円",
  percent: "総所得金額等の5%"
};
const BETTER_LABEL = { medical: "通常の医療費控除", selfMed: "セルフメディケーション税制", same: "どちらも同じ控除額" };

function refundLines(refund) {
  const lines = rateLines(refund.rates, refund.incomeTax, (t) => "所得税(復興特別所得税込み)約" + yen(t) + "が戻る目安");
  lines.push("  ・住民税(10%): 翌年度の住民税が約" + yen(refund.residentTax) + "減る目安");
  return lines;
}

const medicalTool = {
  name: "medical_expense_deduction",
  title: "医療費控除とセルフメディケーション税制の計算・比較(令和8年分)",
  description:
    "令和8年分の医療費控除(支払った医療費−保険金などの補てん額−足切り額。足切り額は10万円、総所得金額等が200万円未満ならその5%。上限200万円)と、" +
    "セルフメディケーション税制(対象医薬品の購入費−12,000円。上限88,000円。健康診断・予防接種などの取組が要件)を計算して比較し、" +
    "有利な方と、戻る税金の目安(所得税は復興特別所得税込み、住民税10%)を返す。両制度は選択適用で併用できない。" +
    "どの支出が対象になるか(国税庁 No.1122)は判定しない。補てん額は医療費ごとに差し引く必要があるため、合計で渡した場合は概算になる。" +
    "medicalPaid と selfMedPaid の少なくとも一方が必要。金額はすべて円の整数。",
  inputSchema: {
    type: "object",
    properties: {
      medicalPaid: amount("その年に支払った医療費の合計(円)。生計を一にする家族の分を含めてよい"),
      medicalReimbursed: amount("保険金・高額療養費などで補てんされる金額(円)。省略時は0"),
      totalIncome: { type: "integer", minimum: -MAX_YEN, maximum: MAX_YEN, description: "総所得金額等(円)。給与のみなら給与所得控除後の金額。省略すると200万円以上と仮定" },
      selfMedPaid: amount("セルフメディケーション税制の対象医薬品(スイッチOTC等)の購入費(円)"),
      didCheckup: { type: "boolean", description: "その年に健康診断・予防接種・がん検診などの「一定の取組」を行ったか(セルフメディケーション税制の要件)" },
      ratePct: RATE_SCHEMA
    },
    additionalProperties: false
  },
  validateExtra(args) {
    if (args.medicalPaid == null && args.selfMedPaid == null) {
      return ["medicalPaid(支払った医療費の合計)と selfMedPaid(対象医薬品の購入費)の少なくとも一方を指定してください。"];
    }
    return [];
  },
  run(args) {
    const r = Iryohi.calc({
      medicalPaid: args.medicalPaid,
      medicalReimbursed: args.medicalReimbursed || 0,
      totalIncome: args.totalIncome,
      selfMedPaid: args.selfMedPaid,
      didCheckup: !!args.didCheckup,
      ratePct: args.ratePct == null ? null : args.ratePct
    });
    const lines = [];
    const sources = ["NTA1120", "NTA1122"];
    if (r.medical) {
      const m = r.medical;
      lines.push(
        "通常の医療費控除: " + yen(m.deduction),
        "  (支払った医療費 " + yen(m.paid) + " − 補てん額 " + yen(m.reimbursed) + " − 足切り額 " + yen(m.threshold) + "[" + BASIS_LABEL[m.thresholdBasis] + "]" + (m.capped ? "、上限200万円" : "") + ")"
      );
      if (m.deduction > 0) lines.push.apply(lines, refundLines(m.refund));
    }
    if (r.selfMed) {
      const s = r.selfMed;
      sources.push("NTA1129");
      lines.push(
        "セルフメディケーション税制: " + yen(s.deduction) + (s.eligible ? "" : "(健康診断などの取組がないため使えません)"),
        "  (対象医薬品の購入費 " + yen(s.paid) + " − 12,000円" + (s.capped ? "、上限88,000円" : "") + ")"
      );
      if (s.eligible && s.deduction > 0) lines.push.apply(lines, refundLines(s.refund));
    }
    lines.push("", "有利な方: " + (r.better ? BETTER_LABEL[r.better] : "どちらも控除額は0円です"));
    const notes = r.notes.slice();
    if (r.medical && r.selfMed) notes.push("通常の医療費控除とセルフメディケーション税制は、どちらか一方しか使えません(申告後に変更はできません)。");
    notes.push("戻る税金は、実際には納めた税額が上限です。");
    sources.push("NTA2260");
    return buildResult("医療費控除の計算(令和8年分)", lines, notes, sources, r, { taxYear: "令和8年分" });
  }
};

// ---------------------------------------------------------------------------
// 5. 不動産所得(賃貸収入)
// ---------------------------------------------------------------------------
const RENT_INCOME = {
  required: "必要です",
  not_required: "不要です",
  include: "不要ですが、確定申告をするなら不動産所得も含めます",
  refund_possible: "不要ですが、すると税金が戻る可能性があります",
  check: "このツールでは判定しません。税務署・税理士にご確認ください"
};
const RENT_RESIDENT = {
  covered: "確定申告をすれば不要です",
  covered_if_filed: "確定申告をすれば不要です",
  required: "必要です(20万円以下でも)",
  not_required: "不要です",
  check: "市区町村・税務署にご確認ください"
};
const DEP_STATUS = {
  ok: "計算しました",
  fully_depreciated: "償却済み(未償却残高1円)",
  not_yet: "令和8年中は貸付けに使っていない",
  check: "このツールの対象外",
  need_input: "入力が足りない"
};

const rentalTool = {
  name: "rental_income",
  title: "不動産所得(賃貸収入)と確定申告の目安(令和8年分)",
  description:
    "令和8年分の不動産所得(賃貸収入−必要経費−青色申告特別控除)を計算し、会社員(給与1か所・年末調整あり)の場合の確定申告・住民税申告の要否と、" +
    "税額または損益通算で戻る税金の目安(所得税は復興特別所得税込み、住民税10%)を返す。" +
    "建物の減価償却費は depMode=\"building\" と building(構造・取得価額・取得年月、中古なら経過年数)から定額法で計算する(平成19年4月1日以後の取得、取得年は月割、中古は簡便法の耐用年数)。" +
    "土地は減価償却しない。赤字のうち土地を取得するための借入金の利子に当たる部分は損益通算できない(国税庁 No.1391)。" +
    "事業的規模(おおむね5棟10室)でない貸付けの青色申告特別控除は最大10万円。金額はすべて円の整数。",
  inputSchema: {
    type: "object",
    properties: {
      revenue: amount("年間の賃貸収入の合計(円)。家賃・共益費・礼金・更新料・返還不要の敷金を含む"),
      taxes: amount("租税公課(固定資産税など)(円)"),
      insurance: amount("損害保険料(円)"),
      management: amount("管理費・修繕積立金・管理委託料など(円)"),
      repair: amount("修繕費(円)"),
      interest: amount("借入金の利子の合計(円)。土地分も含める"),
      landInterest: amount("interest のうち、土地を取得するための借入金の利子(円)。赤字のときの損益通算の計算に使う"),
      other: amount("その他の必要経費(円)"),
      depMode: {
        type: "string",
        enum: ["manual", "building", "none"],
        description: "減価償却費の扱い。manual: depreciation の金額を使う。building: building から計算する。none: 減価償却費なし。省略時は building があれば building、depreciation があれば manual"
      },
      depreciation: amount("depMode=\"manual\" のときの減価償却費(円)"),
      building: {
        type: "object",
        description: "depMode=\"building\" のときの建物の情報(建物部分のみ。土地は含めない)",
        properties: {
          structure: {
            type: "string",
            enum: Object.keys(Fudosan.LIVES),
            description: "構造(住宅用)。wood: 木造(22年) mortar: 木骨モルタル造(20年) rc: 鉄筋コンクリート造・SRC造(47年) brick: れんが造・石造・ブロック造(38年) steel4: 金属造 骨格材4mm超(34年) steel3_4: 金属造 3mm超4mm以下(27年) steel3: 金属造 3mm以下(19年)"
          },
          cost: amount("建物の取得価額(円)"),
          acqYear: { type: "integer", minimum: 1900, maximum: 2100, description: "取得(貸付け開始)の年(西暦)" },
          acqMonth: { type: "integer", minimum: 1, maximum: 12, description: "取得(貸付け開始)の月" },
          used: { type: "boolean", description: "中古で取得したか" },
          elapsedYears: { type: "integer", minimum: 0, maximum: 200, description: "中古の場合、取得時の築年数(年)" },
          elapsedMonths: { type: "integer", minimum: 0, maximum: 11, description: "中古の場合、築年数の端数の月数" }
        },
        required: ["structure", "cost", "acqYear", "acqMonth"],
        additionalProperties: false
      },
      filing: {
        type: "string",
        enum: ["white", "blue65", "blue55", "blue10"],
        description: "申告の種類。white: 白色(既定)。blue65 / blue55 / blue10: 青色申告特別控除65万円・55万円・10万円"
      },
      scale: {
        type: "string",
        enum: ["yes", "no", "unsure"],
        description: "事業的規模(おおむね5棟10室以上)か。青色の55万円・65万円控除の判定に使う。省略時は unsure"
      },
      employee: { type: "boolean", description: "給与1か所・年末調整ありの会社員か。false だと確定申告の要否は判定しない" },
      otherIncome: amount("不動産所得以外の、給与・退職以外の所得(副業の雑所得など)(円)"),
      wantsFiling: { type: "boolean", description: "医療費控除・ふるさと納税などで確定申告をする予定があるか" },
      ratePct: RATE_SCHEMA
    },
    required: ["revenue", "employee"],
    additionalProperties: false
  },
  validateExtra(args) {
    const errors = [];
    if (args.depMode === "building" && !args.building) errors.push("depMode=\"building\" のときは building(structure・cost・acqYear・acqMonth)を指定してください。");
    if (args.depMode === "manual" && args.depreciation == null) errors.push("depMode=\"manual\" のときは depreciation(減価償却費)を指定してください。");
    return errors;
  },
  run(args) {
    const depMode = args.depMode || (args.building ? "building" : args.depreciation != null ? "manual" : "none");
    const r = Fudosan.calc({
      revenue: args.revenue,
      taxes: args.taxes || 0,
      insurance: args.insurance || 0,
      management: args.management || 0,
      repair: args.repair || 0,
      interest: args.interest || 0,
      landInterest: args.landInterest || 0,
      other: args.other || 0,
      depMode: depMode,
      depreciation: args.depreciation || 0,
      building: args.building ? Object.assign({ used: false }, args.building) : undefined,
      filing: args.filing || "white",
      scale: args.scale || "unsure",
      employee: args.employee,
      otherIncome: args.otherIncome || 0,
      wantsFiling: !!args.wantsFiling,
      ratePct: args.ratePct == null ? null : args.ratePct
    });
    const lines = [
      "収入: " + yen(r.revenue),
      "必要経費: " + yen(r.expenses) + "(うち減価償却費 " + yen(r.depreciation) + ")"
    ];
    if (r.dep) {
      const d = r.dep;
      lines.push("  建物の減価償却: " + DEP_STATUS[d.status]);
      if (d.life) {
        lines.push("  法定耐用年数 " + d.legalLife + "年 → 適用する耐用年数 " + d.life + "年、定額法の償却率 " + (d.rate / 1000).toFixed(3) + "、令和8年の償却月数 " + d.months + "か月");
        lines.push("  期首の未償却残高 " + yen(d.openingBook) + " → 期末 " + yen(d.closingBook));
      }
    }
    if (r.blue.max > 0) lines.push("青色申告特別控除: " + yen(r.blue.amount) + "(限度 " + yen(r.blue.max) + ")");
    lines.push("不動産所得: " + yenSigned(r.income));
    if (r.income < 0) {
      lines.push("  損益通算できる赤字: " + yen(r.offsetable) + " / できない赤字(土地の借入金利子分): " + yen(r.nonOffsetable));
    }
    lines.push("", "所得税の確定申告: " + RENT_INCOME[r.incomeTax], "住民税の申告: " + RENT_RESIDENT[r.residentTax]);
    if (r.estimate) {
      const e = r.estimate;
      lines.push("", e.kind === "refund" ? "戻る税金の目安(通算できる赤字 × 税率):" : "税額の目安(不動産所得の分):");
      lines.push.apply(lines, rateLines(e.rates, e.incomeTax, (t) => "所得税(復興特別所得税込み)約" + yen(t)));
      lines.push("  ・住民税(所得割10%): 約" + yen(e.residentTax));
    }
    return buildResult("不動産所得の計算(令和8年分)", lines, r.notes, r.sources, r, { taxYear: "令和8年分", depMode: depMode });
  }
};

const TOOLS = [withholdingTool, sideJobTool, invoiceTool, medicalTool, rentalTool];
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

// tools/list に載せる形(run などの内部関数は含めない)
function listTools() {
  return TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: Object.assign({ title: t.title }, ANNOTATIONS)
  }));
}

function hasTool(name) {
  return BY_NAME.has(name);
}

function errorResult(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}

// ツールを実行して CallToolResult を返す。入力の誤りは isError: true の結果で返す(JSON-RPC エラーにはしない)
function callTool(name, args) {
  const tool = BY_NAME.get(name);
  if (!tool) throw new Error("unknown tool: " + name);
  if (args == null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) {
    return errorResult("引数(arguments)はオブジェクトで指定してください。");
  }
  let errors = validate(args, tool.inputSchema);
  if (!errors.length && tool.validateExtra) errors = tool.validateExtra(args);
  if (errors.length) {
    return errorResult("入力が正しくありません。次の点を直して、もう一度呼び出してください。\n" + errors.map((e) => "・" + e).join("\n"));
  }
  try {
    return tool.run(args);
  } catch (err) {
    return errorResult("計算中にエラーが発生しました: " + (err && err.message ? err.message : String(err)));
  }
}

module.exports = { listTools, callTool, hasTool, DISCLAIMER, SOURCES };
