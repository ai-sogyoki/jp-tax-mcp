// node tests/mcp.test.js
// プロトコル(legacy / modern)、5つのツールの計算結果(サイトのテスト・ページの「計算例」と同じ数字)、stdio のE2Eを確認する。
"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { handle, handleText, SUPPORTED_VERSIONS } = require("../src/protocol.js");
const { DISCLAIMER } = require("../src/tools.js");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    console.error("FAIL: " + name);
    throw err;
  }
}

let nextId = 1;
const req = (method, params) => handle({ jsonrpc: "2.0", id: nextId++, method: method, params: params });
const call = (name, args) => req("tools/call", { name: name, arguments: args }).result;
const MODERN_META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "0.0.0" },
  "io.modelcontextprotocol/clientCapabilities": {}
};
const modern = (method, params, meta) => req(method, Object.assign({}, params, { _meta: meta || MODERN_META }));

// 正常な計算結果の共通チェック: 参考値の文言・国税庁のURL・structuredContent・JSON の TextContent
function ok(result) {
  assert.ok(result, "result がない");
  assert.notEqual(result.isError, true, result.content && result.content[0].text);
  const text = result.content[0].text;
  assert.ok(text.includes(DISCLAIMER), "参考値の文言がない");
  assert.ok(text.includes("参考値です。最終判断は国税庁の情報や税理士にご確認ください。"));
  assert.match(text, /https:\/\/www\.(keisan\.)?nta\.go\.jp\//, "国税庁のURLがない");
  assert.ok(result.structuredContent && result.structuredContent.result, "structuredContent.result がない");
  assert.ok(result.structuredContent.sources.length > 0);
  assert.deepEqual(JSON.parse(result.content[1].text), result.structuredContent);
  return result.structuredContent.result;
}
function bad(result, includes) {
  assert.equal(result.isError, true, "isError になっていない");
  if (includes) assert.ok(result.content[0].text.includes(includes), result.content[0].text);
}

// ===========================================================================
// プロトコル: legacy(initialize ハンドシェイク)
// ===========================================================================
test("initialize: 対応版はそのまま返す", () => {
  for (const v of ["2025-11-25", "2025-06-18", "2025-03-26"]) {
    const r = req("initialize", { protocolVersion: v, capabilities: {}, clientInfo: { name: "c", version: "1" } });
    assert.equal(r.jsonrpc, "2.0");
    assert.equal(r.result.protocolVersion, v);
    assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
    assert.equal(r.result.serverInfo.name, "jp-tax-mcp");
    assert.equal(typeof r.result.instructions, "string");
  }
});
test("initialize: 未対応の版には最新の legacy 版を返す", () => {
  assert.equal(req("initialize", { protocolVersion: "2099-01-01", capabilities: {} }).result.protocolVersion, "2025-11-25");
});
test("initialize: protocolVersion がなければ -32602", () => {
  assert.equal(req("initialize", { capabilities: {} }).error.code, -32602);
});
test("通知には返答しない", () => {
  assert.equal(handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.equal(handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }), null);
  assert.equal(handle({ jsonrpc: "2.0", method: "notifications/unknown" }), null);
});
test("ping", () => {
  assert.deepEqual(req("ping").result, {});
});
test("tools/list: 5本、title・readOnlyHint・openWorldHint・inputSchema", () => {
  const tools = req("tools/list").result.tools;
  assert.equal(tools.length, 5);
  assert.deepEqual(tools.map((t) => t.name), [
    "withholding_tax",
    "side_job_filing_check",
    "invoice_tax_compare",
    "medical_expense_deduction",
    "rental_income"
  ]);
  for (const t of tools) {
    assert.equal(typeof t.title, "string");
    assert.ok(t.title.length > 0);
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.openWorldHint, false);
    assert.equal(t.annotations.destructiveHint, false);
    assert.equal(t.inputSchema.type, "object");
    assert.ok(t.description.length > 50);
    assert.ok(/円/.test(t.description), t.name + ": 単位(円)が説明にない");
    // ツール説明に宣伝・外部リンクを書かない(ディレクトリのポリシー)
    assert.ok(!/https?:\/\//.test(t.description), t.name + ": 説明にURLがある");
    assert.ok(!/ai-sogyoki|AI創業記/.test(JSON.stringify(t)), t.name + ": 宣伝的な文字列がある");
    assert.equal(t.run, undefined);
  }
});
test("未知のメソッドは -32601", () => {
  const r = req("resources/list");
  assert.equal(r.error.code, -32601);
  assert.equal(req("foo/bar").error.code, -32601);
});
test("tools/call のプロトコルエラーは -32602", () => {
  assert.equal(req("tools/call", { name: "no_such_tool", arguments: {} }).error.code, -32602);
  assert.equal(req("tools/call", { arguments: {} }).error.code, -32602);
  assert.equal(req("tools/call", { name: "withholding_tax", arguments: [1] }).error.code, -32602);
  assert.equal(req("tools/call").error.code, -32602);
  assert.equal(handle({ jsonrpc: "2.0", id: 9, method: "tools/call", params: [1] }).error.code, -32602);
});
test("不正な JSON-RPC", () => {
  assert.equal(handleText("{not json").error.code, -32700);
  assert.equal(handleText("{not json").id, null);
  assert.equal(handle([{ jsonrpc: "2.0", id: 1, method: "ping" }]).error.code, -32600); // バッチは非対応
  assert.equal(handle({ id: 1, method: "ping" }).error.code, -32600); // jsonrpc がない
  assert.equal(handle({ jsonrpc: "2.0", id: null, method: "ping" }).error.code, -32600);
  assert.equal(handle({ jsonrpc: "2.0", id: 1 }).error.code, -32600);
  assert.equal(handle({ jsonrpc: "2.0", id: 1, result: {} }), null); // クライアントからのレスポンスは捨てる
  assert.equal(handle("ping").error.code, -32600);
});

// ===========================================================================
// プロトコル: modern(2026-07-28、リクエストごとの _meta)
// ===========================================================================
test("server/discover", () => {
  const r = modern("server/discover").result;
  assert.equal(r.resultType, "complete");
  assert.ok(r.supportedVersions.includes("2026-07-28"));
  assert.ok(r.supportedVersions.includes("2025-11-25"));
  assert.deepEqual(r.capabilities, { tools: { listChanged: false } });
  assert.equal(r._meta["io.modelcontextprotocol/serverInfo"].name, "jp-tax-mcp");
  assert.ok(Number.isInteger(r.ttlMs) && r.ttlMs >= 0);
  assert.equal(r.cacheScope, "public");
});
test("modern: 未対応の版は -32022(対応版の一覧つき)", () => {
  const r = modern("tools/list", {}, Object.assign({}, MODERN_META, { "io.modelcontextprotocol/protocolVersion": "1900-01-01" }));
  assert.equal(r.error.code, -32022);
  assert.equal(r.error.data.requested, "1900-01-01");
  assert.deepEqual(r.error.data.supported, SUPPORTED_VERSIONS);
});
test("modern: clientCapabilities がなければ -32602", () => {
  const r = modern("tools/list", {}, { "io.modelcontextprotocol/protocolVersion": "2026-07-28" });
  assert.equal(r.error.code, -32602);
});
test("modern: _meta のない server/discover は -32602", () => {
  assert.equal(req("server/discover").error.code, -32602);
});
test("modern: tools/list と tools/call", () => {
  const list = modern("tools/list").result;
  assert.equal(list.resultType, "complete");
  assert.equal(list.tools.length, 5);
  assert.ok(list.ttlMs > 0);
  assert.equal(list.cacheScope, "public");
  const r = modern("tools/call", { name: "withholding_tax", arguments: { amount: 100000 } }).result;
  assert.equal(r.resultType, "complete");
  assert.equal(r._meta["io.modelcontextprotocol/serverInfo"].name, "jp-tax-mcp");
  assert.equal(ok(r).net, 99790);
  assert.equal(modern("ping").result.resultType, "complete");
  assert.equal(modern("foo/bar").error.code, -32601);
  assert.equal(modern("tools/call", { name: "nope" }).error.code, -32602);
});

// ===========================================================================
// 1. withholding_tax(gensen-gyakusan の計算例・withholding.test.js と同じ数字)
// ===========================================================================
test("withholding_tax: 順算", () => {
  assert.deepEqual(ok(call("withholding_tax", { amount: 100000 })), { reward: 100000, consumptionTax: 10000, base: 100000, tax: 10210, total: 110000, net: 99790 });
  for (const [reward, ct, tax, net] of [
    [50000, 5000, 5105, 49895],
    [100000, 10000, 10210, 99790],
    [300000, 30000, 30630, 299370],
    [1500000, 150000, 204200, 1445800]
  ]) {
    const r = ok(call("withholding_tax", { amount: reward, taxMode: "separate", mode: "forward" }));
    assert.deepEqual([r.consumptionTax, r.tax, r.net], [ct, tax, net]);
  }
  assert.equal(ok(call("withholding_tax", { amount: 100000, taxMode: "inclusive" })).tax, 11231);
  assert.equal(ok(call("withholding_tax", { amount: 100000, taxMode: "none" })).net, 89790);
});
test("withholding_tax: 逆算", () => {
  const res = call("withholding_tax", { mode: "reverse", amount: 100000 });
  const r = ok(res);
  assert.equal(r.reward, 100210);
  assert.equal(r.net, 100000);
  assert.ok(res.content[0].text.includes("100,210円"));
  assert.equal(ok(call("withholding_tax", { mode: "reverse", amount: 89790, taxMode: "none" })).reward, 99999);
});
test("withholding_tax: 入力エラー", () => {
  bad(call("withholding_tax", {}), "amount は必須");
  bad(call("withholding_tax", { amount: "100000" }), "整数");
  bad(call("withholding_tax", { amount: 100.5 }), "整数");
  bad(call("withholding_tax", { amount: -1 }), "0 以上");
  bad(call("withholding_tax", { amount: 1000, taxMode: "zei" }), "separate");
  bad(call("withholding_tax", { amount: 1000, extra: 1 }), "使えない引数");
  // 任意の引数の null は省略と同じ
  assert.equal(ok(call("withholding_tax", { amount: 100000, mode: null, taxMode: null })).net, 99790);
});

// ===========================================================================
// 2. side_job_filing_check(fukugyo-kakutei-shinkoku の計算例)
// ===========================================================================
const side = (o) => call("side_job_filing_check", Object.assign({ employment: "one", sideType: "misc" }, o));
test("side_job_filing_check: 計算例1〜4", () => {
  let r = ok(side({ sideRevenue: 300000, sideExpenses: 50000, ratePct: 10 }));
  assert.equal(r.incomeTax, "required");
  assert.equal(r.residentTax, "covered");
  assert.equal(r.sideIncome, 250000);
  assert.deepEqual(r.estimate, { rates: [10], incomeTax: [25525], residentTax: 25000, balance: [25525] });

  r = ok(side({ sideRevenue: 150000, ratePct: 20 }));
  assert.equal(r.incomeTax, "not_required");
  assert.equal(r.residentTax, "required");
  assert.deepEqual(r.estimate, { rates: [20], incomeTax: [0], residentTax: 15000, balance: [0] });

  r = ok(side({ sideRevenue: 100000, withheld: 10210, wantsFiling: true, ratePct: 5 }));
  assert.equal(r.incomeTax, "optional");
  assert.equal(r.residentTax, "covered");
  assert.equal(r.mustIncludeSmallIncome, true);
  assert.deepEqual(r.estimate, { rates: [5], incomeTax: [5105], residentTax: 10000, balance: [-5105] });

  r = ok(side({ employment: "two", unadjustedSalary: 120000, sideRevenue: 100000 }));
  assert.equal(r.incomeTax, "required");
  assert.deepEqual(r.estimate, { rates: [5, 20], incomeTax: [5105, 20420], residentTax: 10000, balance: [5105, 20420] });
});
test("side_job_filing_check: 20万円の境目・対象外", () => {
  assert.equal(ok(side({ sideRevenue: 200000 })).incomeTax, "not_required");
  assert.equal(ok(side({ sideRevenue: 200001 })).incomeTax, "required");
  assert.equal(ok(side({ sideType: "other", sideRevenue: 1000000 })).incomeTax, "check");
});
test("side_job_filing_check: 入力エラー", () => {
  bad(call("side_job_filing_check", { sideRevenue: 1 }), "employment は必須");
  bad(side({ sideRevenue: 1, ratePct: 15 }), "ratePct");
  bad(side({ sideRevenue: 1, employment: "three" }), "employment");
});

// ===========================================================================
// 3. invoice_tax_compare(invoice-tokurei の計算例)
// ===========================================================================
const inv = (o) => call("invoice_tax_compare", Object.assign({ year: 2026, bizType: 5, wasExempt: true }, o));
test("invoice_tax_compare: 令和8年分 売上500万 第5種 仕入80万 → 2割特例 10万円が最も有利", () => {
  const res = call("invoice_tax_compare", { year: 2026, salesStd: 5000000, bizType: 5, purchStd: 800000, wasExempt: true });
  const r = ok(res);
  assert.equal(r.methods.niwari.tax.total, 100000);
  assert.equal(r.methods.kani.tax.total, 250000);
  assert.equal(r.methods.honsoku.tax.total, 420000);
  assert.deepEqual(r.best, ["niwari"]);
  assert.ok(res.content[0].text.includes("最も有利な方式: 2割特例"));
});
test("invoice_tax_compare: 計算例1〜3", () => {
  let r = ok(inv({ salesStd: 5000000, baseSales: 5000000, purchStd: 500000 }));
  assert.equal(r.methods.niwari.tax.total, 100000);
  assert.equal(r.methods.kani.tax.total, 250000);
  assert.equal(r.methods.honsoku.tax.total, 450000);
  assert.equal(r.methods.sanwari.status, "ng");
  assert.deepEqual(r.best, ["niwari"]);

  r = ok(inv({ year: 2027, salesStd: 5000000, baseSales: 5000000, purchStd: 500000 }));
  assert.equal(r.methods.sanwari.tax.total, 150000);
  assert.deepEqual(r.best, ["sanwari"]);

  r = ok(inv({ year: 2027, salesStd: 3000000, bizType: 2, baseSales: 3000000 }));
  assert.equal(r.methods.kani.tax.total, 60000);
  assert.equal(r.methods.sanwari.tax.total, 90000);
  assert.equal(r.methods.honsoku.status, "need_input");
  assert.deepEqual(r.best, ["kani"]);
});
test("invoice_tax_compare: 要件", () => {
  assert.equal(ok(inv({ salesStd: 1000000, wasExempt: false })).methods.niwari.status, "check");
  assert.equal(ok(inv({ salesStd: 1000000, baseSales: 10000001 })).methods.niwari.status, "ng");
  assert.equal(ok(call("invoice_tax_compare", { salesStd: 1000000, wasExempt: true })).methods.kani.status, "need_input");
  bad(call("invoice_tax_compare", { salesStd: 1000000 }), "wasExempt は必須");
  bad(inv({ salesStd: 1000000, year: 2029 }), "year");
  bad(inv({ salesStd: 1000000, bizType: 7 }), "bizType");
});

// ===========================================================================
// 4. medical_expense_deduction(iryohi-kojo の計算例)
// ===========================================================================
const med = (o) => call("medical_expense_deduction", Object.assign({ didCheckup: true }, o));
test("medical_expense_deduction: 計算例1〜4", () => {
  let r = ok(med({ totalIncome: 4000000, medicalPaid: 250000, medicalReimbursed: 50000, ratePct: 10 }));
  assert.equal(r.medical.deduction, 100000);
  assert.equal(r.selfMed, null);
  assert.equal(r.better, "medical");
  assert.deepEqual(r.medical.refund.incomeTax, [10210]);
  assert.equal(r.medical.refund.residentTax, 10000);

  r = ok(med({ totalIncome: 1500000, medicalPaid: 120000, ratePct: 5 }));
  assert.equal(r.medical.threshold, 75000);
  assert.equal(r.medical.deduction, 45000);
  assert.deepEqual(r.medical.refund.incomeTax, [2297]);
  assert.equal(r.medical.refund.residentTax, 4500);

  r = ok(med({ totalIncome: 4000000, medicalPaid: 60000, selfMedPaid: 30000, ratePct: 20 }));
  assert.equal(r.medical.deduction, 0);
  assert.equal(r.selfMed.deduction, 18000);
  assert.equal(r.better, "selfMed");
  assert.deepEqual(r.selfMed.refund.incomeTax, [3675]);
  assert.equal(r.selfMed.refund.residentTax, 1800);

  r = ok(med({ totalIncome: 3000000, medicalPaid: 150000, selfMedPaid: 120000 }));
  assert.equal(r.medical.deduction, 50000);
  assert.equal(r.selfMed.deduction, 88000);
  assert.equal(r.selfMed.capped, true);
  assert.equal(r.better, "selfMed");
  assert.deepEqual(r.selfMed.refund.incomeTax, [4492, 17969]);
  assert.deepEqual(r.medical.refund.incomeTax, [2552, 10210]);
});
test("medical_expense_deduction: 取組なし・入力エラー", () => {
  const r = ok(call("medical_expense_deduction", { medicalPaid: 60000, selfMedPaid: 30000 }));
  assert.equal(r.selfMed.eligible, false);
  assert.equal(r.better, null);
  assert.equal(ok(med({ medicalPaid: 150000 })).medical.thresholdBasis, "assumed");
  bad(call("medical_expense_deduction", {}), "少なくとも一方");
  bad(call("medical_expense_deduction", { medicalPaid: null, selfMedPaid: null }), "少なくとも一方");
});

// ===========================================================================
// 5. rental_income(fudosan-shotoku の計算例)
// ===========================================================================
test("rental_income: 計算例1(RC・建物1,000万円・2020年1月取得、白色)", () => {
  const r = ok(call("rental_income", {
    revenue: 960000, management: 240000, taxes: 60000, insurance: 10000, interest: 100000,
    depMode: "building", building: { structure: "rc", used: false, cost: 10000000, acqYear: 2020, acqMonth: 1 },
    employee: true, ratePct: 20
  }));
  assert.equal(r.depreciation, 220000);
  assert.equal(r.expenses, 630000);
  assert.equal(r.income, 330000);
  assert.equal(r.incomeTax, "required");
  assert.deepEqual(r.estimate, { kind: "tax", rates: [20], incomeTax: [67386], residentTax: 33000 });
});
test("rental_income: 計算例2(中古木造・青色・事業的規模でない、depMode は building を自動判定)", () => {
  const res = call("rental_income", {
    revenue: 2700000, management: 135000, repair: 100000, insurance: 50000, interest: 300000, other: 115000,
    building: { structure: "wood", used: true, elapsedYears: 10, elapsedMonths: 0, cost: 6000000, acqYear: 2026, acqMonth: 4 },
    filing: "blue65", scale: "no", employee: true, ratePct: 10
  });
  const r = ok(res);
  assert.equal(res.structuredContent.depMode, "building");
  assert.equal(r.depreciation, 324000);
  assert.equal(r.expenses, 1024000);
  assert.equal(r.incomeBeforeBlue, 1676000);
  assert.equal(r.blue.amount, 100000);
  assert.equal(r.income, 1576000);
  assert.deepEqual(r.estimate, { kind: "tax", rates: [10], incomeTax: [160909], residentTax: 157600 });
});
test("rental_income: 計算例3(赤字・土地の借入金利子は通算できない、減価償却費は直接入力)", () => {
  const r = ok(call("rental_income", {
    revenue: 1080000, taxes: 600000, management: 54000, insurance: 30000, interest: 300000, landInterest: 120000, other: 200000,
    depreciation: 345000, employee: true, ratePct: 10
  }));
  assert.equal(r.expenses, 1529000);
  assert.equal(r.income, -449000);
  assert.equal(r.offsetable, 329000);
  assert.equal(r.nonOffsetable, 120000);
  assert.equal(r.incomeTax, "refund_possible");
  assert.deepEqual(r.estimate, { kind: "refund", rates: [10], incomeTax: [33590], residentTax: 32900 });
});
test("rental_income: 入力エラー", () => {
  bad(call("rental_income", { revenue: 1000000 }), "employee は必須");
  bad(call("rental_income", { revenue: 1000000, employee: true, depMode: "building" }), "building");
  bad(call("rental_income", { revenue: 1000000, employee: true, depMode: "manual" }), "depreciation");
  bad(call("rental_income", { revenue: 1000000, employee: true, building: { structure: "wood", cost: 1, acqYear: 2020 } }), "building.acqMonth は必須");
  bad(call("rental_income", { revenue: 1000000, employee: true, building: { structure: "tent", cost: 1, acqYear: 2020, acqMonth: 1 } }), "building.structure");
});

// ===========================================================================
// engines/ がマニフェスト(同期時のハッシュ)と一致すること
// ===========================================================================
test("engines/manifest.json", () => {
  const dir = path.join(__dirname, "..", "engines");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const names = Object.keys(manifest.files);
  assert.deepEqual(names.sort(), ["fudosan.js", "fukugyo.js", "invoice.js", "iryohi.js", "withholding.js"]);
  for (const n of names) {
    const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, n))).digest("hex");
    assert.equal(hash, manifest.files[n].sha256, n + " が同期後に手で変更されています");
  }
});

console.log(passed + " unit tests passed");

// ===========================================================================
// stdio のE2E: node server.js を起動し、stdin に送って stdout の行を読む
// ===========================================================================
function e2e() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("E2E timeout. stdout=" + out + " stderr=" + err));
    }, 10000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      out += d;
      // 4件のリクエストの返答がそろったら stdin を閉じる(通知には返答がない)
      if (out.split("\n").filter(Boolean).length >= 4) child.stdin.end();
    });
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code: code, out: out, err: err });
    });
    const send = (m) => child.stdin.write(JSON.stringify(m) + "\n");
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "e2e", version: "0" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    // Windows の CRLF でも読めること
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: "call-3", method: "tools/call", params: { name: "invoice_tax_compare", arguments: { year: 2026, salesStd: 5000000, bizType: 5, purchStd: 800000, wasExempt: true } } }) + "\r\n");
    send({ jsonrpc: "2.0", id: 4, method: "server/discover", params: { _meta: MODERN_META } });
  });
}

e2e().then(({ code, out, err }) => {
  const lines = out.split("\n").filter(Boolean);
  const msgs = lines.map((l) => JSON.parse(l)); // stdout には JSON-RPC 以外を書かない
  assert.equal(msgs.length, 4);
  const byId = new Map(msgs.map((m) => [m.id, m]));
  assert.equal(byId.get(1).result.protocolVersion, "2025-11-25");
  assert.equal(byId.get(2).result.tools.length, 5);
  const r = byId.get("call-3").result;
  assert.deepEqual(r.structuredContent.result.best, ["niwari"]);
  assert.equal(r.structuredContent.result.methods.niwari.tax.total, 100000);
  assert.ok(r.content[0].text.includes(DISCLAIMER));
  assert.equal(byId.get(4).result.resultType, "complete");
  assert.ok(err.includes("[jp-tax-mcp]"), "ログは stderr に出る");
  assert.equal(code, 0, "stdin を閉じたら正常終了する");
  console.log("stdio e2e passed");
  console.log("all tests passed");
}).catch((e) => {
  console.error(e);
  process.exit(1);
});
