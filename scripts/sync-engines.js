#!/usr/bin/env node
// ツールサイトの計算モジュール(assets/*.js)を engines/ にコピーする。
// サイト側の計算を直したら、必ずこれを実行してから npm test を通すこと。
//
//   node scripts/sync-engines.js            コピーして engines/manifest.json を更新
//   node scripts/sync-engines.js --check    コピーせず、サイト側と差分があれば exit 1
//   node scripts/sync-engines.js <assetsDir> コピー元を指定(既定: ../../sites/ai-sogyoki.github.io/assets)
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILES = ["withholding.js", "fukugyo.js", "invoice.js", "iryohi.js", "fudosan.js"];
const ROOT = path.resolve(__dirname, "..");
const DEST = path.join(ROOT, "engines");

const args = process.argv.slice(2);
const check = args.includes("--check");
const srcArg = args.find((a) => !a.startsWith("--"));
const SRC = srcArg
  ? path.resolve(srcArg)
  : path.resolve(ROOT, "..", "..", "sites", "ai-sogyoki.github.io", "assets");

// 改行コード(CRLF/LF)の違いでハッシュが変わらないよう、LF にそろえてから計算する
const sha256 = (buf) => crypto.createHash("sha256").update(buf.toString("utf8").replace(/\r\n/g, "\n")).digest("hex");

if (!fs.existsSync(SRC)) {
  console.error("コピー元が見つかりません: " + SRC);
  process.exit(1);
}

let drift = 0;
const manifest = { source: "ai-sogyoki.github.io/assets", syncedAt: new Date().toISOString(), files: {} };
fs.mkdirSync(DEST, { recursive: true });

for (const name of FILES) {
  const from = path.join(SRC, name);
  const to = path.join(DEST, name);
  if (!fs.existsSync(from)) {
    console.error("見つかりません: " + from);
    process.exit(1);
  }
  const buf = fs.readFileSync(from);
  const same = fs.existsSync(to) && sha256(fs.readFileSync(to)) === sha256(buf);
  if (check) {
    if (!same) {
      drift++;
      console.error("差分あり: " + name);
    }
    continue;
  }
  fs.writeFileSync(to, buf);
  manifest.files[name] = { sha256: sha256(buf), bytes: buf.length };
  console.error((same ? "変更なし: " : "更新: ") + name);
}

if (check) {
  if (drift) {
    console.error(drift + " 個のファイルがサイトと異なります。node scripts/sync-engines.js を実行してください。");
    process.exit(1);
  }
  console.error("engines/ はサイトと一致しています。");
} else {
  fs.writeFileSync(path.join(DEST, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.error("engines/manifest.json を更新しました。");
}
