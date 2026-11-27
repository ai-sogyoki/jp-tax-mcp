#!/usr/bin/env node
// jp-tax-mcp の stdio エントリポイント。
// stdin から改行区切りの JSON-RPC 2.0 メッセージを読み、レスポンスを stdout に1行ずつ書く。
// ログは stderr にだけ出す(stdout には MCP のメッセージ以外を書かない)。入力値はログにも残さない。
"use strict";

const readline = require("node:readline");
const { handleText, SERVER_INFO } = require("./src/protocol.js");

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });

rl.on("line", (line) => {
  const text = line.trim();
  if (!text) return;
  const response = handleText(text);
  if (response) send(response);
});

// stdin が閉じられたら終了する(仕様上の正規の終了方法)
rl.on("close", () => process.exit(0));

process.on("uncaughtException", (err) => {
  process.stderr.write("[jp-tax-mcp] uncaught error: " + (err && err.stack ? err.stack : String(err)) + "\n");
});

process.stderr.write("[jp-tax-mcp] " + SERVER_INFO.version + " started (stdio)\n");
