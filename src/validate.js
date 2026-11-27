// tools.js の inputSchema で使う範囲だけを扱う、最小限の JSON Schema 検証。
// 対応: type(object/integer/number/boolean/string)、properties、required、additionalProperties: false、
//       enum、minimum、maximum。任意の引数の null は省略と同じに扱う。
//       エラーは LLM が直して再試行できるよう日本語で返す。
"use strict";

function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

const TYPE_LABEL = {
  object: "オブジェクト",
  integer: "整数",
  number: "数値",
  boolean: "真偽値(true / false)",
  string: "文字列",
  null: "null",
  array: "配列"
};

function matchesType(v, type) {
  const t = typeOf(v);
  if (type === "number") return t === "number" || t === "integer";
  return t === type;
}

// errors に日本語のメッセージを積む。path は "building.cost" のような表記
function check(value, schema, path, errors) {
  const label = path || "引数";
  if (schema.type && !matchesType(value, schema.type)) {
    let msg = label + " は" + TYPE_LABEL[schema.type] + "で指定してください(受け取った値: " + JSON.stringify(value) + ")。";
    if (schema.type === "integer" && typeof value === "string" && /^[\d,]+$/.test(value)) {
      msg += "金額はカンマや「円」を付けず、数値(例: 1000000)で渡してください。";
    }
    if (schema.type === "integer" && typeOf(value) === "number") msg += "金額は1円単位の整数で渡してください。";
    errors.push(msg);
    return;
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(label + " は次のいずれかで指定してください: " + schema.enum.map((e) => JSON.stringify(e)).join(", ") + "(受け取った値: " + JSON.stringify(value) + ")。");
    return;
  }
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) errors.push(label + " は " + schema.minimum + " 以上で指定してください。");
    if (schema.maximum != null && value > schema.maximum) errors.push(label + " は " + schema.maximum + " 以下で指定してください。");
  }
  if (schema.type === "object") {
    const props = schema.properties || {};
    const required = schema.required || [];
    for (const key of required) {
      if (value[key] == null) errors.push((path ? path + "." : "") + key + " は必須です。" + (props[key] && props[key].description ? "(" + props[key].description + ")" : ""));
    }
    for (const key of Object.keys(value)) {
      const sub = props[key];
      const subPath = (path ? path + "." : "") + key;
      if (!sub) {
        if (schema.additionalProperties === false) {
          errors.push(subPath + " は使えない引数です。使える引数: " + Object.keys(props).join(", ") + "。");
        }
        continue;
      }
      // 任意の引数の null は「省略」と同じに扱う(LLM は未指定の引数に null を入れることがある)
      if (value[key] == null) continue;
      check(value[key], sub, subPath, errors);
    }
  }
}

function validate(value, schema) {
  const errors = [];
  check(value, schema, "", errors);
  return errors;
}

module.exports = { validate };
