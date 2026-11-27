// Cloudflare Worker 版(リモート MCP / Streamable HTTP)。プロトコル処理は stdio 版と同じ src/protocol.js の handle() を使う。
//   POST /mcp      … JSON-RPC 1件を受け取り、JSON で返す(通知は 202、本文なし)。サーバーは状態を持たない
//   GET  /mcp      … 405(サーバーからのストリーム配信はしない)
//   GET  / , /privacy … 説明とプライバシーポリシー(HTML)
// 仕様: https://modelcontextprotocol.io/specification/2026-07-28/basic/transports
// 入力値は保存しない。ログにも出さない。
import protocol from "./src/protocol.js";

const { handle, SUPPORTED_VERSIONS } = protocol;

// Origin ヘッダーがある場合だけ検証する(DNS リバインディング対策)。サーバー間の接続は Origin を送らない。
const ALLOWED_ORIGINS = [/^https:\/\/([a-z0-9-]+\.)*claude\.ai$/, /^https:\/\/([a-z0-9-]+\.)*claude\.com$/, /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

function json(body, status, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, extraHeaders || {})
  });
}

function rpcError(code, message, status) {
  return json({ jsonrpc: "2.0", id: null, error: { code: code, message: message } }, status);
}

const PAGE = `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>jp-tax-mcp|日本の税計算 MCP サーバー</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 16px;line-height:1.7;color:#1b1b1b}code{background:#f2f4f8;padding:2px 4px;border-radius:4px}</style>
</head><body>
<h1>jp-tax-mcp(日本の税計算・令和8年分)</h1>
<p>Claude などの AI アシスタントから、源泉徴収(逆算)・副業の確定申告の要否・インボイス特例の比較・医療費控除・不動産所得を計算できる MCP サーバーです。
エンドポイント: <code>/mcp</code>(Streamable HTTP)。ソース: <a href="https://github.com/ai-sogyoki/jp-tax-mcp">github.com/ai-sogyoki/jp-tax-mcp</a></p>
<p>計算結果は参考値です。最終判断は国税庁の情報や税理士にご確認ください。</p>
<h2 id="privacy">プライバシーポリシー</h2>
<ul>
<li>ツールに渡された入力値(金額など)と計算結果は、<strong>保存しません</strong>。ログにも記録せず、第三者に送信しません。</li>
<li>アカウント登録・ログインはありません。Cookie も使いません。</li>
<li>このサーバーは Cloudflare Workers 上で動いています。Cloudflare は、サービス運用のためにアクセス日時や IP アドレスなどの一般的な接続情報を処理することがあります(<a href="https://www.cloudflare.com/privacypolicy/">Cloudflare のプライバシーポリシー</a>)。運営者は、利用状況の把握のためにリクエスト数などの集計値だけを見ることがあります。</li>
<li>お問い合わせ: <a href="https://github.com/ai-sogyoki/jp-tax-mcp/issues">GitHub Issues</a></li>
</ul>
<p>運営: AI創業記(<a href="https://ai-sogyoki-github-io.ai-sogyoki.workers.dev/">税金計算ツール</a>)</p>
</body></html>`;

export async function handleRequest(request) {
  const url = new URL(request.url);

  if (url.pathname === "/" || url.pathname === "/privacy") {
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    return new Response(request.method === "HEAD" ? null : PAGE, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }

  if (url.pathname !== "/mcp") return new Response("Not Found", { status: 404 });

  const origin = request.headers.get("Origin");
  if (origin && !ALLOWED_ORIGINS.some((re) => re.test(origin))) return rpcError(-32600, "Origin not allowed", 403);

  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  const headerVersion = request.headers.get("MCP-Protocol-Version");
  if (headerVersion && !SUPPORTED_VERSIONS.includes(headerVersion)) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32022, message: "Unsupported protocol version", data: { supported: SUPPORTED_VERSIONS } } }, 400);
  }

  let message;
  try {
    message = await request.json();
  } catch (e) {
    return rpcError(-32700, "Parse error", 400);
  }
  if (Array.isArray(message)) return rpcError(-32600, "Batch requests are not supported", 400);

  const response = handle(message);
  if (response === null || response === undefined) return new Response(null, { status: 202 });
  return json(response, 200);
}

export default { fetch: handleRequest };
