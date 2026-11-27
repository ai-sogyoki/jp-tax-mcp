// 副業の確定申告・住民税申告の要否診断と税額の概算(令和8年分)。DOM には触らない。
// 根拠:
//   NTA1900   国税庁 No.1900 給与所得者で確定申告が必要な人
//   NTA1900QA 国税庁 No.1900 Q&A(還付申告では20万円以下の所得も併せて申告)
//   NTA2250   国税庁 No.2250 損益通算(雑所得の赤字は通算できない)
//   NTA2260   国税庁 No.2260 所得税の税率
//   CITY      市区町村の住民税申告(所得税のような20万円以下の省略はない)
// 金額はすべて円の整数。税率は整数(%)で扱い、浮動小数を使わない。
(function (root) {
  "use strict";

  var LIMIT = 200000; // 20万円ルール
  var RATES = [5, 10, 20, 23, 33, 40, 45]; // 所得税の税率(No.2260)
  var UNKNOWN_RANGE = [5, 20]; // 税率が分からないときに幅で示す範囲(会社員に多い帯)

  // 所得税+復興特別所得税(×1.021)の概算。1円未満切り捨て。
  function incomeTaxOn(income, ratePct) {
    if (income <= 0) return 0;
    return Math.floor((income * ratePct * 1021) / 100000);
  }

  // 住民税(所得割10%)の概算
  function residentTaxOn(income) {
    return income <= 0 ? 0 : Math.floor(income / 10);
  }

  function toInt(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  // input:
  //   employment: "one"(給与1か所・年末調整あり) / "two"(給与2か所以上) / "noadjust"(年末調整なし) / "over20m"(給与2,000万円超)
  //   unadjustedSalary: 年末調整されなかった給与の収入(employment="two" のとき)
  //   sideType: "misc"(業務委託など・雑所得) / "business"(事業所得) / "salary"(アルバイト給与) / "other"(株・FX・暗号資産)
  //   sideRevenue, sideExpenses, withheld: 副業の収入・経費・源泉徴収された額
  //   wantsFiling: 医療費控除・ふるさと納税(ワンストップ不可)・住宅ローン控除初年度などで確定申告をする
  //   ratePct: 5/10/20/23/33/40/45、分からなければ null
  function diagnose(input) {
    var employment = input.employment;
    var sideType = input.sideType;
    var revenue = toInt(input.sideRevenue);
    var expenses = toInt(input.sideExpenses);
    var withheld = toInt(input.withheld);
    var unadjusted = employment === "two" ? toInt(input.unadjustedSalary) : 0;
    var ratePct = RATES.indexOf(input.ratePct) >= 0 ? input.ratePct : null;
    var notes = [];
    var sources = [];

    var r = {
      incomeTax: null, // "required" | "not_required" | "optional" | "check"
      residentTax: null, // "required" | "covered" | "covered_if_filed" | "not_required" | "check"
      sideIncome: 0, // 副業の所得(赤字は0。事業所得の赤字は rawSideIncome を参照)
      rawSideIncome: revenue - expenses,
      mustIncludeSmallIncome: false,
      estimate: null, // { rates:[...], incomeTax:[...], residentTax, balance:[...] } balance>0 は納付、<0 は還付
      notes: notes,
      sources: sources
    };

    if (sideType === "other") {
      r.incomeTax = "check";
      r.residentTax = "check";
      notes.push("株式・FX・暗号資産などは、課税方式(申告分離課税など)が異なるため、このツールの対象外です。");
      return r;
    }

    // アルバイト給与は「給与2か所以上」として扱う(副業の収入=年末調整されなかった給与)
    if (sideType === "salary") {
      if (employment === "one") employment = "two";
      if (employment === "two") unadjusted += revenue;
      r.rawSideIncome = 0;
    }

    var sideIncome = sideType === "salary" ? 0 : Math.max(0, r.rawSideIncome);
    r.sideIncome = sideIncome;

    if (sideType === "misc" && r.rawSideIncome < 0) {
      notes.push("雑所得の赤字は、給与所得と相殺(損益通算)できません。所得は0円として扱います。");
      sources.push("NTA2250");
    }

    // ---- 所得税の確定申告 ----
    if (employment === "over20m") {
      r.incomeTax = "required";
      notes.push("給与の収入が2,000万円を超える人は、副業の金額にかかわらず確定申告が必要です。");
      sources.push("NTA1900");
    } else if (employment === "noadjust") {
      r.incomeTax = "check";
      notes.push("年末調整を受けていない給与がある場合は、副業の金額にかかわらず確定申告での精算(または還付)が必要になることがあります。この条件は税務署・税理士にご確認ください。");
    } else if (sideType === "business" && r.rawSideIncome < 0) {
      r.incomeTax = "check";
      notes.push("事業所得の赤字は給与所得と損益通算でき、還付になる可能性があります。ただし、副業が「事業所得」に当たるかどうかの判断が必要です。この条件は税務署・税理士にご確認ください。");
      sources.push("NTA2250");
    } else {
      var counted = employment === "two" ? unadjusted + sideIncome : sideIncome;
      if (counted > LIMIT) {
        r.incomeTax = "required";
        notes.push(employment === "two"
          ? "年末調整されなかった給与と副業の所得の合計が20万円を超えるため、確定申告が必要です(給与の合計が少ない人などには例外があります。該当しそうなら税務署にご確認ください)。"
          : "副業の所得(収入−経費)が20万円を超えるため、確定申告が必要です。");
        sources.push("NTA1900");
      } else if (input.wantsFiling || withheld > 0) {
        r.incomeTax = "optional";
        if (withheld > 0) notes.push("副業の報酬から源泉徴収されている税金は、確定申告(還付申告)をすると戻ってくる可能性があります。");
        if (input.wantsFiling) notes.push("医療費控除やふるさと納税などで確定申告をする場合は、20万円以下の副業の所得も含めて申告する必要があります。");
        r.mustIncludeSmallIncome = sideIncome > 0 || unadjusted > 0;
        sources.push("NTA1900", "NTA1900QA");
      } else {
        r.incomeTax = "not_required";
        notes.push("20万円以下なので、所得税の確定申告は不要です。");
        sources.push("NTA1900");
      }
    }

    // ---- 住民税の申告 ----
    if (r.incomeTax === "optional" && !input.wantsFiling && sideIncome > 0) {
      // 源泉徴収の還付だけが理由で「してもよい」の人が、確定申告をしなかった場合に住民税の申告漏れにならないよう明示する
      r.residentTax = "covered_if_filed";
      notes.push("確定申告をしない場合は、20万円以下でも、お住まいの市区町村に住民税の申告が必要です。");
      sources.push("CITY");
    } else if (r.incomeTax === "required" || r.incomeTax === "optional") {
      r.residentTax = "covered";
      notes.push("確定申告をすれば、住民税の申告はあらためて行う必要はありません。");
      sources.push("CITY");
    } else if (r.incomeTax === "check") {
      r.residentTax = "check";
    } else if (sideType === "salary") {
      r.residentTax = "check";
      notes.push("アルバイト先の給与は、通常、勤務先から市区町村へ報告されます。住民税の申告が必要かは市区町村にご確認ください。");
    } else if (sideIncome > 0) {
      r.residentTax = "required";
      notes.push("住民税には所得税のような「20万円以下は申告不要」のルールがありません。お住まいの市区町村に住民税の申告が必要です。");
      sources.push("CITY");
    } else {
      r.residentTax = "not_required";
    }

    // ---- 税額の概算(副業の所得の分だけ。雑所得・事業所得の黒字のとき) ----
    if (sideIncome > 0 && (r.incomeTax === "required" || r.incomeTax === "optional" || r.incomeTax === "not_required")) {
      var rates = ratePct ? [ratePct] : UNKNOWN_RANGE.slice();
      var filing = r.incomeTax !== "not_required";
      var taxes = rates.map(function (p) { return filing ? incomeTaxOn(sideIncome, p) : 0; });
      r.estimate = {
        rates: rates,
        incomeTax: taxes,
        residentTax: residentTaxOn(sideIncome),
        balance: taxes.map(function (t) { return filing ? t - withheld : 0; })
      };
      sources.push("NTA2260");
    }

    r.sources = sources.filter(function (s, i) { return sources.indexOf(s) === i; });
    return r;
  }

  var api = { diagnose: diagnose, incomeTaxOn: incomeTaxOn, residentTaxOn: residentTaxOn, RATES: RATES };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Fukugyo = api;
})(this);
