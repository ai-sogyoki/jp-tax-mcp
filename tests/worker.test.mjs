// node tests/worker.test.mjs  — Worker の fetch ハンドラを、Node.js 標準の Request/Response で検証する
import assert from "node:assert/strict";
import { handleRequest } from "../worker.mjs";

const BASE = "https://jp-tax-mcp.example.workers.dev";
const post = (body, headers) =>
  handleRequest(new Request(BASE + "/mcp", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers || {}), body: typeof body === "string" ? body : JSON.stringify(body) }));

// 説明・プライバシーポリシー
{
  const r = await handleRequest(new Request(BASE + "/privacy"));
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /プライバシーポリシー/);
  assert.match(html, /保存しません/);
}
assert.equal((await handleRequest(new Request(BASE + "/nope"))).status, 404);
assert.equal((await handleRequest(new Request(BASE + "/mcp"))).status, 405); // GET は不可

// initialize 方式
{
  const r = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.result.protocolVersion, "2025-06-18");
  assert.equal(j.result.serverInfo.name, "jp-tax-mcp");
}
// 通知は 202・本文なし
{
  const r = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(r.status, 202);
  assert.equal(await r.text(), "");
}
// ツール一覧と呼び出し(源泉徴収の逆算: 手取り10万円 → 報酬 100,210円)
{
  const list = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })).json();
  assert.equal(list.result.tools.length, 5);
  const call = await (await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "withholding_tax", arguments: { amount: 100000, mode: "reverse" } } })).json();
  assert.equal(call.result.structuredContent.result.reward, 100210);
  assert.match(call.result.content[0].text, /100,210円/);
}
// 2026-07-28 方式(_meta で版を渡す)
{
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const r = await post({ jsonrpc: "2.0", id: 4, method: "server/discover", params: { _meta: meta } }, { "MCP-Protocol-Version": "2026-07-28" });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(j.result.supportedVersions.includes("2026-07-28"));
}
// エラー系
assert.equal((await post("{not json")).status, 400);
assert.equal((await post([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status, 400); // バッチは不可
assert.equal((await post({ jsonrpc: "2.0", id: 5, method: "ping" }, { "MCP-Protocol-Version": "1999-01-01" })).status, 400);
assert.equal((await post({ jsonrpc: "2.0", id: 6, method: "ping" }, { Origin: "https://evil.example" })).status, 403);
assert.equal((await post({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} }, { Origin: "https://claude.ai" })).status, 200);
{
  const j = await (await post({ jsonrpc: "2.0", id: 8, method: "no/such" })).json();
  assert.equal(j.error.code, -32601);
}

console.log("worker tests passed");
