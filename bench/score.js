#!/usr/bin/env node
// jp-tax-bench の採点。run.js の結果(JSONL)を読み、分野ごとの正答率を表で出す。
//
//   node bench/score.js bench/results/xxx.jsonl [--questions bench/questions.jsonl] [--json] [--wrong]
//
// 結果ファイルの各行に必要なのは { "id": "W-001", "response_text": "...答え: 12345" } だけなので、
// run.js を使わずに(手作業や別のツールで)集めた回答も採点できる。
"use strict";

const path = require("node:path");
const { readJsonl, judge } = require("./lib.js");
const { CATEGORIES } = require("./generate.js");

function score(questions, results) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const rows = {};
  CATEGORIES.forEach((c) => { rows[c.key] = { label: c.label, n: 0, exact: 0, within1: 0, unparsed: 0, errors: 0 }; });
  const wrong = [];
  const seen = new Set();
  // run.js はエラーになった問題を再実行で追記する。同じ id はエラーでない最後の回答を採る
  const latest = new Map();
  for (const r of results) {
    const prev = latest.get(r.id);
    if (prev && !prev.error && !r.error) throw new Error("同じ id の回答が2つあります: " + r.id);
    if (!prev || prev.error) latest.set(r.id, r);
  }
  for (const r of latest.values()) {
    const q = byId.get(r.id);
    if (!q) throw new Error("問題にない id: " + r.id);
    seen.add(r.id);
    const row = rows[q.category];
    row.n++;
    if (r.error) { row.errors++; row.unparsed++; wrong.push({ id: q.id, expected: q.answer, got: null, note: "error: " + r.error }); continue; }
    const j = judge(q, r.response_text);
    if (j.exact) row.exact++;
    if (j.within1) row.within1++;
    if (j.unparsed) row.unparsed++;
    if (!j.exact) wrong.push({ id: q.id, expected: q.answer, got: j.parsed });
  }
  const total = { label: "合計", n: 0, exact: 0, within1: 0, unparsed: 0, errors: 0 };
  Object.values(rows).forEach((r) => { for (const k of ["n", "exact", "within1", "unparsed", "errors"]) total[k] += r[k]; });
  return { rows: rows, total: total, missing: questions.length - seen.size, wrong: wrong };
}

const pct = (a, n) => (n ? ((a * 100) / n).toFixed(1) + "%" : "—");

function table(s) {
  const lines = ["| 分野 | 問題数 | 完全一致 | 1円以内 | 答えを読み取れない |", "|---|---:|---:|---:|---:|"];
  for (const r of Object.values(s.rows).concat([s.total])) {
    if (!r.n && r !== s.total) continue;
    lines.push(`| ${r.label} | ${r.n} | ${r.exact}(${pct(r.exact, r.n)}) | ${r.within1}(${pct(r.within1, r.n)}) | ${r.unparsed} |`);
  }
  return lines.join("\n");
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
  const file = argv.find((a, i) => !a.startsWith("--") && (i === 0 || !["--questions"].includes(argv[i - 1])));
  if (!file) {
    console.error("使い方: node bench/score.js <結果.jsonl> [--questions bench/questions.jsonl] [--json] [--wrong]");
    process.exit(2);
  }
  const questions = readJsonl(opt("--questions", path.join(__dirname, "questions.jsonl")));
  const s = score(questions, readJsonl(file));
  if (argv.includes("--json")) {
    console.log(JSON.stringify(s, null, 2));
  } else {
    console.log(table(s));
    if (s.missing) console.log("\n未回答: " + s.missing + "問(結果ファイルにない問題は採点していません)");
    if (argv.includes("--wrong")) s.wrong.forEach((w) => console.log(`${w.id}\t正解 ${w.expected}\t回答 ${w.got}${w.note ? "\t" + w.note : ""}`));
  }
}

module.exports = { score, table };
