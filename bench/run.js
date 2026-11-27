#!/usr/bin/env node
// jp-tax-bench の実行。自分の API キー(またはローカルの LLM サーバー)で問題を解かせ、回答を JSONL に保存する。
// 依存パッケージなし(Node.js 18 以上の fetch)。API の利用料は実行した人の負担になる点に注意。
//
//   # Claude(Anthropic API)。ANTHROPIC_API_KEY を環境変数に入れておく
//   node bench/run.js --provider anthropic --model claude-opus-5-5
//   node bench/run.js --provider anthropic --model claude-opus-5-5 --tools     # jp-tax-mcp のツールを使わせる
//
//   # OpenAI 互換の Chat Completions API(ローカルの LLM サーバーなど)。キーは OPENAI_API_KEY(不要なら空でよい)
//   node bench/run.js --provider openai --base-url http://localhost:11434 --model <モデル名> [--tools]
//
//   # API を呼ばずにプロンプトだけ表示(手作業で解かせる場合など)
//   node bench/run.js --print-prompts
//
// オプション: --limit N / --ids W-001,F-003 / --category withholding / --out <file> / --max-tokens 16000
//             --effort low|medium|high|xhigh|max(anthropic のみ) / --max-turns 8
// 途中で止めても、同じ --out で再実行すると、保存済みの問題は飛ばして続きから解く。
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readJsonl, buildPrompt } = require("./lib.js");
const { listTools, callTool } = require("../src/tools.js");

function parseArgs(argv) {
  const o = { provider: null, model: null, tools: false, limit: 0, ids: null, category: null, out: null, maxTokens: 16000, effort: null, maxTurns: 8, baseUrl: null, questions: path.join(__dirname, "questions.jsonl"), printPrompts: false, anthropicVersion: "2023-06-01" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === "--provider") o.provider = v();
    else if (a === "--model") o.model = v();
    else if (a === "--tools") o.tools = true;
    else if (a === "--limit") o.limit = Number(v());
    else if (a === "--ids") o.ids = v().split(",");
    else if (a === "--category") o.category = v();
    else if (a === "--out") o.out = v();
    else if (a === "--max-tokens") o.maxTokens = Number(v());
    else if (a === "--effort") o.effort = v();
    else if (a === "--max-turns") o.maxTurns = Number(v());
    else if (a === "--base-url") o.baseUrl = v().replace(/\/+$/, "");
    else if (a === "--questions") o.questions = v();
    else if (a === "--anthropic-version") o.anthropicVersion = v();
    else if (a === "--print-prompts") o.printPrompts = true;
    else throw new Error("不明なオプション: " + a);
  }
  return o;
}

// ツールの結果を、モデルに返す文字列にする(説明文と JSON の両方)
function toolResultText(name, args) {
  const r = callTool(name, args);
  return { text: r.content.map((c) => c.text).join("\n"), isError: !!r.isError };
}

async function postJson(url, headers, body, fetchImpl) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, { method: "POST", headers: Object.assign({ "content-type": "application/json" }, headers), body: JSON.stringify(body) });
    if (res.ok) return res.json();
    const retryable = res.status === 429 || res.status >= 500;
    const text = await res.text();
    if (!retryable || attempt >= 3) throw new Error("HTTP " + res.status + ": " + text.slice(0, 300));
    const wait = Number(res.headers.get("retry-after")) || 2 ** attempt * 5;
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}

// ---------------------------------------------------------------- Anthropic Messages API
async function askAnthropic(o, prompt, fetchImpl) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY が設定されていません");
  const url = (o.baseUrl || "https://api.anthropic.com") + "/v1/messages";
  const headers = { "x-api-key": key, "anthropic-version": o.anthropicVersion };
  const tools = o.tools ? listTools().map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) : undefined;
  const messages = [{ role: "user", content: prompt }];
  const calls = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  for (let turn = 0; turn < o.maxTurns; turn++) {
    // temperature は送らない(現行モデルでは指定するとエラーになる)
    const body = { model: o.model, max_tokens: o.maxTokens, messages: messages };
    if (tools) body.tools = tools;
    if (o.effort) body.output_config = { effort: o.effort };
    const res = await postJson(url, headers, body, fetchImpl);
    usage.input_tokens += (res.usage && res.usage.input_tokens) || 0;
    usage.output_tokens += (res.usage && res.usage.output_tokens) || 0;
    const content = res.content || [];
    if (res.stop_reason === "tool_use") {
      // 思考ブロックなどを含めて、応答の content をそのまま会話に戻す
      messages.push({ role: "assistant", content: content });
      const results = content.filter((b) => b.type === "tool_use").map((b) => {
        calls.push({ name: b.name, arguments: b.input });
        const r = toolResultText(b.name, b.input);
        return { type: "tool_result", tool_use_id: b.id, content: r.text, is_error: r.isError };
      });
      messages.push({ role: "user", content: results });
      continue;
    }
    const text = content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    return { response_text: text, stop_reason: res.stop_reason, tool_calls: calls, usage: usage, served_model: res.model };
  }
  throw new Error("ツールの呼び出しが " + o.maxTurns + " 回を超えました");
}

// ---------------------------------------------------------------- OpenAI 互換 Chat Completions API
async function askOpenAI(o, prompt, fetchImpl) {
  if (!o.baseUrl) throw new Error("--provider openai には --base-url が必要です(例: http://localhost:11434)");
  const url = o.baseUrl + "/v1/chat/completions";
  const headers = process.env.OPENAI_API_KEY ? { authorization: "Bearer " + process.env.OPENAI_API_KEY } : {};
  const tools = o.tools ? listTools().map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) : undefined;
  const messages = [{ role: "user", content: prompt }];
  const calls = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  for (let turn = 0; turn < o.maxTurns; turn++) {
    const body = { model: o.model, max_tokens: o.maxTokens, messages: messages };
    if (tools) body.tools = tools;
    const res = await postJson(url, headers, body, fetchImpl);
    usage.input_tokens += (res.usage && res.usage.prompt_tokens) || 0;
    usage.output_tokens += (res.usage && res.usage.completion_tokens) || 0;
    const msg = res.choices[0].message;
    if (msg.tool_calls && msg.tool_calls.length) {
      messages.push(msg);
      for (const c of msg.tool_calls) {
        let args;
        try { args = JSON.parse(c.function.arguments || "{}"); } catch (e) { args = null; }
        calls.push({ name: c.function.name, arguments: args });
        const r = args ? toolResultText(c.function.name, args) : { text: "引数が JSON として読めません。", isError: true };
        messages.push({ role: "tool", tool_call_id: c.id, content: r.text });
      }
      continue;
    }
    return { response_text: msg.content || "", stop_reason: res.choices[0].finish_reason, tool_calls: calls, usage: usage, served_model: res.model };
  }
  throw new Error("ツールの呼び出しが " + o.maxTurns + " 回を超えました");
}

async function main(argv, fetchImpl) {
  const o = parseArgs(argv);
  let qs = readJsonl(o.questions);
  if (o.ids) qs = qs.filter((q) => o.ids.includes(q.id));
  if (o.category) qs = qs.filter((q) => q.category === o.category);
  if (o.limit) qs = qs.slice(0, o.limit);

  if (o.printPrompts) {
    qs.forEach((q) => console.log("### " + q.id + "\n" + buildPrompt(q) + "\n"));
    return;
  }
  if (!["anthropic", "openai"].includes(o.provider) || !o.model) throw new Error("--provider anthropic|openai と --model を指定してください");

  const date = new Date().toISOString().slice(0, 10);
  const out = o.out || path.join(__dirname, "results", [o.provider, o.model.replace(/[^\w.-]/g, "_"), o.tools ? "tools" : "notools", date].join("-") + ".jsonl");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const done = new Set(fs.existsSync(out) ? readJsonl(out).filter((r) => !r.error).map((r) => r.id) : []);
  const ask = o.provider === "anthropic" ? askAnthropic : askOpenAI;
  const todo = qs.filter((q) => !done.has(q.id));
  console.error(`${todo.length}問を解きます(保存済み ${done.size}問は飛ばします)→ ${out}`);

  for (const q of todo) {
    const started = Date.now();
    let rec;
    try {
      rec = Object.assign({ id: q.id }, await ask(o, buildPrompt(q), fetchImpl));
    } catch (e) {
      rec = { id: q.id, error: String(e && e.message ? e.message : e) };
    }
    Object.assign(rec, { provider: o.provider, model: o.model, tools: o.tools, effort: o.effort, elapsed_ms: Date.now() - started, run_at: new Date().toISOString(), bench_version: q.version });
    fs.appendFileSync(out, JSON.stringify(rec) + "\n");
    console.error(q.id + (rec.error ? " エラー: " + rec.error : " ok" + (rec.tool_calls && rec.tool_calls.length ? "(ツール " + rec.tool_calls.length + "回)" : "")));
  }
  console.error("採点: node bench/score.js " + out);
}

if (require.main === module) {
  main(process.argv.slice(2), globalThis.fetch).catch((e) => { console.error(e.message || e); process.exit(1); });
}

module.exports = { main, parseArgs, askAnthropic, askOpenAI };
