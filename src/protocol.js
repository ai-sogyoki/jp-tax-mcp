// MCP のプロトコル処理。トランスポート(stdio / Streamable HTTP)から独立した純粋関数 handle(message) を提供する。
//
// 対応する仕様(デュアル・エラ):
//   - modern: 2026-07-28(current)。initialize なし。各リクエストの params._meta に
//     "io.modelcontextprotocol/protocolVersion" と "io.modelcontextprotocol/clientCapabilities" を載せる。server/discover が必須。
//     https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning
//   - legacy: 2025-11-25 / 2025-06-18 / 2025-03-26 / 2024-11-05。initialize ハンドシェイクでバージョンを合意する。
//     https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle
// どちらの場合もサーバーは状態を持たない(ツールの結果はバージョンに依存しないため、合意したバージョンを覚える必要がない)。
"use strict";

const { listTools, callTool, hasTool } = require("./tools.js");
const pkg = require("../package.json");

const MODERN_VERSIONS = ["2026-07-28"];
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SUPPORTED_VERSIONS = MODERN_VERSIONS.concat(LEGACY_VERSIONS);
const LATEST_LEGACY = LEGACY_VERSIONS[0];

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CLIENT_CAPS = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER_INFO = "io.modelcontextprotocol/serverInfo";

const SERVER_INFO = { name: "jp-tax-mcp", title: "日本の税計算(令和8年分)", version: pkg.version };
const CAPABILITIES = { tools: { listChanged: false } };
const INSTRUCTIONS =
  "日本の個人の税金(主に令和8年分)を計算するツール群です。金額はすべて円の整数で渡してください。" +
  "結果は参考値で、根拠となる国税庁のページのURLを含みます。ユーザーに伝えるときは、参考値であることと出典URLを添えてください。" +
  "入力値はサーバーに保存されず、外部にも送信されません。";
const LIST_TTL_MS = 3600000; // ツール一覧はプロセスの間変わらない

const ERR = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  UNSUPPORTED_VERSION: -32022 // 2026-07-28 UnsupportedProtocolVersionError
};

function errorResponse(id, code, message, data) {
  const error = { code: code, message: message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error: error };
}

function resultResponse(id, result) {
  return { jsonrpc: "2.0", id: id, result: result };
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

// ---- 各メソッドの本体(era に依存しない部分) ----
function toolsCall(id, params) {
  if (!isPlainObject(params) || typeof params.name !== "string") {
    return { error: errorResponse(id, ERR.INVALID_PARAMS, "tools/call requires params.name (string)") };
  }
  if (!hasTool(params.name)) {
    return { error: errorResponse(id, ERR.INVALID_PARAMS, "Unknown tool: " + params.name) };
  }
  if (params.arguments !== undefined && !isPlainObject(params.arguments)) {
    return { error: errorResponse(id, ERR.INVALID_PARAMS, "tools/call params.arguments must be an object") };
  }
  return { result: callTool(params.name, params.arguments || {}) };
}

// ---- legacy(initialize ハンドシェイク)----
function handleInitialize(id, params) {
  const requested = isPlainObject(params) ? params.protocolVersion : undefined;
  if (typeof requested !== "string") {
    return errorResponse(id, ERR.INVALID_PARAMS, "initialize requires params.protocolVersion (string)", { supported: SUPPORTED_VERSIONS });
  }
  // 対応している版ならそのまま返し、そうでなければ対応する最新の legacy 版を返す(クライアントが判断する)
  const version = LEGACY_VERSIONS.includes(requested) ? requested : LATEST_LEGACY;
  return resultResponse(id, {
    protocolVersion: version,
    capabilities: CAPABILITIES,
    serverInfo: SERVER_INFO,
    instructions: INSTRUCTIONS
  });
}

function handleLegacy(id, method, params) {
  switch (method) {
    case "ping":
      return resultResponse(id, {});
    case "tools/list":
      return resultResponse(id, { tools: listTools() });
    case "tools/call": {
      const r = toolsCall(id, params);
      return r.error || resultResponse(id, r.result);
    }
    case "server/discover":
      // _meta のない server/discover は必須フィールドの欠けたリクエスト(2026-07-28 の規定で -32602)
      return errorResponse(id, ERR.INVALID_PARAMS, "Missing required _meta field: " + META_VERSION, { supported: SUPPORTED_VERSIONS });
    default:
      return errorResponse(id, ERR.METHOD_NOT_FOUND, "Method not found: " + method);
  }
}

// ---- modern(リクエストごとの _meta)----
function complete(result) {
  const meta = Object.assign({}, result._meta || {}, { [META_SERVER_INFO]: SERVER_INFO });
  return Object.assign({ resultType: "complete" }, result, { _meta: meta });
}

function handleModern(id, method, params, meta) {
  const requested = meta[META_VERSION];
  if (typeof requested !== "string" || !MODERN_VERSIONS.includes(requested)) {
    return errorResponse(id, ERR.UNSUPPORTED_VERSION, "Unsupported protocol version", {
      supported: SUPPORTED_VERSIONS,
      requested: requested
    });
  }
  if (!isPlainObject(meta[META_CLIENT_CAPS])) {
    return errorResponse(id, ERR.INVALID_PARAMS, "Missing required _meta field: " + META_CLIENT_CAPS);
  }
  switch (method) {
    case "server/discover":
      return resultResponse(id, complete({
        supportedVersions: SUPPORTED_VERSIONS,
        capabilities: CAPABILITIES,
        instructions: INSTRUCTIONS,
        ttlMs: LIST_TTL_MS,
        cacheScope: "public"
      }));
    case "ping":
      return resultResponse(id, complete({}));
    case "tools/list":
      return resultResponse(id, complete({ tools: listTools(), ttlMs: LIST_TTL_MS, cacheScope: "public" }));
    case "tools/call": {
      const r = toolsCall(id, params);
      return r.error || resultResponse(id, complete(r.result));
    }
    default:
      return errorResponse(id, ERR.METHOD_NOT_FOUND, "Method not found: " + method);
  }
}

// 1つの JSON-RPC メッセージ(パース済みのオブジェクト)を処理し、レスポンスを返す。通知など返答不要なら null。
function handle(message) {
  if (!isPlainObject(message)) {
    return errorResponse(null, ERR.INVALID_REQUEST, Array.isArray(message) ? "JSON-RPC batches are not supported" : "Invalid Request");
  }
  const id = message.id;
  const isRequest = id !== undefined;
  if (message.jsonrpc !== "2.0") return errorResponse(isRequest ? id : null, ERR.INVALID_REQUEST, "jsonrpc must be \"2.0\"");
  if (typeof message.method !== "string") {
    // クライアントからのレスポンス(このサーバーはリクエストを送らないので来ないはず)は黙って捨てる
    if ("result" in message || "error" in message) return null;
    return errorResponse(isRequest ? id : null, ERR.INVALID_REQUEST, "method must be a string");
  }
  // 通知(notifications/initialized、notifications/cancelled など)には返答しない
  if (!isRequest) return null;
  if (id === null || (typeof id !== "string" && typeof id !== "number")) {
    return errorResponse(null, ERR.INVALID_REQUEST, "id must be a string or number");
  }
  const params = message.params;
  if (params !== undefined && !isPlainObject(params)) {
    return errorResponse(id, ERR.INVALID_PARAMS, "params must be an object");
  }
  try {
    if (message.method === "initialize") return handleInitialize(id, params);
    const meta = params && isPlainObject(params._meta) ? params._meta : null;
    if (meta && meta[META_VERSION] !== undefined) return handleModern(id, message.method, params, meta);
    return handleLegacy(id, message.method, params);
  } catch (err) {
    return errorResponse(id, ERR.INTERNAL, "Internal error: " + (err && err.message ? err.message : String(err)));
  }
}

// 1行(1メッセージ)の JSON 文字列を処理する。トランスポートはこれを呼ぶだけでよい。
function handleText(text) {
  let message;
  try {
    message = JSON.parse(text);
  } catch (err) {
    return errorResponse(null, ERR.PARSE, "Parse error");
  }
  return handle(message);
}

module.exports = {
  handle,
  handleText,
  SERVER_INFO,
  MODERN_VERSIONS,
  LEGACY_VERSIONS,
  SUPPORTED_VERSIONS,
  ERR
};
