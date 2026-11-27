// 医療費控除(令和8年分)の概算: 通常の医療費控除とセルフメディケーション税制の比較、税金が戻る目安。DOM には触らない。
// 根拠:
//   NTA1120   国税庁 No.1120 医療費を支払ったとき(医療費控除)[令和8年4月1日現在法令等]
//             控除額 =(支払った医療費 − 保険金などで補てんされる金額)− 10万円(総所得金額等が200万円未満なら総所得金額等の5%)。最高200万円。
//             補てん額は医療費ごとに差し引き、引ききれない金額は他の医療費から差し引かない。
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1120.htm
//   NTA1122   国税庁 No.1122 医療費控除の対象となる医療費(対象かどうかの判定はこのツールではしない)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1122.htm
//   NTA1129   国税庁 No.1129 セルフメディケーション税制(特定一般用医薬品等購入費を支払ったときの医療費控除の特例)
//             控除額 = 特定一般用医薬品等購入費(保険金などの補填分を除く)− 12,000円。最高88,000円。
//             健康診断・予防接種などの「一定の取組」が要件。通常の医療費控除との選択適用(併用不可・後から変更不可)。
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1129.htm
//   KISAI     国税庁 医療費控除の明細書 記載例(所得金額の合計額 × 0.05、赤字のときは0円)
//             https://www.nta.go.jp/taxes/shiraberu/shinkoku/kisairei/pdf/iryohikozyo.pdf
//   MHLW      厚生労働省 セルフメディケーション税制について
//             令和8年度税制改正で対象範囲を見直し、改正後の規定は令和9年1月1日施行(令和8年分は従来どおり)。
//             適用期限の延長の詳細(作成時のエージェント調査では「スイッチOTCは期限撤廃・それ以外は令和13年まで」)は
//             レビュー時に一次情報で再確認できなかったため、ページには書いていない。
//             https://www.mhlw.go.jp/stf/seisakunitsuite/bunya/0000124853.html
//             https://www.mhlw.go.jp/content/10800000/001755790.pdf
//   MOF       財務省 令和8年度税制改正の大綱(令和7年12月26日閣議決定)
//             https://www.mof.go.jp/tax_policy/tax_reform/outline/fy2026/08taikou_01.htm
//   NTA2260   国税庁 No.2260 所得税の税率(戻る税金の目安。復興特別所得税 ×1.021 を含む)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2260.htm
// 金額はすべて円の整数。率は整数の比で扱い、浮動小数を使わない。
// 5%の足切り額の1円未満は、記載例に明記がないため切り捨て(差は最大1円)。結果はすべて概算。
(function (root) {
  "use strict";

  var THRESHOLD = 100000; // 足切り額 10万円
  var LOW_INCOME = 2000000; // 総所得金額等 200万円未満なら5%
  var CAP = 2000000; // 医療費控除の上限 200万円
  var SELFMED_FLOOR = 12000; // セルフメディケーション税制 12,000円
  var SELFMED_CAP = 88000; // 同 上限 88,000円
  var RATES = [5, 10, 20, 23, 33, 40, 45]; // 所得税の税率(No.2260)
  var UNKNOWN_RANGE = [5, 20]; // 税率が分からないときに幅で示す範囲(fukugyo.js と同じ)

  function toInt(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function filled(v) {
    return v !== "" && v != null;
  }

  // 所得税+復興特別所得税(×1.021)の概算。1円未満切り捨て(fukugyo.js の incomeTaxOn と同じ式)
  function incomeTaxOn(income, ratePct) {
    if (income <= 0) return 0;
    return Math.floor((income * ratePct * 1021) / 100000);
  }

  // 住民税(所得割10%)の概算(fukugyo.js の residentTaxOn と同じ式)
  function residentTaxOn(income) {
    return income <= 0 ? 0 : Math.floor(income / 10);
  }

  // 足切り額。totalIncome が空なら「200万円以上と仮定」して10万円
  // basis: "assumed"(未入力)/ "fixed"(10万円)/ "percent"(5%)
  function threshold(totalIncome) {
    if (!filled(totalIncome) || !isFinite(Number(totalIncome))) return { amount: THRESHOLD, basis: "assumed" };
    var income = Math.floor(Number(totalIncome));
    if (income >= LOW_INCOME) return { amount: THRESHOLD, basis: "fixed" };
    return { amount: income > 0 ? Math.floor((income * 5) / 100) : 0, basis: "percent" };
  }

  // 通常の医療費控除
  function medicalDeduction(paid, reimbursed, totalIncome) {
    var p = toInt(paid);
    var r = toInt(reimbursed);
    var net = Math.max(0, p - r);
    var t = threshold(totalIncome);
    var raw = Math.max(0, net - t.amount);
    return {
      paid: p,
      reimbursed: r,
      net: net,
      threshold: t.amount,
      thresholdBasis: t.basis,
      deduction: Math.min(CAP, raw),
      capped: raw > CAP
    };
  }

  // セルフメディケーション税制(特定一般用医薬品等購入費の特例)
  function selfMedDeduction(paid) {
    var p = toInt(paid);
    var raw = Math.max(0, p - SELFMED_FLOOR);
    return { paid: p, deduction: Math.min(SELFMED_CAP, raw), capped: raw > SELFMED_CAP };
  }

  // 控除額から、戻る税金の目安。ratePct が分からなければ UNKNOWN_RANGE の幅で返す
  function refundEstimate(deduction, ratePct) {
    var rates = RATES.indexOf(ratePct) >= 0 ? [ratePct] : UNKNOWN_RANGE.slice();
    return {
      rates: rates,
      incomeTax: rates.map(function (p) { return incomeTaxOn(deduction, p); }),
      residentTax: residentTaxOn(deduction)
    };
  }

  // input:
  //   medicalPaid, medicalReimbursed: 支払った医療費の合計・保険金などで補てんされる金額
  //   totalIncome: 総所得金額等(空なら200万円以上と仮定)
  //   selfMedPaid: セルフメディケーション税制の対象医薬品の購入費
  //   didCheckup: 本人がその年に健康診断・予防接種などの「一定の取組」を行った
  //   ratePct: 所得税の税率 5/10/20/23/33/40/45、分からなければ null
  // 戻り値: { medical, selfMed, better: "medical" | "selfMed" | "same" | null, notes }
  function calc(input) {
    var notes = [];
    var medical = null;
    var selfMed = null;
    var ratePct = input.ratePct;

    if (filled(input.medicalPaid)) {
      medical = medicalDeduction(input.medicalPaid, input.medicalReimbursed, input.totalIncome);
      medical.refund = refundEstimate(medical.deduction, ratePct);
      if (medical.thresholdBasis === "assumed") {
        notes.push("総所得金額等が未入力のため、足切り額を10万円(総所得金額等200万円以上と仮定)で計算しています。");
      }
      if (medical.reimbursed > medical.paid) {
        notes.push("補てんされる金額が医療費を上回っています。補てん額は、その給付の目的となった医療費から差し引き、引ききれない金額を他の医療費から差し引く必要はありません。医療費ごとに分けて計算し直してください。");
      }
      if (medical.deduction === 0 && medical.net > 0) {
        notes.push("医療費(補てん後)が足切り額に届かないため、通常の医療費控除は0円です。");
      }
      if (medical.capped) notes.push("通常の医療費控除は最高200万円です。");
    }

    if (filled(input.selfMedPaid)) {
      selfMed = selfMedDeduction(input.selfMedPaid);
      selfMed.eligible = !!input.didCheckup;
      selfMed.refund = refundEstimate(selfMed.deduction, ratePct);
      if (!selfMed.eligible) {
        notes.push("セルフメディケーション税制は、その年に健康診断や予防接種などの「一定の取組」を行った人だけが使えます。取組をしていない場合は使えないため、比較から外しています。");
      }
      if (selfMed.deduction === 0) notes.push("対象医薬品の購入費が12,000円以下のため、セルフメディケーション税制は0円です。");
      if (selfMed.capped) notes.push("セルフメディケーション税制は最高88,000円です。");
    }

    var a = medical ? medical.deduction : 0;
    var b = selfMed && selfMed.eligible ? selfMed.deduction : 0;
    var better = null;
    if (a > 0 || b > 0) better = a > b ? "medical" : b > a ? "selfMed" : "same";

    return { medical: medical, selfMed: selfMed, better: better, notes: notes };
  }

  var api = {
    calc: calc,
    medicalDeduction: medicalDeduction,
    selfMedDeduction: selfMedDeduction,
    threshold: threshold,
    refundEstimate: refundEstimate,
    incomeTaxOn: incomeTaxOn,
    residentTaxOn: residentTaxOn,
    RATES: RATES,
    UNKNOWN_RANGE: UNKNOWN_RANGE
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Iryohi = api;
})(this);
