// インボイス登録した個人事業者の消費税: 本則・簡易課税・2割特例・3割特例の納付税額の概算と比較。DOM には触らない。
// 根拠:
//   NTA2WARI  国税庁 2割特例 特設ページ(売上税額の2割。令和5年10月1日〜令和8年9月30日を含む課税期間)
//             https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice_2tokurei.htm
//   NTA3WARI  国税庁 令和8年度税制改正特集(個人事業者の令和9年分・令和10年分は売上税額の3割)
//             https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice-review/index.htm
//   NTA6505   国税庁 No.6505 簡易課税制度(みなし仕入率、基準期間の課税売上高5,000万円以下)
//   FORM      国税庁 申告書の書き方(差引税額は100円未満切捨て、地方消費税は消費税額の22/78)
//   TSUSOKU   国税通則法 第118条・第119条(課税標準の1,000円未満、確定金額の100円未満の切捨て)
// 金額はすべて円の整数。税率は整数の比で扱い、浮動小数を使わない。結果はすべて概算。
(function (root) {
  "use strict";

  var DEEMED_RATES = [90, 80, 70, 60, 50, 40]; // 簡易課税のみなし仕入率(第1種〜第6種, %)
  var EXEMPT_LIMIT = 10000000; // 基準期間の課税売上高 1,000万円
  var SIMPLE_LIMIT = 50000000; // 簡易課税の上限 5,000万円

  function toInt(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  // 課税標準額(1,000円未満切捨て)
  function taxBase(amount) {
    return Math.floor(toInt(amount) / 1000) * 1000;
  }

  // 売上税額(国税分): 標準税率 7.8%、軽減税率 6.24%
  function outputTax(salesStd, salesRed) {
    return Math.floor((taxBase(salesStd) * 78) / 1000) + Math.floor((taxBase(salesRed) * 624) / 10000);
  }

  // 仕入税額(国税分)の概算: 税抜の課税仕入れ × 7.8% / 6.24%
  function inputTax(purchStd, purchRed) {
    return Math.floor((toInt(purchStd) * 78) / 1000) + Math.floor((toInt(purchRed) * 624) / 10000);
  }

  // 差引税額(国税)から、国税・地方消費税・合計を出す。納付は100円未満切捨て、還付(マイナス)は端数処理しない概算。
  function finalize(net) {
    if (net <= 0) {
      var local = -Math.floor((-net * 22) / 78);
      return { national: net, local: local, total: net + local };
    }
    var national = Math.floor(net / 100) * 100;
    var localTax = Math.floor(Math.floor((national * 22) / 78) / 100) * 100;
    return { national: national, local: localTax, total: national + localTax };
  }

  // input:
  //   year: 2026(令和8年分)/ 2027(令和9年分)/ 2028(令和10年分)
  //   salesStd, salesRed: 課税売上(税抜)の10%分・8%分
  //   purchStd, purchRed: 課税仕入れ(税抜)。本則課税の計算に使う。両方とも空なら本則は「入力が必要」
  //   bizType: 簡易課税の事業区分 1〜6
  //   baseSales: 基準期間(2年前)の課税売上高
  //   wasExempt: 免税事業者だったが、インボイス登録で課税事業者になった
  // 各方式: { status: "ok" | "conditional" | "ng" | "check" | "need_input", reason, tax: {national, local, total} | null }
  function compare(input) {
    var year = Number(input.year);
    var out = outputTax(input.salesStd, input.salesRed);
    var base = toInt(input.baseSales);
    var bizType = Number(input.bizType);
    var wasExempt = !!input.wasExempt;
    var filled = function (v) { return v !== "" && v != null; };
    var hasPurch = filled(input.purchStd) || filled(input.purchRed);
    var notes = [];
    var m = {};

    // 本則課税
    if (hasPurch) {
      m.honsoku = { status: "ok", reason: "誰でも使えます(仕入税額は税抜額×税率の概算)", tax: finalize(out - inputTax(input.purchStd, input.purchRed)) };
    } else {
      m.honsoku = { status: "need_input", reason: "比べるには課税仕入れ(経費)の金額を入力してください", tax: null };
    }

    // 簡易課税
    if (!(bizType >= 1 && bizType <= 6)) {
      m.kani = { status: "need_input", reason: "事業区分を選んでください", tax: null };
    } else if (base > SIMPLE_LIMIT) {
      m.kani = { status: "ng", reason: "基準期間の課税売上高が5,000万円を超えるため使えません", tax: null };
    } else {
      var rate = DEEMED_RATES[bizType - 1];
      m.kani = {
        status: "conditional",
        reason: "「簡易課税制度選択届出書」の提出が必要です(みなし仕入率 " + rate + "%)",
        tax: finalize(out - Math.floor((out * rate) / 100))
      };
    }

    // 2割特例(個人は令和8年分まで)・3割特例(個人の令和9年分・令和10年分)
    function special(name, years, keepPct, label) {
      if (years.indexOf(year) < 0) {
        return { status: "ng", reason: label + "は" + (name === "niwari" ? "個人の令和8年分まで" : "個人の令和9年分・令和10年分のみ") + "です", tax: null };
      }
      if (base > EXEMPT_LIMIT) {
        return { status: "ng", reason: "基準期間の課税売上高が1,000万円を超えるため使えません", tax: null };
      }
      if (!wasExempt) {
        return { status: "check", reason: "インボイス登録をきっかけに課税事業者になった人が対象です。この条件は税務署・税理士にご確認ください", tax: null };
      }
      return { status: "ok", reason: "届出は不要。申告書に付記して使います", tax: finalize(out - Math.floor((out * (100 - keepPct)) / 100)) };
    }
    m.niwari = special("niwari", [2026], 20, "2割特例");
    m.sanwari = special("sanwari", [2027, 2028], 30, "3割特例");
    if (m.niwari.status === "ok" || m.sanwari.status === "ok") {
      notes.push("前年1〜6月(特定期間)の課税売上高などの別の理由で課税事業者になる場合は、特例を使えないことがあります。この条件は税務署・税理士にご確認ください。");
    }

    // 最も有利な方式(使える・条件付きで使える方式のうち、納付税額の合計が最小)
    var best = [];
    var bestTotal = null;
    ["honsoku", "kani", "niwari", "sanwari"].forEach(function (k) {
      var x = m[k];
      if ((x.status === "ok" || x.status === "conditional") && x.tax) {
        if (bestTotal === null || x.tax.total < bestTotal) { bestTotal = x.tax.total; best = [k]; }
        else if (x.tax.total === bestTotal) best.push(k);
      }
    });

    return { outputTax: out, methods: m, best: best, notes: notes };
  }

  var api = { compare: compare, outputTax: outputTax, inputTax: inputTax, finalize: finalize, taxBase: taxBase, DEEMED_RATES: DEEMED_RATES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Invoice = api;
})(this);
