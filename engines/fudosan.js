// 賃貸収入(不動産所得)の計算と確定申告の目安(令和8年分)。DOM には触らない。
// 根拠:
//   NTA1370   国税庁 No.1370 不動産収入を受け取ったとき(総収入金額 − 必要経費 = 不動産所得、更新料・返還不要の敷金・共益費も収入)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1370.htm
//   NTA1373   国税庁 No.1373 事業としての不動産貸付けとそれ以外の不動産貸付けとの区分(おおむね5棟10室)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1373.htm
//   NTA1391   国税庁 No.1391 不動産所得が赤字のときの他の所得との通算(土地等を取得するための負債の利子は通算できない)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1391.htm
//   NTA2250   国税庁 No.2250 損益通算  https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2250.htm
//   NTA2072   国税庁 No.2072 青色申告特別控除(65万円・55万円・10万円、所得金額が限度。令和9年分から要件・控除額が変更)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2072.htm
//   NTA2100   国税庁 No.2100 減価償却のあらまし(土地は減価償却資産ではない、平成10年4月1日以後取得の建物は定額法)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2100.htm
//             耐用年数表 https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/pdf/2100_01.pdf
//             償却率等表 https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/pdf/2100_02.pdf
//   NTA2106   国税庁 No.2106 定額法と定率法による減価償却(取得価額 × 定額法の償却率、年の中途の取得は ÷12 × 月数)
//             https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm
//   NTA2108   国税庁 No.2108(所得税の簡便法: (法定耐用年数 − 経過年数) + 経過年数 × 20/100、全部経過は 法定 × 20/100、
//             1年未満切捨て、2年未満は2年)  https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2108.htm
//   NTA5404   国税庁 No.5404 中古資産の耐用年数(同じ簡便法)  https://www.nta.go.jp/taxes/shiraberu/taxanswer/hojin/5404.htm
//   AOFUDO    国税庁 令和7年分 青色申告決算書(不動産所得用)の書き方
//             https://www.nta.go.jp/taxes/shiraberu/shinkoku/tebiki/2025/pdf/039.pdf
//             (月の中途の取得はその月を1か月、未償却残高が1円になるまで償却、礼金・権利金・更新料、
//              事業的規模でない貸付けは55万円(65万円)の控除なし、赤字と土地等の負債利子の差額の例 △100・90 → △10、
//              償却率等表・耐用年数表)
//   KEISAN    国税庁 確定申告書等作成コーナー よくある質問「減価償却費の端数処理」(小数点以下の端数は切上げ)
//             https://www.keisan.nta.go.jp/r5yokuaru/aoiroshinkoku/hitsuyokeihi/genkashokyakuhi/hasushori.html
//   NTA1900 / NTA2260 は fukugyo.js と同じ(給与所得者の20万円ルール、所得税の税率)。税額の式は fukugyo.js を使う。
// 金額はすべて円の整数。償却率は1,000分の整数(0.046 → 46)で扱い、浮動小数を使わない。結果はすべて概算。
(function (root) {
  "use strict";

  var F = typeof module !== "undefined" && module.exports ? require("./fukugyo.js") : root.Fukugyo;

  var YEAR = 2026; // 令和8年分
  var LIMIT = 200000; // 20万円ルール
  var UNKNOWN_RANGE = [5, 20];

  // 住宅用の建物の法定耐用年数(国税庁「主な減価償却資産の耐用年数表」)
  var LIVES = {
    wood: 22, // 木造・合成樹脂造
    mortar: 20, // 木骨モルタル造
    rc: 47, // 鉄骨鉄筋コンクリート造・鉄筋コンクリート造
    brick: 38, // れんが造・石造・ブロック造
    steel4: 34, // 金属造(骨格材の肉厚4mm超)
    steel3_4: 27, // 金属造(3mm超4mm以下)
    steel3: 19 // 金属造(3mm以下)
  };

  // 定額法の償却率(平成19年4月1日以後取得)×1000。耐用年数2〜50年(国税庁「減価償却資産の償却率等表」)
  var RATES = {
    2: 500, 3: 334, 4: 250, 5: 200, 6: 167, 7: 143, 8: 125, 9: 112, 10: 100,
    11: 91, 12: 84, 13: 77, 14: 72, 15: 67, 16: 63, 17: 59, 18: 56, 19: 53, 20: 50,
    21: 48, 22: 46, 23: 44, 24: 42, 25: 40, 26: 39, 27: 38, 28: 36, 29: 35, 30: 34,
    31: 33, 32: 32, 33: 31, 34: 30, 35: 29, 36: 28, 37: 28, 38: 27, 39: 26, 40: 25,
    41: 25, 42: 24, 43: 24, 44: 23, 45: 23, 46: 22, 47: 22, 48: 21, 49: 21, 50: 20
  };

  function toInt(v) {
    var n = Number(v);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  // 簡便法の耐用年数。経過年数は月数で受け取り、1年未満の端数は最後に切り捨てる。2年未満は2年。
  function usedLife(legalLife, elapsedMonths) {
    var L = legalLife * 12;
    var e = toInt(elapsedMonths);
    var years;
    if (e >= L) {
      years = Math.floor(legalLife / 5); // 法定耐用年数 × 20%
    } else {
      // (法定 − 経過) + 経過 × 20%(月単位、5倍して整数で計算) ÷ 12か月
      years = Math.floor(((L - e) * 5 + e) / 60);
    }
    return years < 2 ? 2 : years;
  }

  // 1年分(または取得年の月数分)の普通償却費。端数は切上げ(確定申告書等作成コーナーと同じ)。
  function periodAmount(cost, rate, months) {
    return Math.ceil((cost * rate * months) / 12000);
  }

  // 建物の減価償却費(定額法)。令和8年まで貸付けに使い続けている建物を想定。
  // b: { structure, used, elapsedYears, elapsedMonths, cost, acqYear, acqMonth }
  // status: "ok" | "fully_depreciated" | "not_yet" | "check" | "need_input"
  function depreciation(b) {
    var legal = LIVES[b.structure];
    var cost = toInt(b.cost);
    var y = Number(b.acqYear);
    var m = Number(b.acqMonth);
    var r = { status: "need_input", legalLife: legal || null, life: null, rate: null, months: 0, amount: 0, openingBook: null, closingBook: null, notes: [] };

    if (!legal || cost <= 0 || b.acqYear === "" || b.acqYear == null || !(y >= 1900 && y <= 2100 && Math.floor(y) === y) || !(m >= 1 && m <= 12 && Math.floor(m) === m)) {
      return r;
    }
    if (y < 2007 || (y === 2007 && m < 4)) {
      r.status = "check";
      r.notes.push("平成19年3月31日以前に取得した建物は旧定額法で計算するため、このツールの対象外です。減価償却費は直接入力してください。");
      return r;
    }
    if (y > YEAR) {
      r.status = "not_yet";
      r.notes.push("令和8年中に貸付けに使っていない建物は、令和8年分の減価償却費はありません。");
      return r;
    }

    var life = legal;
    if (b.used) {
      life = usedLife(legal, toInt(b.elapsedYears) * 12 + toInt(b.elapsedMonths));
      r.notes.push("中古の建物は簡便法で耐用年数を " + legal + "年 → " + life + "年 としています(建物を使うために取得価額の50%を超える改修をした場合などは使えません)。");
    }
    var rate = RATES[life];
    r.life = life;
    r.rate = rate;

    // 前年までの償却累計(取得年は月割)。各年、未償却残高が1円になるまで。
    var book = cost;
    for (var yr = y; yr < YEAR; yr++) {
      var mo = yr === y ? 13 - m : 12;
      book -= Math.min(periodAmount(cost, rate, mo), book - 1);
    }
    var months = y === YEAR ? 13 - m : 12;
    r.months = months;
    r.openingBook = book;
    if (book <= 1) {
      r.status = "fully_depreciated";
      r.closingBook = book;
      r.notes.push("耐用年数を過ぎて、未償却残高が1円になっています。令和8年分の減価償却費はありません。");
      return r;
    }
    r.amount = Math.min(periodAmount(cost, rate, months), book - 1);
    r.closingBook = book - r.amount;
    r.status = "ok";
    if (y < YEAR) {
      r.notes.push("前年末の未償却残高は約" + book.toLocaleString("ja-JP") + "円(取得した月からずっと貸付けに使っていた場合の計算)。前年の決算書・収支内訳書の金額と違う場合は、そちらを優先してください。");
    }
    return r;
  }

  // 青色申告特別控除。kind: "white" | "blue65" | "blue55" | "blue10"、scale: 事業的規模か "yes" | "no" | "unsure"
  function blueDeduction(kind, scale, incomeBeforeBlue) {
    var max = 0;
    if (kind === "blue65" || kind === "blue55") max = scale === "yes" ? (kind === "blue65" ? 650000 : 550000) : 100000;
    else if (kind === "blue10") max = 100000;
    var amount = Math.max(0, Math.min(max, incomeBeforeBlue));
    return { max: max, amount: amount };
  }

  // 赤字のうち、他の所得と損益通算できる額。土地等を取得するための負債の利子に相当する部分は通算できない。
  function lossOffset(income, landInterest) {
    if (income >= 0) return { offsetable: 0, nonOffsetable: 0 };
    var loss = -income;
    var non = Math.min(loss, toInt(landInterest));
    return { offsetable: loss - non, nonOffsetable: non };
  }

  // input:
  //   revenue: 年間の収入合計(家賃・共益費・礼金・更新料・返還不要の敷金など)
  //   taxes, insurance, management, repair, interest, other: 必要経費(interest は土地分も含む借入金の利子の合計)
  //   landInterest: interest のうち、土地を取得するための借入金の利子
  //   depMode: "manual"(depreciation を使う)| "building"(building から計算)| "none"
  //   filing: "white" | "blue65" | "blue55" | "blue10"、scale: "yes" | "no" | "unsure"
  //   employee: 給与1か所・年末調整ありの会社員か
  //   otherIncome: 不動産所得以外の、給与・退職以外の所得(副業の雑所得など)
  //   wantsFiling: 医療費控除・ふるさと納税などで確定申告をする
  //   ratePct: 所得税の税率(%)。わからなければ null
  function calc(input) {
    var notes = [];
    var sources = ["NTA1370"];
    var revenue = toInt(input.revenue);
    var interest = toInt(input.interest);
    var landInterest = Math.min(toInt(input.landInterest), interest);
    var dep = null;
    var depAmount = 0;
    if (input.depMode === "building") {
      dep = depreciation(input.building || {});
      depAmount = dep.amount;
      dep.notes.forEach(function (n) { notes.push(n); });
      sources.push("NTA2100", "NTA2106", "AOFUDO", "KEISAN");
      if (input.building && input.building.used && dep.life) sources.push("NTA2108");
    } else if (input.depMode !== "none") {
      depAmount = toInt(input.depreciation);
    }
    var expenses = toInt(input.taxes) + toInt(input.insurance) + toInt(input.management) + toInt(input.repair) +
      interest + toInt(input.other) + depAmount;

    var before = revenue - expenses;
    var blue = blueDeduction(input.filing, input.scale, before);
    var income = before - blue.amount;
    var off = lossOffset(income, landInterest);
    var ratePct = F.RATES.indexOf(input.ratePct) >= 0 ? input.ratePct : null;
    var otherIncome = toInt(input.otherIncome);

    if (input.filing && input.filing !== "white") {
      sources.push("NTA2072");
      if ((input.filing === "blue65" || input.filing === "blue55") && input.scale !== "yes") {
        sources.push("NTA1373");
        notes.push(input.scale === "unsure"
          ? "事業的規模(おおむね5棟10室以上)かどうか分からないため、青色申告特別控除は最大10万円で計算しています。事業的規模に当たれば55万円・65万円になる可能性があります。判定は税務署・税理士にご確認ください。"
          : "事業的規模(おおむね5棟10室以上)ではない貸付けは、55万円・65万円の青色申告特別控除を受けられず、最大10万円です(他に事業所得がある場合を除く)。");
      }
      if (blue.amount < blue.max) notes.push("青色申告特別控除は、控除前の不動産所得の金額が限度です。");
    }

    var r = {
      revenue: revenue,
      depreciation: depAmount,
      dep: dep,
      expenses: expenses,
      landInterest: landInterest,
      incomeBeforeBlue: before,
      blue: blue,
      income: income,
      offsetable: off.offsetable,
      nonOffsetable: off.nonOffsetable,
      incomeTax: null, // "required" | "not_required" | "include" | "refund_possible" | "check"
      residentTax: null, // "covered" | "covered_if_filed" | "required" | "not_required" | "check"
      estimate: null, // { kind: "tax" | "refund", rates, incomeTax: [...], residentTax }
      notes: notes,
      sources: sources
    };

    if (income < 0) {
      sources.push("NTA1391", "NTA2250");
      if (off.nonOffsetable > 0) {
        notes.push("赤字" + (-income).toLocaleString("ja-JP") + "円のうち、土地を取得するための借入金の利子に当たる" +
          off.nonOffsetable.toLocaleString("ja-JP") + "円は、給与など他の所得と損益通算できません。" +
          (off.offsetable > 0 ? "通算できるのは" + off.offsetable.toLocaleString("ja-JP") + "円です。" : "通算できる赤字はありません。"));
      }
    }

    // ---- 所得税の確定申告 ----
    var positive = Math.max(0, income);
    // 青色申告特別控除は期限内に確定申告をした場合だけ受けられる(NTA2072)。申告しない前提では控除がないので、
    // 20万円ルールと住民税の判定は控除前の所得で行う(レビューで修正)。
    var test = blue.max > 0 ? Math.max(0, before) : positive;
    if (!input.employee) {
      r.incomeTax = "check";
      notes.push("給与1か所・年末調整ありの会社員以外の方は、所得の合計や所得控除の額などで確定申告が必要かが決まります。このツールでは判定しません。");
    } else if (off.offsetable > 0) {
      r.incomeTax = "refund_possible";
      notes.push("不動産所得の赤字は給与所得などと損益通算できます。確定申告をすると、給与から源泉徴収された所得税の一部が戻る可能性があります。" +
        (otherIncome > 0 ? "副業などの所得がある場合は、それも含めて申告します。" : ""));
      sources.push("NTA1900");
    } else if (test + otherIncome > LIMIT) {
      r.incomeTax = "required";
      notes.push(otherIncome > 0
        ? "給与以外の所得(不動産所得+その他の所得)の合計が20万円を超えるため、確定申告が必要です。"
        : "不動産所得が20万円を超えるため、確定申告が必要です。");
      if (blue.amount > 0 && positive + otherIncome <= LIMIT) {
        notes.push("青色申告特別控除は、期限内に確定申告をした場合に受けられる控除です。申告しなければ控除はないため、控除前の所得で判定しています。");
      }
      sources.push("NTA1900");
    } else if (input.wantsFiling && test + otherIncome > 0) {
      r.incomeTax = "include";
      notes.push("医療費控除やふるさと納税などで確定申告をする場合は、20万円以下の不動産所得も含めて申告する必要があります。");
      sources.push("NTA1900");
    } else {
      r.incomeTax = "not_required";
      if (test + otherIncome > 0) notes.push("給与以外の所得の合計が20万円以下なので、所得税の確定申告は不要です。" + (blue.max > 0 ? "(申告しない場合、青色申告特別控除は受けられません。)" : ""));
      sources.push("NTA1900");
    }

    // ---- 住民税の申告 ----
    if (r.incomeTax === "required" || r.incomeTax === "include") {
      r.residentTax = "covered";
      notes.push("確定申告をすれば、住民税の申告はあらためて行う必要はありません。");
    } else if (r.incomeTax === "refund_possible") {
      r.residentTax = "covered_if_filed";
    } else if (r.incomeTax === "check") {
      r.residentTax = "check";
    } else if (test > 0) {
      r.residentTax = "required";
      notes.push("住民税には所得税のような「20万円以下は申告不要」のルールがありません。お住まいの市区町村に住民税の申告が必要です。");
    } else {
      r.residentTax = "not_required";
    }

    // ---- 税額の目安(不動産所得の分だけ) ----
    var rates = ratePct ? [ratePct] : UNKNOWN_RANGE.slice();
    if (positive > 0) {
      var filing = r.incomeTax !== "not_required";
      r.estimate = {
        kind: "tax",
        rates: rates,
        incomeTax: rates.map(function (p) { return filing ? F.incomeTaxOn(positive, p) : 0; }),
        residentTax: F.residentTaxOn(positive)
      };
      sources.push("NTA2260");
    } else if (off.offsetable > 0) {
      r.estimate = {
        kind: "refund",
        rates: rates,
        incomeTax: rates.map(function (p) { return F.incomeTaxOn(off.offsetable, p); }),
        residentTax: F.residentTaxOn(off.offsetable)
      };
      notes.push("戻る額の目安は、通算できる赤字 × 税率 で計算しています。実際には、給与から源泉徴収された所得税の額などが上限になります。");
      sources.push("NTA2260");
    }

    r.sources = sources.filter(function (s, i) { return sources.indexOf(s) === i; });
    return r;
  }

  var api = { calc: calc, depreciation: depreciation, usedLife: usedLife, blueDeduction: blueDeduction, lossOffset: lossOffset, LIVES: LIVES, RATES: RATES, YEAR: YEAR };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Fudosan = api;
})(this);
