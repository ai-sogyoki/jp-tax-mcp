// 源泉徴収(報酬・料金等)の計算。根拠: 国税庁 タックスアンサー No.2795
// 浮動小数の誤差を避けるため、税率は整数(1万分率)で計算する。
(function (root) {
  "use strict";

  var THRESHOLD = 1000000; // 100万円
  var BASE_TAX = 102100; // 100万円 × 10.21%

  // 源泉徴収税額(1円未満切り捨て)
  function withholdingTax(base) {
    if (base <= THRESHOLD) return Math.floor((base * 1021) / 10000);
    return Math.floor(((base - THRESHOLD) * 2042) / 10000) + BASE_TAX;
  }

  // reward: 報酬(税抜・円, 整数)
  // taxMode: "separate" 消費税を区分して記載 / "inclusive" 税込で一括(源泉は税込額に) / "none" 消費税を請求しない
  function compute(reward, taxMode) {
    var consumptionTax = taxMode === "none" ? 0 : Math.floor((reward * 10) / 100);
    var base = taxMode === "inclusive" ? reward + consumptionTax : reward;
    var tax = withholdingTax(base);
    var total = reward + consumptionTax;
    return { reward: reward, consumptionTax: consumptionTax, base: base, tax: tax, total: total, net: total - tax };
  }

  // 振込額(手取り)が target 以上になる最小の報酬(税抜)を二分探索で求める。
  // net は報酬に対して単調非減少(1円増えると、税が増えても最大1円)なので二分探索が使える。
  function reverse(target, taxMode) {
    if (target <= 0) return compute(0, taxMode);
    var lo = 0;
    var hi = target * 2 + THRESHOLD;
    while (lo < hi) {
      var mid = Math.floor((lo + hi) / 2);
      if (compute(mid, taxMode).net >= target) hi = mid;
      else lo = mid + 1;
    }
    return compute(lo, taxMode);
  }

  var api = { withholdingTax: withholdingTax, compute: compute, reverse: reverse };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Withholding = api;
})(this);
