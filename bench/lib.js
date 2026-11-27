// jp-tax-bench の共通部分: 問題の読み込み、プロンプトの作り方、回答からの答えの取り出し、採点。
"use strict";

const fs = require("node:fs");

function readJsonl(file) {
  return fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l); } catch (e) { throw new Error(file + " の " + (i + 1) + " 行目が JSON ではありません"); }
  });
}

const FORMAT = {
  yen: "最後の行に「答え: 」に続けて、金額を円単位の整数で書いてください(例: 答え: 12345)。",
  years: "最後の行に「答え: 」に続けて、年数を整数で書いてください(例: 答え: 7)。"
};

// 条件(ツールあり・なし)にかかわらず同じ文面にする。違いは API に渡すツールの有無だけ。
function buildPrompt(q) {
  const format = q.answer_type === "choice"
    ? "最後の行に「答え: 」に続けて、次の選択肢から1つだけをそのまま書いてください: " + q.choices.map((c) => "「" + c + "」").join("")
    : FORMAT[q.answer_type];
  return "次の問題に、日本の税法(令和8年分。問題文に別の年分があればその年分)に基づいて答えてください。\n\n" + q.question + "\n\n" + format;
}

// 回答の本文から「答え:」の行を探す(最後に出てきたもの)。なければ null。
function answerLine(text) {
  if (typeof text !== "string") return null;
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /答え\s*[:：]\s*(.*)$/.exec(lines[i]);
    if (m) return m[1].replace(/[*_`]/g, "").trim();
  }
  return null;
}

// 数値の答え。カンマ・全角数字・「円」「年」・マイナス記号(−、△、▲)に対応する。
function parseNumber(s) {
  if (s == null) return null;
  const t = s.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)).replace(/[,，、\s]/g, "");
  const m = /([-−△▲]?)(\d+)/.exec(t);
  if (!m) return null;
  const n = Number(m[2]);
  return m[1] ? -n : n;
}

// 選択肢の答え。完全一致を優先し、なければ「ちょうど1つの選択肢を含む」場合だけ採る。
function parseChoice(s, choices) {
  if (s == null) return null;
  const t = s.replace(/[「」『』"'。.\s]/g, "");
  if (choices.indexOf(t) >= 0) return t;
  const hits = choices.filter((c) => t.indexOf(c) >= 0);
  return hits.length === 1 ? hits[0] : null;
}

// 1問の採点。exact: 完全一致、within1: 1円以内(金額の問題だけ。それ以外は exact と同じ)
function judge(q, text) {
  const line = answerLine(text);
  if (q.answer_type === "choice") {
    const got = parseChoice(line, q.choices);
    const ok = got === q.answer;
    return { parsed: got, exact: ok, within1: ok, unparsed: got === null };
  }
  const got = parseNumber(line);
  if (got === null) return { parsed: null, exact: false, within1: false, unparsed: true };
  const exact = got === q.answer;
  return { parsed: got, exact: exact, within1: q.answer_type === "yen" ? Math.abs(got - q.answer) <= 1 : exact, unparsed: false };
}

module.exports = { readJsonl, buildPrompt, answerLine, parseNumber, parseChoice, judge };
