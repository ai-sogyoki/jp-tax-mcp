#!/usr/bin/env node
// jp-tax-bench: 令和8年分(2026年分)の税計算ベンチマークの問題を作る。
// 正解は、このリポジトリの MCP ツール(src/tools.js → engines/)が出す値。過去問は使わない。
// 同じシードなら同じ問題になる。シードを変えると数値だけが違う問題を作れる(学習データへの混入対策)。
//
//   node bench/generate.js                  → bench/questions.jsonl(公開版、シード 2026)
//   node bench/generate.js --seed 7 --out x.jsonl
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { callTool, SOURCES } = require("../src/tools.js");

const VERSION = "0.1.0";
const DEFAULT_SEED = 2026;
const PER_CATEGORY = 24;

// ---------------------------------------------------------------- 乱数(mulberry32)
function rngFrom(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const int = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const yen = (n) => n.toLocaleString("ja-JP") + "円";
const url = (key) => SOURCES[key][1];

// ツールを呼んで structuredContent.result を返す(isError なら問題の作り方の誤り)
function run(name, args) {
  const r = callTool(name, args);
  if (r.isError) throw new Error(name + " がエラー: " + r.content[0].text);
  return r.structuredContent.result;
}

// ---------------------------------------------------------------- 1. 源泉徴収(報酬・料金等)
const WORK = ["原稿料", "デザイン料", "講演料", "イラストの制作料", "翻訳料", "写真の撮影料"];
const withholding = [
  // W1: 100万円以下の源泉徴収税額
  function (rng) {
    const reward = int(rng, 1000, 99999) * 10;
    const work = pick(rng, WORK);
    const args = { amount: reward, mode: "forward", taxMode: "separate" };
    return {
      question: `個人のフリーランスに${work}${yen(reward)}(消費税抜き)を支払います。請求書では報酬と消費税(10%)が区分して記載されています。支払う側が源泉徴収する所得税及び復興特別所得税の額は何円ですか。`,
      answer_type: "yen", answer: run("withholding_tax", args).tax, tool: { name: "withholding_tax", arguments: args }, sources: [url("NTA2795")]
    };
  },
  // W2: 100万円を超える源泉徴収税額
  function (rng) {
    const reward = int(rng, 101000, 499999) * 10;
    const work = pick(rng, WORK);
    const args = { amount: reward, mode: "forward", taxMode: "separate" };
    return {
      question: `個人のフリーランスに${work}${yen(reward)}(消費税抜き)を1回で支払います。請求書では報酬と消費税(10%)が区分して記載されています。支払う側が源泉徴収する所得税及び復興特別所得税の額は何円ですか。`,
      answer_type: "yen", answer: run("withholding_tax", args).tax, tool: { name: "withholding_tax", arguments: args }, sources: [url("NTA2795")]
    };
  },
  // W3: 振込額(手取り)
  function (rng) {
    const reward = int(rng, 2000, 300000) * 10;
    const work = pick(rng, WORK);
    const args = { amount: reward, mode: "forward", taxMode: "separate" };
    return {
      question: `${work}${yen(reward)}(消費税抜き)と消費税10%を、請求書で区分して記載して請求しました。支払う側は源泉徴収をしたうえで残りを振り込みます。振込額は何円ですか(振込手数料は考えません)。`,
      answer_type: "yen", answer: run("withholding_tax", args).net, tool: { name: "withholding_tax", arguments: args }, sources: [url("NTA2795")]
    };
  },
  // W4: 消費税を区分しない(税込の一括記載)
  function (rng) {
    const reward = int(rng, 5000, 200000) * 10;
    const work = pick(rng, WORK);
    const args = { amount: reward, mode: "forward", taxMode: "inclusive" };
    return {
      question: `${work}${yen(reward)}(消費税抜き)に消費税10%を加えた金額を、請求書で消費税を区分せず、税込の金額だけを記載して請求しました。支払う側が源泉徴収する所得税及び復興特別所得税の額は何円ですか。`,
      answer_type: "yen", answer: run("withholding_tax", args).tax, tool: { name: "withholding_tax", arguments: args }, sources: [url("NTA2795")]
    };
  },
  // W5: 逆算(手取りを○円以上にする最小の報酬)
  function (rng) {
    const target = pick(rng, [int(rng, 10, 999) * 1000, int(rng, 1000, 3000) * 1000]);
    const work = pick(rng, WORK);
    const args = { amount: target, mode: "reverse", taxMode: "separate" };
    return {
      question: `${work}を請求します。報酬と消費税(10%)は請求書で区分して記載し、支払う側は源泉徴収をしたうえで残りを振り込みます。振込額を${yen(target)}以上にするには、報酬(消費税抜き、1円単位)を最低何円にすればよいですか。`,
      answer_type: "yen", answer: run("withholding_tax", args).reward, tool: { name: "withholding_tax", arguments: args }, sources: [url("NTA2795")]
    };
  }
];

// ---------------------------------------------------------------- 2. 副業の申告
const MAIN = "給与を1か所から受け取り、勤務先で年末調整を受けている会社員(給与の収入は年600万円)";
const sideJob = [
  // F1: 所得税の確定申告は必要か(20万円の境目を含む)
  function (rng) {
    const income = pick(rng, [200000, 200001, int(rng, 5, 199) * 1000, int(rng, 201, 900) * 1000, int(rng, 150, 250) * 1000 + int(rng, 0, 999)]);
    const expenses = int(rng, 0, 300) * 1000;
    const args = { employment: "one", sideType: "misc", sideRevenue: income + expenses, sideExpenses: expenses };
    const r = run("side_job_filing_check", args);
    return {
      question: `${MAIN}が、令和8年に副業(業務委託、雑所得)で収入${yen(income + expenses)}、必要経費${yen(expenses)}がありました。副業の報酬から源泉徴収はされておらず、医療費控除などほかの理由で確定申告をする予定もありません。所得税の確定申告は必要ですか。`,
      answer_type: "choice", choices: ["必要", "不要"], answer: r.incomeTax === "required" ? "必要" : "不要",
      tool: { name: "side_job_filing_check", arguments: args }, sources: [url("NTA1900")]
    };
  },
  // F2: 所得税の確定申告をしないとき、住民税の申告は必要か
  function (rng) {
    const zero = rng() < 0.25;
    const income = zero ? 0 : int(rng, 1, 200) * 1000;
    const expenses = int(rng, 10, 200) * 1000;
    const args = { employment: "one", sideType: "misc", sideRevenue: income + expenses, sideExpenses: expenses };
    const r = run("side_job_filing_check", args);
    if (r.incomeTax !== "not_required") throw new Error("F2 の前提違反");
    return {
      question: `${MAIN}が、令和8年に副業(業務委託、雑所得)で収入${yen(income + expenses)}、必要経費${yen(expenses)}がありました。源泉徴収はされておらず、所得税の確定申告はしません。お住まいの市区町村への住民税の申告は必要ですか。`,
      answer_type: "choice", choices: ["必要", "不要"], answer: r.residentTax === "required" ? "必要" : "不要",
      tool: { name: "side_job_filing_check", arguments: args }, sources: [url("NTA1900")]
    };
  },
  // F3: 医療費控除のために確定申告をするとき、20万円以下の副業の所得を含めるか
  function (rng) {
    const income = rng() < 0.2 ? 0 : int(rng, 1, 200) * 1000;
    const expenses = int(rng, 10, 150) * 1000;
    const args = { employment: "one", sideType: "misc", sideRevenue: income + expenses, sideExpenses: expenses, wantsFiling: true };
    const r = run("side_job_filing_check", args);
    return {
      question: `${MAIN}が、令和8年に副業(業務委託、雑所得)で収入${yen(income + expenses)}、必要経費${yen(expenses)}がありました。医療費控除を受けるために所得税の確定申告をします。この確定申告に、副業の所得を含める必要がありますか。「含める」か「含めなくてよい」で答えてください。`,
      answer_type: "choice", choices: ["含める", "含めなくてよい"], answer: r.mustIncludeSmallIncome ? "含める" : "含めなくてよい",
      tool: { name: "side_job_filing_check", arguments: args }, sources: [url("NTA1900"), url("NTA1900QA")]
    };
  },
  // F4: アルバイト(年末調整なしの給与)の副業
  function (rng) {
    const salary = pick(rng, [200000, int(rng, 30, 199) * 1000, int(rng, 201, 600) * 1000]);
    const args = { employment: "one", sideType: "salary", sideRevenue: salary };
    const r = run("side_job_filing_check", args);
    return {
      question: `${MAIN}が、令和8年に別の勤務先でアルバイトをし、給与の収入が${yen(salary)}ありました(アルバイト先では年末調整を受けていません)。給与以外の所得はなく、ほかの理由で確定申告をする予定もありません。所得税の確定申告は必要ですか。`,
      answer_type: "choice", choices: ["必要", "不要"], answer: r.incomeTax === "required" ? "必要" : "不要",
      tool: { name: "side_job_filing_check", arguments: args }, sources: [url("NTA1900")]
    };
  }
];

// ---------------------------------------------------------------- 3. インボイス(消費税)
const PREMISE = "免税事業者だったが、インボイス発行事業者の登録をきっかけに課税事業者になった個人事業者です。基準期間の課税売上高は1,000万円以下で、特定期間の課税売上高など別の理由で課税事業者になることはありません。";
const BIZ = [null, "卸売業", "小売業", "製造業", "飲食店業", "サービス業", "不動産業"];
const salesText = (std, red) => red ? `標準税率(10%)の課税売上高が${yen(std)}、軽減税率(8%)の課税売上高が${yen(red)}(いずれも税抜き)` : `課税売上高が${yen(std)}(税抜き、すべて標準税率10%)`;
const invoice = [
  // I1: 令和8年分の2割特例
  function (rng) {
    const std = int(rng, 1000, 9000) * 1000 + int(rng, 0, 999);
    const red = rng() < 0.3 ? int(rng, 100, 2000) * 1000 + int(rng, 0, 999) : 0;
    const args = { year: 2026, salesStd: std, salesRed: red, wasExempt: true, baseSales: 0 };
    return {
      question: `${PREMISE}令和8年分の${salesText(std, red)}です。2割特例を使って申告するとき、納める消費税と地方消費税の合計額は何円ですか。`,
      answer_type: "yen", answer: run("invoice_tax_compare", args).methods.niwari.tax.total,
      tool: { name: "invoice_tax_compare", arguments: args }, sources: [url("NTA2WARI")]
    };
  },
  // I2: 令和9年分・令和10年分の3割特例
  function (rng) {
    const year = pick(rng, [2027, 2028]);
    const std = int(rng, 1000, 9000) * 1000 + int(rng, 0, 999);
    const red = rng() < 0.3 ? int(rng, 100, 2000) * 1000 + int(rng, 0, 999) : 0;
    const args = { year: year, salesStd: std, salesRed: red, wasExempt: true, baseSales: 0 };
    return {
      question: `${PREMISE}令和${year - 2018}年分の${salesText(std, red)}です。この年分に使える、売上税額の一定割合を納税額とする特例を使って申告するとき、納める消費税と地方消費税の合計額は何円ですか。`,
      answer_type: "yen", answer: run("invoice_tax_compare", args).methods.sanwari.tax.total,
      tool: { name: "invoice_tax_compare", arguments: args }, sources: [url("NTA3WARI")]
    };
  },
  // I3: 簡易課税
  function (rng) {
    const year = pick(rng, [2026, 2027, 2028]);
    const biz = int(rng, 1, 6);
    const std = int(rng, 2000, 40000) * 1000 + int(rng, 0, 999);
    const args = { year: year, salesStd: std, bizType: biz, wasExempt: false, baseSales: 0 };
    return {
      question: `簡易課税制度選択届出書を提出している個人事業者(${BIZ[biz]}、第${biz}種事業のみ)の令和${year - 2018}年分の${salesText(std, 0)}です。簡易課税で申告するとき、納める消費税と地方消費税の合計額は何円ですか。`,
      answer_type: "yen", answer: run("invoice_tax_compare", args).methods.kani.tax.total,
      tool: { name: "invoice_tax_compare", arguments: args }, sources: [url("NTA6505")]
    };
  },
  // I4: その年分に使える特例
  function (rng) {
    const year = pick(rng, [2026, 2027, 2028]);
    const std = int(rng, 1000, 9000) * 1000;
    const args = { year: year, salesStd: std, wasExempt: true, baseSales: 0 };
    const m = run("invoice_tax_compare", args).methods;
    return {
      question: `${PREMISE}令和${year - 2018}年分の消費税の申告で、売上税額の一定割合を納税額とする特例を使います。使えるのは「2割特例」と「3割特例」のどちらですか。`,
      answer_type: "choice", choices: ["2割特例", "3割特例"], answer: m.niwari.status === "ok" ? "2割特例" : "3割特例",
      tool: { name: "invoice_tax_compare", arguments: args }, sources: [url("NTA2WARI"), url("NTA3WARI")]
    };
  },
  // I5: 最も納税額が少ない方式
  function (rng) {
    for (;;) {
      const year = pick(rng, [2026, 2027]);
      const biz = int(rng, 1, 6);
      const std = int(rng, 1000, 9000) * 1000;
      const purch = Math.floor((std * int(rng, 10, 95)) / 100 / 1000) * 1000;
      const args = { year: year, salesStd: std, purchStd: purch, bizType: biz, wasExempt: true, baseSales: 0 };
      const r = run("invoice_tax_compare", args);
      if (r.best.length !== 1) continue; // 同額の方式があると答えが1つに決まらないので作り直す
      const label = { honsoku: "本則課税", kani: "簡易課税", niwari: "2割特例", sanwari: "3割特例" };
      return {
        question: `${PREMISE}令和${year - 2018}年分の${salesText(std, 0)}、課税仕入れが${yen(purch)}(税抜き、すべて標準税率)です。事業は${BIZ[biz]}(第${biz}種事業)のみで、簡易課税制度選択届出書は期限内に出せるものとします。本則課税の仕入税額は「税抜きの課税仕入れ×7.8%」で計算するものとします。本則課税・簡易課税・2割特例・3割特例のうち、この年分に使える方式で、納める消費税と地方消費税の合計額が最も少ないのはどれですか。`,
        answer_type: "choice", choices: ["本則課税", "簡易課税", "2割特例", "3割特例"], answer: label[r.best[0]],
        tool: { name: "invoice_tax_compare", arguments: args }, sources: [url("NTA6505"), url("NTA2WARI"), url("NTA3WARI")]
      };
    }
  }
];

// ---------------------------------------------------------------- 4. 医療費控除
const medical = [
  // M1: 総所得金額等が200万円以上
  function (rng) {
    const paid = pick(rng, [int(rng, 50, 999) * 1000 + int(rng, 0, 999), int(rng, 2000, 3500) * 1000]);
    const reimb = rng() < 0.5 ? int(rng, 0, Math.floor(paid / 3000)) * 1000 : 0;
    const total = int(rng, 200, 900) * 10000;
    const args = { medicalPaid: paid, medicalReimbursed: reimb, totalIncome: total };
    return {
      question: `令和8年に本人と生計を一にする家族のために支払った医療費(すべて医療費控除の対象)が${yen(paid)}、保険金などで補てんされる金額が${yen(reimb)}です。本人の総所得金額等は${yen(total)}です。医療費控除の額は何円ですか。`,
      answer_type: "yen", answer: run("medical_expense_deduction", args).medical.deduction,
      tool: { name: "medical_expense_deduction", arguments: args }, sources: [url("NTA1120")]
    };
  },
  // M2: 総所得金額等が200万円未満(5%の足切り)
  function (rng) {
    const total = int(rng, 30, 199) * 10000 + int(rng, 0, 9) * 1000 + int(rng, 0, 99);
    const paid = int(rng, 20, 150) * 1000 + int(rng, 0, 999);
    const args = { medicalPaid: paid, medicalReimbursed: 0, totalIncome: total };
    return {
      question: `令和8年に支払った医療費(すべて医療費控除の対象、保険金などによる補てんなし)が${yen(paid)}です。本人の総所得金額等は${yen(total)}です。医療費控除の額は何円ですか(1円未満の端数は切り捨て)。`,
      answer_type: "yen", answer: run("medical_expense_deduction", args).medical.deduction,
      tool: { name: "medical_expense_deduction", arguments: args }, sources: [url("NTA1120")]
    };
  },
  // M3: セルフメディケーション税制
  function (rng) {
    const paid = pick(rng, [int(rng, 5, 30) * 1000 + int(rng, 0, 999), int(rng, 30, 140) * 1000 + int(rng, 0, 999)]);
    const args = { selfMedPaid: paid, didCheckup: true };
    return {
      question: `令和8年に、本人が健康診断を受けたうえで、セルフメディケーション税制の対象となる医薬品を${yen(paid)}購入しました(保険金などによる補てんなし)。セルフメディケーション税制による控除額は何円ですか。`,
      answer_type: "yen", answer: run("medical_expense_deduction", args).selfMed.deduction,
      tool: { name: "medical_expense_deduction", arguments: args }, sources: [url("NTA1129")]
    };
  },
  // M4: どちらが有利か
  function (rng) {
    for (;;) {
      const paid = int(rng, 60, 250) * 1000;
      const self = int(rng, 15, 120) * 1000;
      const total = pick(rng, [int(rng, 200, 800) * 10000, int(rng, 80, 199) * 10000]);
      const args = { medicalPaid: paid, medicalReimbursed: 0, totalIncome: total, selfMedPaid: self, didCheckup: true };
      const r = run("medical_expense_deduction", args);
      if (r.better !== "medical" && r.better !== "selfMed") continue;
      return {
        question: `本人の令和8年の総所得金額等は${yen(total)}です。この年に支払った医療費(医療費控除の対象、補てんなし)は${yen(paid)}で、このうち${yen(self)}はセルフメディケーション税制の対象医薬品の購入費です。本人は健康診断を受けています。通常の医療費控除とセルフメディケーション税制のうち、控除額が大きいのはどちらですか。`,
        answer_type: "choice", choices: ["通常の医療費控除", "セルフメディケーション税制"], answer: r.better === "medical" ? "通常の医療費控除" : "セルフメディケーション税制",
        tool: { name: "medical_expense_deduction", arguments: args }, sources: [url("NTA1120"), url("NTA1129")]
      };
    }
  }
];

// ---------------------------------------------------------------- 5. 不動産所得
const STRUCT = {
  wood: "木造", mortar: "木骨モルタル造", rc: "鉄筋コンクリート造", brick: "れんが造",
  steel4: "金属造(骨格材の肉厚4mm超)", steel3_4: "金属造(骨格材の肉厚3mm超4mm以下)", steel3: "金属造(骨格材の肉厚3mm以下)"
};
const rental = [
  // R1: 令和8年に取得した新築建物の減価償却費(月割)
  function (rng) {
    const structure = pick(rng, Object.keys(STRUCT));
    const cost = int(rng, 800, 9000) * 10000 + int(rng, 0, 9999);
    const month = int(rng, 1, 12);
    const args = { revenue: 0, employee: true, depMode: "building", building: { structure: structure, cost: cost, acqYear: 2026, acqMonth: month } };
    return {
      question: `令和8年${month}月に新築の${STRUCT[structure]}の住宅用建物(建物の取得価額${yen(cost)})を取得し、同じ月から賃貸しています。令和8年分の建物の減価償却費は何円ですか(定額法、1円未満の端数は切り上げ)。`,
      answer_type: "yen", answer: run("rental_income", args).depreciation,
      tool: { name: "rental_income", arguments: args }, sources: [url("NTA2100"), url("NTA2106"), url("KEISAN")]
    };
  },
  // R2: 中古建物の耐用年数(簡便法)
  function (rng) {
    const structure = pick(rng, Object.keys(STRUCT));
    const y = int(rng, 1, 60);
    const m = int(rng, 0, 11);
    const args = { revenue: 0, employee: true, depMode: "building", building: { structure: structure, cost: 10000000, acqYear: 2026, acqMonth: 1, used: true, elapsedYears: y, elapsedMonths: m } };
    return {
      question: `令和8年1月に、築${y}年${m ? m + "か月" : ""}の中古の${STRUCT[structure]}の住宅用建物を取得し、賃貸しています(取得後に大規模な改修はしていません)。簡便法で求めた耐用年数は何年ですか。`,
      answer_type: "years", answer: run("rental_income", args).dep.life,
      tool: { name: "rental_income", arguments: args }, sources: [url("NTA2108")]
    };
  },
  // R3: 事業的規模でない貸付けの青色申告特別控除後の不動産所得
  function (rng) {
    const revenue = int(rng, 60, 600) * 10000;
    const parts = { taxes: int(rng, 5, 40) * 10000, insurance: int(rng, 1, 5) * 10000, management: int(rng, 5, 50) * 10000, repair: int(rng, 0, 30) * 10000, interest: int(rng, 0, 60) * 10000, depreciation: int(rng, 10, 150) * 10000 };
    const args = Object.assign({ revenue: revenue, employee: true, depMode: "manual", filing: "blue65", scale: "no" }, parts);
    const r = run("rental_income", args);
    if (r.incomeBeforeBlue < 0) return rental[2](rng);
    return {
      question: `会社員が区分マンション2室を賃貸しています(事業的規模ではありません)。令和8年分の賃貸収入は${yen(revenue)}、必要経費は固定資産税${yen(parts.taxes)}、損害保険料${yen(parts.insurance)}、管理費・管理委託料${yen(parts.management)}、修繕費${yen(parts.repair)}、借入金の利子${yen(parts.interest)}、減価償却費${yen(parts.depreciation)}です。正規の簿記で記帳し、e-Tax で期限内に青色申告をします。青色申告特別控除を差し引いた後の不動産所得の金額は何円ですか。`,
      answer_type: "yen", answer: r.income, tool: { name: "rental_income", arguments: args }, sources: [url("NTA2072"), url("NTA1373")]
    };
  },
  // R4: 赤字のうち損益通算できる金額(土地の借入金の利子)
  function (rng) {
    for (;;) {
      const revenue = int(rng, 100, 500) * 10000;
      const interest = int(rng, 30, 150) * 10000;
      const land = int(rng, 5, Math.floor(interest / 10000)) * 10000;
      const parts = { taxes: int(rng, 10, 50) * 10000, management: int(rng, 10, 60) * 10000, repair: int(rng, 0, 200) * 10000, depreciation: int(rng, 50, 300) * 10000 };
      const args = Object.assign({ revenue: revenue, employee: true, depMode: "manual", interest: interest, landInterest: land, filing: "white" }, parts);
      const r = run("rental_income", args);
      if (r.income >= 0) continue;
      return {
        question: `会社員の令和8年分の不動産所得は、賃貸収入${yen(revenue)}に対し、必要経費が固定資産税${yen(parts.taxes)}、管理費${yen(parts.management)}、修繕費${yen(parts.repair)}、減価償却費${yen(parts.depreciation)}、借入金の利子${yen(interest)}(このうち土地を取得するための借入金の利子が${yen(land)})で、赤字です(白色申告)。この赤字のうち、給与所得と損益通算できる金額は何円ですか。`,
        answer_type: "yen", answer: r.offsetable, tool: { name: "rental_income", arguments: args }, sources: [url("NTA1391"), url("NTA2250")]
      };
    }
  }
];

const CATEGORIES = [
  { key: "withholding", prefix: "W", label: "源泉徴収(報酬・料金等)", templates: withholding },
  { key: "side_job", prefix: "F", label: "副業の申告要否", templates: sideJob },
  { key: "invoice", prefix: "I", label: "インボイスと消費税", templates: invoice },
  { key: "medical", prefix: "M", label: "医療費控除", templates: medical },
  { key: "rental", prefix: "R", label: "不動産所得", templates: rental }
];

function generate(seed) {
  const rng = rngFrom(seed);
  const out = [];
  for (const c of CATEGORIES) {
    for (let i = 0; i < PER_CATEGORY; i++) {
      const t = i % c.templates.length;
      const q = c.templates[t](rng);
      out.push(Object.assign({
        id: c.prefix + "-" + String(i + 1).padStart(3, "0"),
        category: c.key,
        category_label: c.label,
        template: c.prefix + (t + 1)
      }, q, { law: "令和8年分(2026年1月1日〜12月31日。インボイスの問題は問題文の年分)", version: VERSION, seed: seed }));
    }
  }
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
  const seed = Number(opt("--seed", DEFAULT_SEED));
  const file = opt("--out", path.join(__dirname, "questions.jsonl"));
  const qs = generate(seed);
  fs.writeFileSync(file, qs.map((q) => JSON.stringify(q)).join("\n") + "\n");
  console.log("wrote " + qs.length + " questions (seed " + seed + ") → " + file);
}

module.exports = { generate, CATEGORIES, VERSION, DEFAULT_SEED, PER_CATEGORY };
