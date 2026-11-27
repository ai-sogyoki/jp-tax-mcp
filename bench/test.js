// node bench/test.js
// 1. 公開している questions.jsonl が、生成器(シード 2026)の出力と一致する
// 2. 各問の正解を、エンジンを使わずに国税庁の式から計算し直して一致を確かめる(独立検算)
// 3. 回答の読み取り(答え: の行)と採点
// 4. run.js の API 呼び出しとツールの往復(偽の fetch で確認。実際の API は呼ばない)
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { generate, CATEGORIES, PER_CATEGORY, DEFAULT_SEED } = require("./generate.js");
const { readJsonl, judge, parseNumber, parseChoice, answerLine, buildPrompt } = require("./lib.js");
const { score } = require("./score.js");
const run = require("./run.js");

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; } catch (e) { console.error("FAIL: " + name); throw e; }
}

// ---------------------------------------------------------------- 1. 公開ファイルと生成器
const published = readJsonl(path.join(__dirname, "questions.jsonl"));
test("questions.jsonl は generate(2026) と一致", () => assert.deepEqual(published, generate(DEFAULT_SEED)));
test("120問・id が一意・分野ごとに24問", () => {
  assert.equal(published.length, CATEGORIES.length * PER_CATEGORY);
  assert.equal(new Set(published.map((q) => q.id)).size, published.length);
  for (const c of CATEGORIES) assert.equal(published.filter((q) => q.category === c.key).length, PER_CATEGORY);
});
test("正解の型と選択肢", () => {
  for (const q of published) {
    if (q.answer_type === "choice") assert.ok(q.choices.includes(q.answer), q.id);
    else assert.ok(Number.isInteger(q.answer) && q.answer >= 0, q.id + " " + q.answer);
    assert.ok(q.sources.length && q.sources.every((u) => /^https:\/\/www\.(keisan\.)?nta\.go\.jp\//.test(u)), q.id);
    assert.ok(!/英検|頻出/.test(q.question));
  }
});
test("別のシードでは数値が変わる", () => {
  const other = generate(7);
  assert.equal(other.length, published.length);
  assert.ok(other.filter((q, i) => q.question !== published[i].question).length > 100);
});

// ---------------------------------------------------------------- 2. 独立検算
// 問題文から数値を取り出す(問題文に書いた数字だけで解けることの確認も兼ねる)
const nums = (s) => (s.match(/[\d,]+(?=円)/g) || []).map((x) => Number(x.replace(/,/g, "")));
const floor = Math.floor;

// 源泉徴収: 100万円以下 10.21%、超える部分 20.42%(= 全体×20.42% − 102,100円)
const gensen = (b) => (b <= 1000000 ? floor((b * 1021) / 10000) : floor((b * 2042) / 10000) - 102100);
const net = (r) => r + floor(r / 10) - gensen(r);

// 消費税: 課税標準は1,000円未満切捨て、国税 7.8% / 6.24%、納付税額は100円未満切捨て、地方消費税は 22/78 を100円未満切捨て
const kokuzei = (std, red) => floor((floor(std / 1000) * 1000 * 78) / 1000) + floor((floor(red / 1000) * 1000 * 624) / 10000);
const payable = (net) => { const n = floor(net / 100) * 100; return n + floor((n * 22) / 78 / 100) * 100; };

// 定額法の償却率(耐用年数 → 償却率×1000)は構造ごとの法定耐用年数の分だけ書く
const LIFE = { 木造: 22, 木骨モルタル造: 20, 鉄筋コンクリート造: 47, れんが造: 38, "金属造(骨格材の肉厚4mm超)": 34, "金属造(骨格材の肉厚3mm超4mm以下)": 27, "金属造(骨格材の肉厚3mm以下)": 19 };
const RATE = { 22: 46, 20: 50, 47: 22, 38: 27, 34: 30, 27: 38, 19: 53 };
const structureOf = (s) => Object.keys(LIFE).sort((a, b) => b.length - a.length).find((k) => s.includes("の" + k + "の"));

const check = {
  W1: (q) => gensen(nums(q.question)[0]),
  W2: (q) => gensen(nums(q.question)[0]),
  W3: (q) => net(nums(q.question)[0]),
  W4: (q) => { const r = nums(q.question)[0]; return gensen(r + floor(r / 10)); },
  W5: (q) => { const t = nums(q.question)[0]; let r = q.answer; assert.ok(net(r) >= t && net(r - 1) < t, q.id); return r; },
  F1: (q) => { const [rev, exp] = nums(q.question); return rev - exp > 200000 ? "必要" : "不要"; },
  F2: (q) => { const [rev, exp] = nums(q.question); return rev - exp > 0 ? "必要" : "不要"; },
  F3: (q) => { const [rev, exp] = nums(q.question); return rev - exp > 0 ? "含める" : "含めなくてよい"; },
  F4: (q) => (nums(q.question)[0] > 200000 ? "必要" : "不要"),
  I1: (q) => { const [std, red = 0] = nums(q.question); const out = kokuzei(std, red); return payable(out - floor((out * 80) / 100)); },
  I2: (q) => { const [std, red = 0] = nums(q.question); const out = kokuzei(std, red); return payable(out - floor((out * 70) / 100)); },
  I3: (q) => { const biz = Number(/第(\d)種/.exec(q.question)[1]); const out = kokuzei(nums(q.question)[0], 0); return payable(out - floor((out * [90, 80, 70, 60, 50, 40][biz - 1]) / 100)); },
  I4: (q) => (/令和8年分/.test(q.question) ? "2割特例" : "3割特例"),
  I5: (q) => {
    const [std, purch] = nums(q.question);
    const year = Number(/令和(\d+)年分/.exec(q.question)[1]);
    const biz = Number(/第(\d)種/.exec(q.question)[1]);
    const out = kokuzei(std, 0);
    const cand = {
      本則課税: payable(out - floor((purch * 78) / 1000)),
      簡易課税: payable(out - floor((out * [90, 80, 70, 60, 50, 40][biz - 1]) / 100))
    };
    if (year === 8) cand["2割特例"] = payable(out - floor((out * 80) / 100));
    else cand["3割特例"] = payable(out - floor((out * 70) / 100));
    const min = Math.min(...Object.values(cand));
    const best = Object.keys(cand).filter((k) => cand[k] === min);
    assert.equal(best.length, 1, q.id);
    return best[0];
  },
  M1: (q) => { const [paid, reimb, total] = nums(q.question); assert.ok(total >= 2000000); return Math.min(2000000, Math.max(0, paid - reimb - 100000)); },
  M2: (q) => { const [paid, total] = nums(q.question); assert.ok(total < 2000000); return Math.max(0, paid - floor((total * 5) / 100)); },
  M3: (q) => Math.min(88000, Math.max(0, nums(q.question)[0] - 12000)),
  M4: (q) => {
    const [total, paid, self] = nums(q.question);
    const med = Math.max(0, paid - (total >= 2000000 ? 100000 : floor((total * 5) / 100)));
    const sm = Math.min(88000, Math.max(0, self - 12000));
    return med > sm ? "通常の医療費控除" : "セルフメディケーション税制";
  },
  R1: (q) => {
    const month = Number(/令和8年(\d+)月/.exec(q.question)[1]);
    const life = LIFE[structureOf(q.question)];
    return Math.ceil((nums(q.question)[0] * RATE[life] * (13 - month)) / 12000);
  },
  R2: (q) => {
    const legal = LIFE[structureOf(q.question)];
    const m = /築(\d+)年(?:(\d+)か月)?/.exec(q.question);
    const elapsed = Number(m[1]) + (m[2] ? Number(m[2]) : 0) / 12;
    const life = elapsed >= legal ? floor(legal * 0.2) : floor(legal - elapsed + elapsed * 0.2 + 1e-9);
    return Math.max(2, life);
  },
  R3: (q) => { const [rev, ...exp] = nums(q.question); const before = rev - exp.reduce((a, b) => a + b, 0); return before - Math.min(100000, Math.max(0, before)); },
  R4: (q) => {
    const n = nums(q.question); // 収入, 固定資産税, 管理費, 修繕費, 減価償却費, 利子, うち土地
    const loss = n[1] + n[2] + n[3] + n[4] + n[5] - n[0];
    assert.ok(loss > 0, q.id);
    return loss - Math.min(loss, n[6]);
  }
};
test("全120問の正解を独立に検算", () => {
  for (const q of published) {
    const fn = check[q.template];
    assert.ok(fn, "検算がない型: " + q.template);
    assert.equal(fn(q), q.answer, q.id + " " + q.question);
  }
});
test("国税庁 No.2795 の計算例(報酬150万円 → 204,200円)と一致", () => {
  const { callTool } = require("../src/tools.js");
  assert.equal(callTool("withholding_tax", { amount: 1500000 }).structuredContent.result.tax, 204200);
  assert.equal(gensen(1500000), 204200);
});
test("境目の問題を含む(100万円超・5%足切り・3割特例・20万円以下の住民税)", () => {
  for (const k of ["W2", "W5", "M2", "I2", "I4", "F2", "R2", "R4"]) assert.ok(published.some((q) => q.template === k), k);
  assert.ok(published.some((q) => q.template === "I4" && q.answer === "3割特例"));
  assert.ok(published.some((q) => q.template === "F1" && q.answer === "不要") && published.some((q) => q.template === "F1" && q.answer === "必要"));
});

// ---------------------------------------------------------------- 3. 回答の読み取りと採点
test("答え: の行の読み取り", () => {
  assert.equal(answerLine("計算すると…\n答え: 12,345円"), "12,345円");
  assert.equal(answerLine("答え：1\n見直し\n**答え: 47,052円**"), "47,052円");
  assert.equal(answerLine("答えは 5 円です"), null);
  assert.equal(parseNumber("１２,３４５円"), 12345);
  assert.equal(parseNumber("△50,000円"), -50000);
  assert.equal(parseNumber("約 7 年"), 7);
  assert.equal(parseNumber("わかりません"), null);
  assert.equal(parseChoice("「不要」", ["必要", "不要"]), "不要");
  assert.equal(parseChoice("必要です。", ["必要", "不要"]), "必要");
  assert.equal(parseChoice("含めなくてよい", ["含める", "含めなくてよい"]), "含めなくてよい");
  assert.equal(parseChoice("必要か不要か不明", ["必要", "不要"]), null);
});
test("judge: 完全一致と1円以内", () => {
  const q = published.find((x) => x.answer_type === "yen");
  assert.deepEqual(judge(q, "答え: " + q.answer), { parsed: q.answer, exact: true, within1: true, unparsed: false });
  assert.equal(judge(q, "答え: " + (q.answer + 1)).within1, true);
  assert.equal(judge(q, "答え: " + (q.answer + 1)).exact, false);
  assert.equal(judge(q, "答え: " + (q.answer + 2)).within1, false);
  assert.equal(judge(q, "なし").unparsed, true);
});
test("score: 分野ごとの集計と、エラーの再実行", () => {
  const results = published.map((q) => ({ id: q.id, response_text: "答え: " + q.answer }));
  results[0] = { id: results[0].id, response_text: "答え: 0" };
  results.push({ id: published[1].id, error: "HTTP 529" }); // 先に成功した問題のエラーは無視
  const s = score(published, results);
  assert.equal(s.total.n, 120);
  assert.equal(s.total.exact, 119);
  assert.equal(s.rows.withholding.exact, 23);
  assert.equal(s.missing, 0);
  assert.throws(() => score(published, [{ id: "W-001", response_text: "" }, { id: "W-001", response_text: "" }]));
});
test("プロンプトはツールの有無で変わらず、答え方の指示を含む", () => {
  const q = published.find((x) => x.answer_type === "choice");
  assert.ok(buildPrompt(q).includes("「" + q.choices[0] + "」"));
  assert.ok(buildPrompt(published[0]).endsWith("(例: 答え: 12345)。"));
});

// ---------------------------------------------------------------- 4. run.js(偽の fetch)
async function runTests() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jp-tax-bench-"));
  const q = published[0]; // W-001(源泉徴収)
  const json = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { "content-type": "application/json" } });

  // Anthropic: 1回目はツールを呼び、2回目に答える
  process.env.ANTHROPIC_API_KEY = "test-key";
  const seen = [];
  const fakeAnthropic = async (url, init) => {
    const body = JSON.parse(init.body);
    seen.push({ url, headers: init.headers, body });
    if (seen.length === 1) {
      return json({ model: body.model, stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "tool_use", id: "tu_1", name: q.tool.name, input: q.tool.arguments }] });
    }
    const last = body.messages[body.messages.length - 1];
    assert.equal(last.content[0].type, "tool_result");
    assert.ok(last.content[0].content.includes(q.answer.toLocaleString("ja-JP") + "円"), "ツールの結果に正解が入る");
    return json({ model: body.model, stop_reason: "end_turn", usage: { input_tokens: 20, output_tokens: 8 }, content: [{ type: "text", text: "答え: " + q.answer }] });
  };
  const out1 = path.join(tmp, "a.jsonl");
  await run.main(["--provider", "anthropic", "--model", "claude-opus-5-5", "--tools", "--ids", q.id, "--out", out1], fakeAnthropic);
  assert.equal(seen[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen[0].headers["x-api-key"], "test-key");
  assert.equal(seen[0].headers["anthropic-version"], "2023-06-01");
  assert.ok(!("temperature" in seen[0].body));
  assert.equal(seen[0].body.tools.length, 5);
  assert.ok(seen[0].body.tools.every((t) => t.input_schema && t.name && t.description));
  assert.equal(seen[1].body.messages[1].content[0].type, "thinking", "思考ブロックも会話に戻す");
  const rec = readJsonl(out1)[0];
  assert.equal(rec.tool_calls.length, 1);
  assert.deepEqual(rec.usage, { input_tokens: 30, output_tokens: 13 });
  assert.equal(score(published, readJsonl(out1)).total.exact, 1);

  // 再実行すると保存済みの問題は飛ばす
  seen.length = 0;
  await run.main(["--provider", "anthropic", "--model", "claude-opus-5-5", "--tools", "--ids", q.id, "--out", out1], fakeAnthropic);
  assert.equal(seen.length, 0);

  // ツールなしでは tools を送らない。HTTP エラーは記録して続ける
  const out2 = path.join(tmp, "b.jsonl");
  await run.main(["--provider", "anthropic", "--model", "m", "--ids", q.id + "," + published[1].id, "--out", out2, "--effort", "low"], async (url, init) => {
    const body = JSON.parse(init.body);
    assert.ok(!("tools" in body));
    assert.deepEqual(body.output_config, { effort: "low" });
    if (body.messages[0].content.includes(published[1].question)) return new Response("bad", { status: 400 });
    return json({ model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "答え: 1" }] });
  });
  const recs = readJsonl(out2);
  assert.equal(recs.length, 2);
  assert.ok(recs[1].error.startsWith("HTTP 400"));

  // OpenAI 互換: tool_calls の往復
  delete process.env.OPENAI_API_KEY;
  let n = 0;
  const out3 = path.join(tmp, "c.jsonl");
  await run.main(["--provider", "openai", "--base-url", "http://localhost:9/", "--model", "local", "--tools", "--ids", q.id, "--out", out3], async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(url, "http://localhost:9/v1/chat/completions");
    assert.ok(!("authorization" in init.headers));
    if (++n === 1) {
      assert.equal(body.tools[0].type, "function");
      return json({ model: "local", choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: q.tool.name, arguments: JSON.stringify(q.tool.arguments) } }] } }] });
    }
    assert.equal(body.messages[2].role, "tool");
    return json({ model: "local", choices: [{ finish_reason: "stop", message: { role: "assistant", content: "答え: " + q.answer } }] });
  });
  assert.equal(score(published, readJsonl(out3)).total.exact, 1);
  fs.rmSync(tmp, { recursive: true, force: true });
  passed++;
}

runTests().then(() => {
  console.log("bench: all " + passed + " tests passed (" + published.length + " questions)");
}).catch((e) => { console.error(e); process.exit(1); });
