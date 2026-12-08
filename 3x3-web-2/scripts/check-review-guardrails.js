#!/usr/bin/env node
/**
 * レビュー漏れ再発防止のための静的ガードレールチェッカー
 *
 * docs/code-review-b755b38-2026-09-27.md で指摘された以下のパターンを静的に走査・警告します：
 * 1. [F1] Rust側で検証・エラー返却に #[cfg(debug_assertions)] / debug_assert! が使われている
 * 2. [F3] Web側で file.size の事前チェックを行わずにファイル全文を読み込んでいる
 * 3. [F4] location.pathname の正規化で index.html が考慮されていない
 * 4. [F5] Service Worker の cache.put で許可リスト（正規化キー）以外が保存キーになっている
 * 5. [F6] Three.js のジオメトリ・マテリアル・テクスチャを生成するのに dispose() が無い
 * 6. [F7] スクリプトが成果物の存在チェックだけでビルドを省略している
 * 7. [F8] 解法妥当性の独立二重検証ゲート（Rust/TS 出口検証・同根/WASM 非依存）
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const args = process.argv.slice(2);
const warnOnly = args.includes("--warn-only");
const strictMissing = args.includes("--strict-missing");
const dirArg = args.find((a) => !a.startsWith("--"));
const rootDir = dirArg
  ? path.resolve(process.cwd(), dirArg)
  : path.resolve(__dirname, "..");
const requireCoreFiles = !dirArg || strictMissing;

let hasErrors = false;
let hasWarnings = false;

function reportError(rule, file, line, message) {
  if (warnOnly) {
    reportWarning(rule, file, line, message);
    return;
  }
  console.error(`❌ [ERROR][${rule}] ${file}:${line} - ${message}`);
  hasErrors = true;
}

function reportWarning(rule, file, line, message) {
  console.warn(`⚠️  [WARN][${rule}] ${file}:${line} - ${message}`);
  hasWarnings = true;
}

function getFilesRecursively(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  let files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files = files.concat(getFilesRecursively(fullPath, ext));
    } else if (entry.name.endsWith(ext)) {
      files.push(fullPath);
    }
  }
  return files;
}

// 文字列中の位置 index を 1 始まりの行番号に変換する
function lineOf(content, index) {
  return content.slice(0, index).split("\n").length;
}

// リテラル（文字列・Rust raw文字列・文字リテラル）またはコメントの終端次の位置を返す（該当しなければ i）
function skipNonCode(content, i, isRust = false) {
  const ch = content[i];
  if (ch === "/" && content[i + 1] === "/") {
    if (i === 0 || content[i - 1] !== ":") {
      let j = i + 2;
      while (j < content.length && content[j] !== "\n") j++;
      return j;
    }
  }
  if (ch === "/" && content[i + 1] === "*") {
    let j = i + 2;
    let depth = 1;
    while (j < content.length && depth > 0) {
      if (isRust && content[j] === "/" && content[j + 1] === "*") {
        depth++;
        j += 2;
      } else if (content[j] === "*" && content[j + 1] === "/") {
        depth--;
        j += 2;
      } else {
        j++;
      }
    }
    return j;
  }
  if (isRust && (ch === "r" || (ch === "b" && content[i + 1] === "r"))) {
    const prev = i > 0 ? content[i - 1] : "";
    if (!/[A-Za-z0-9_]/.test(prev)) {
      let j = ch === "b" ? i + 2 : i + 1;
      let hashes = 0;
      while (content[j] === "#") {
        hashes++;
        j++;
      }
      if (content[j] === '"') {
        j++;
        while (j < content.length) {
          if (content[j] === '"') {
            let h = 0;
            while (h < hashes && content[j + 1 + h] === "#") h++;
            if (h === hashes) return j + 1 + hashes;
          }
          j++;
        }
        return content.length;
      }
    }
  }
  if (ch === '"') {
    let j = i + 1;
    while (j < content.length) {
      if (content[j] === "\\") {
        j += 2;
      } else if (content[j] === '"') {
        return j + 1;
      } else {
        j++;
      }
    }
    return content.length;
  }
  if (!isRust && (ch === "'" || ch === "`")) {
    let j = i + 1;
    while (j < content.length) {
      if (content[j] === "\\") {
        j += 2;
      } else if (content[j] === ch) {
        return j + 1;
      } else {
        j++;
      }
    }
    return content.length;
  }
  if (isRust && ch === "'") {
    // Rust ライフタイム ('a, 'static) を文字リテラルと誤認しないよう厳密一致のみスキップ
    const sub = content.slice(i, i + 16);
    const charMatch =
      /^'(?:[^'\\\n\r]|\\(?:.|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F]+\}))'/.exec(sub);
    if (charMatch) {
      return i + charMatch[0].length;
    }
  }
  return i;
}

// 行番号を保ったまま // および /* */ コメントを空白に置き換える
function maskComments(content, isRust = false) {
  let out = "";
  let i = 0;
  while (i < content.length) {
    const ch = content[i];
    if (
      (ch === "/" &&
        content[i + 1] === "/" &&
        (i === 0 || content[i - 1] !== ":")) ||
      (ch === "/" && content[i + 1] === "*")
    ) {
      const end = skipNonCode(content, i, isRust);
      out += content.slice(i, end).replace(/[^\n]/g, " ");
      i = end;
      continue;
    }
    const next = skipNonCode(content, i, isRust);
    if (next > i) {
      out += content.slice(i, next);
      i = next;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function stripShellComments(content) {
  return content.replace(/(^|\s)#[^\n]*/g, (m, prefix) =>
    prefix.padEnd(m.length, " "),
  );
}

// openIndex の開き括弧に対応する閉じ括弧の位置を返す（見つからなければ -1）
function findMatching(content, openIndex, isRust = false) {
  const pairs = { "(": ")", "{": "}", "[": "]" };
  const stack = [];
  for (let i = openIndex; i < content.length;) {
    const next = skipNonCode(content, i, isRust);
    if (next > i) {
      i = next;
      continue;
    }
    const ch = content[i];
    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (ch === ")" || ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i;
    }
    i++;
  }
  return -1;
}

// from 以降の 1 文（深さ 0 の ; まで）または 1 ブロック（深さ 0 に戻る } まで）を返す
function extractStatement(content, from, isRust = false) {
  let depth = 0;
  for (let i = from; i < content.length;) {
    const next = skipNonCode(content, i, isRust);
    if (next > i) {
      i = next;
      continue;
    }
    const ch = content[i];
    if (ch === "(" || ch === "{" || ch === "[") {
      depth++;
    } else if (ch === ")" || ch === "}" || ch === "]") {
      depth--;
      if (depth === 0 && ch === "}") return content.slice(from, i + 1);
      if (depth < 0) return content.slice(from, i);
    } else if (ch === ";" && depth === 0) {
      return content.slice(from, i + 1);
    }
    i++;
  }
  return content.slice(from);
}

// #[cfg(test)] が付いたテスト要素（ブロックまたは ; 終端文）を行番号を保ったまま空白化する
function maskRustTestModules(content) {
  let masked = content;
  const re = /#\[cfg\(test\)\]/g;
  let m;
  while ((m = re.exec(masked)) !== null) {
    let i = m.index + m[0].length;
    let end = masked.length;
    let depth = 0;
    while (i < masked.length) {
      const next = skipNonCode(masked, i, true);
      if (next > i) {
        i = next;
        continue;
      }
      const ch = masked[i];
      if (ch === "#" && masked[i + 1] === "[" && depth === 0) {
        const closeAttr = findMatching(masked, i + 1, true);
        if (closeAttr !== -1) {
          i = closeAttr + 1;
          continue;
        }
      }
      if (ch === ";" && depth === 0) {
        end = i + 1;
        break;
      }
      if (ch === "{") {
        if (depth === 0) {
          const close = findMatching(masked, i, true);
          end = close === -1 ? masked.length : close + 1;
          break;
        }
        depth++;
      } else if (ch === "(" || ch === "[") {
        depth++;
      } else if (ch === ")" || ch === "]" || ch === "}") {
        depth = Math.max(0, depth - 1);
      }
      i++;
    }
    masked =
      masked.slice(0, m.index) +
      masked.slice(m.index, end).replace(/[^\n]/g, " ") +
      masked.slice(end);
  }
  return masked;
}

function isRustTestFile(relPath) {
  const base = path.basename(relPath);
  return (
    base === "tests.rs" ||
    base.endsWith("_tests.rs") ||
    relPath.split(path.sep).includes("tests")
  );
}

// 1. Rustコードの条件付きコンパイル検証 [F1]
// - #[cfg(debug_assertions)] / cfg!(debug_assertions) が付いた文・ブロックに
//   Err 返却・? 演算子・assert・検証関数呼び出しが含まれていればエラー
// - debug_assert! の条件に関数呼び出し（検証処理）が含まれていればエラー
function checkRustDebugAssertions() {
  const srcDir = path.join(rootDir, "src");
  const files = getFilesRecursively(srcDir, ".rs");
  for (const filePath of files) {
    const relPath = path.relative(rootDir, filePath);
    if (isRustTestFile(relPath)) continue;
    const content = maskRustTestModules(
      maskComments(fs.readFileSync(filePath, "utf-8"), true),
    );

    const cfgRe =
      /#\[cfg(?:_attr)?\(([^\]]*)\)\]|\bcfg!\s*\(((?:[^()]|\([^()]*\))*)\)/g;
    let m;
    while ((m = cfgRe.exec(content)) !== null) {
      const cond = m[1] ?? m[2] ?? "";
      if (
        !/\bdebug_assertions\b/.test(cond) ||
        /\bnot\s*\(\s*debug_assertions\s*\)/.test(cond)
      ) {
        continue;
      }
      const statement = extractStatement(content, m.index + m[0].length, true);
      if (/\bErr\s*\(|\?\s*[;),]|assert|verify|validate/.test(statement)) {
        reportError(
          "F1-RELEASE-VERIFICATION",
          relPath,
          lineOf(content, m.index),
          "デバッグ用条件付きコンパイル内に検証・エラー返却ロジックが存在します。本番(Release)ビルドで検証ロジックが除外されるため、無条件の検証にしてください。",
        );
      }
    }

    const assertRe = /\bdebug_assert(?:_eq|_ne)?!\s*\(/g;
    while ((m = assertRe.exec(content)) !== null) {
      const open = m.index + m[0].length - 1;
      const close = findMatching(content, open, true);
      const argsText = content.slice(
        open + 1,
        close === -1 ? undefined : close,
      );
      if (/(?:\b[A-Za-z_]\w*|\.\s*\w+)\s*\(/.test(argsText)) {
        reportError(
          "F1-DEBUG-ASSERT-VERIFY",
          relPath,
          lineOf(content, m.index),
          "debug_assert! の条件で検証関数を呼び出しています。Release ビルドで検証が除外されるため、assert! または Result による無条件の検証にしてください。",
        );
      }
    }
  }
}

// 2. ファイル読み込み順序の検査 [F3]
// メソッドチェーンの改行や FileReader / Response 経由の全文読み込みも対象にする
function checkFileReadOrder() {
  const webDir = path.join(rootDir, "web");
  const files = getFilesRecursively(webDir, ".ts");
  const readPatterns = [
    /\.\s*(?:text|arrayBuffer|bytes)\s*\(\s*\)/g,
    /\breadAs(?:Text|ArrayBuffer|DataURL|BinaryString)\s*\(/g,
  ];
  for (const filePath of files) {
    const relPath = path.relative(rootDir, filePath);
    const raw = fs.readFileSync(filePath, "utf-8");
    const rawLines = raw.split("\n");
    const content = maskComments(raw, false);
    const lines = content.split("\n");

    for (const pattern of readPatterns) {
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(content)) !== null) {
        const lineNo = lineOf(content, m.index);
        if (rawLines[lineNo - 1].includes("// ignore-guardrail")) continue;
        // 同じ関数の直前で file.size 等のプロパティ .size チェックがあるか確認
        const lookbehind = lines
          .slice(Math.max(0, lineNo - 16), lineNo - 1)
          .join("\n");
        if (!/[A-Za-z0-9_$\])]\s*\.size\b/.test(lookbehind)) {
          reportError(
            "F3-FILE-SIZE-FIRST",
            relPath,
            lineNo,
            "ファイル全文の読み込み（text() / arrayBuffer() / FileReader.readAs* 等）の前に file.size の事前検査が見当たりません。巨大ファイル選択時のメモリ圧迫を防ぐため、読み込み前にサイズを検証してください。",
          );
        }
      }
    }
  }
}

// 3. パス正規化の index.html 考慮 [F4]
function checkPathNormalization() {
  const files = getFilesRecursively(path.join(rootDir, "web"), ".ts");
  for (const fullPath of files) {
    const relPath = path.relative(rootDir, fullPath);
    const content = maskComments(fs.readFileSync(fullPath, "utf-8"), false);
    const lines = content.split("\n");

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (
        line.includes("getScopedStorageKey") ||
        (line.includes("pathname") && line.includes("replace"))
      ) {
        const context = lines.slice(i, i + 15).join("\n");
        if (
          context.includes("pathname") &&
          !(context.includes("index") && context.includes("html"))
        ) {
          reportError(
            "F4-URL-NORMALIZATION",
            relPath,
            i + 1,
            "URL/pathname 正規化で index.html が考慮されていない可能性があります（'/' と '/index.html' でストレージが分離するリスク）。",
          );
        }
      }
    }
  }
}

// 4. Service Worker のキャッシュ保存キー [F5]
// cache.put の呼び出しを全件列挙し、第 1 引数が許可リストの正規化キー以外ならエラーにする
const SW_PUT_KEY_ALLOWLIST = new Set(["canonicalKey", "boundedCacheKey"]);

// 引数リスト文字列から深さ 0 の最初の引数を取り出す
function firstArgument(argsText) {
  let depth = 0;
  for (let i = 0; i < argsText.length; i++) {
    const ch = argsText[i];
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "," && depth === 0) return argsText.slice(0, i).trim();
  }
  return argsText.trim();
}

function checkServiceWorkerCache() {
  const swPath = path.join(rootDir, "public/sw.js");
  if (!fs.existsSync(swPath)) return;
  const content = maskComments(fs.readFileSync(swPath, "utf-8"), false);

  // 許可リストのキーは <url>.origin + <url>.pathname（クエリ無し）で定義されていること
  const defRe = /\bcanonicalKey\s*=(?!=)\s*([^;]*);/g;
  let m;
  while ((m = defRe.exec(content)) !== null) {
    if (!/^(\w+)\.origin\s*\+\s*\1\.pathname$/.test(m[1].trim())) {
      reportError(
        "F5-SW-QUERY-CACHE",
        "public/sw.js",
        lineOf(content, m.index),
        "canonicalKey は <url>.origin + <url>.pathname（クエリ無し）で定義してください。",
      );
    }
  }

  // boundedCacheKey を使用する場合は、MAX_QUERY_ENTRIES による ownCache.delete 上限管理があることを確認
  if (content.includes("boundedCacheKey")) {
    if (
      !content.includes("MAX_QUERY_ENTRIES") ||
      !content.includes("ownCache.delete(")
    ) {
      reportError(
        "F5-SW-QUERY-CACHE",
        "public/sw.js",
        1,
        "boundedCacheKey を使用する場合は MAX_QUERY_ENTRIES 定義と ownCache.delete による上限管理を実装してください。",
      );
    }
  }

  const putRe = /\.put\s*\(/g;
  while ((m = putRe.exec(content)) !== null) {
    const open = m.index + m[0].length - 1;
    const close = findMatching(content, open);
    const key = firstArgument(
      content.slice(open + 1, close === -1 ? undefined : close),
    );
    if (!SW_PUT_KEY_ALLOWLIST.has(key)) {
      reportError(
        "F5-SW-QUERY-CACHE",
        "public/sw.js",
        lineOf(content, m.index),
        `cache.put の保存キー「${key}」が許可リスト（${[...SW_PUT_KEY_ALLOWLIST].join(", ")}）にありません。request やクエリ付き URL をそのまま保存するとキャッシュが無制限に蓄積します。`,
      );
    }
  }
}

// 5. Three.js リソースの破棄 [F6]（原則 ⑤）
// ジオメトリ・マテリアル・テクスチャ・レンダラーを生成するファイルに dispose() が無ければエラー
function checkThreeDispose() {
  const webDir = path.join(rootDir, "web");
  const files = getFilesRecursively(webDir, ".ts");
  const createRe =
    /new\s+(?:THREE\.)?(?:\w*Geometry|\w*Material|\w*Texture|WebGLRenderer)\s*\(/;
  for (const filePath of files) {
    const relPath = path.relative(rootDir, filePath);
    const content = maskComments(fs.readFileSync(filePath, "utf-8"), false);
    const m = createRe.exec(content);
    if (m && !/\.dispose\s*\(/.test(content)) {
      reportError(
        "F6-THREE-DISPOSE",
        relPath,
        lineOf(content, m.index),
        "Three.js のジオメトリ・マテリアル・テクスチャを生成していますが dispose() が見当たりません。キャッシュ共有するか明示的に破棄してください。",
      );
    }
  }
}

// 6. 成果物の鮮度保証 [F7]（原則 ⑥）
// 成果物の存在チェックでビルドを省略するスクリプトに、ソースとの鮮度比較が無ければエラー
function checkArtifactFreshness() {
  const candidates = [
    ...fs
      .readdirSync(rootDir)
      .filter((name) => name.endsWith(".sh"))
      .map((name) => path.join(rootDir, name)),
    ...getFilesRecursively(path.join(rootDir, "scripts"), ".js"),
    ...getFilesRecursively(path.join(rootDir, "scripts"), ".mjs"),
    ...getFilesRecursively(path.join(rootDir, "scripts"), ".sh"),
  ].filter((file) => !fs.lstatSync(file).isSymbolicLink());
  const existenceRe = /existsSync\s*\(|\[\s*!?\s*-[efsd]\s/;
  const buildRe =
    /npm run (?:build|wasm)|wasm-pack|\[\s*"run",\s*"(?:build|wasm)"/;
  const freshnessRe = /checkInputsFreshness\s*\(|\s-nt\s|\s-newer\s/;
  for (const filePath of candidates) {
    const relPath = path.relative(rootDir, filePath);
    const raw = fs.readFileSync(filePath, "utf-8");
    const content = filePath.endsWith(".sh")
      ? stripShellComments(raw)
      : maskComments(raw, false);
    if (freshnessRe.test(content)) continue;
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (!existenceRe.test(lines[i])) continue;
      const context = lines.slice(i, i + 7).join("\n");
      if (buildRe.test(context)) {
        reportError(
          "F7-ARTIFACT-FRESHNESS",
          relPath,
          i + 1,
          "成果物の存在チェックだけでビルドを省略しています。ソースの更新日時やビルドマニフェストと比較して鮮度を保証してください。",
        );
      }
    }
  }
}

function resolveLocalTsImport(fromFile, spec) {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.js`,
    path.join(base, "index.ts"),
    path.join(base, "index.js"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

// 7. 解法妥当性の独立二重検証ゲート [F8]
// Rust・TS 双方の最終出口に独立検算器が存在し、内部探索モデル / WASM へ同根依存しないことを検査
function checkSolutionVerificationGate() {
  const libPath = path.join(rootDir, "src/lib.rs");
  if (!fs.existsSync(libPath)) {
    if (requireCoreFiles) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/lib.rs",
        1,
        "必須ファイル src/lib.rs が見つかりません。",
      );
    }
  } else {
    const content = maskRustTestModules(
      maskComments(fs.readFileSync(libPath, "utf-8"), true),
    );
    const discarded = /let\s+_\s*=\s*verifier::verify_result_data\s*\(/.exec(
      content,
    );
    if (discarded) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/lib.rs",
        lineOf(content, discarded.index),
        "verifier::verify_result_data の戻り値が破棄されています（? で失敗を伝播してください）。",
      );
    }
    const calls = content.match(/verifier::verify_result_data\s*\(/g) ?? [];
    if (calls.length < 2) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/lib.rs",
        1,
        "solve_state_with_algorithm の全出口（既完成・通常探索）に verifier::verify_result_data( による独立検算が必要です。",
      );
    }
  }

  const c2x2ModPath = path.join(rootDir, "src/c2x2/mod.rs");
  if (!fs.existsSync(c2x2ModPath)) {
    if (requireCoreFiles) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/c2x2/mod.rs",
        1,
        "必須ファイル src/c2x2/mod.rs が見つかりません。",
      );
    }
  } else {
    const content = maskRustTestModules(
      maskComments(fs.readFileSync(c2x2ModPath, "utf-8"), true),
    );
    const discarded = /let\s+_\s*=\s*verifier::verify_result_data\s*\(/.exec(
      content,
    );
    if (discarded) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/c2x2/mod.rs",
        lineOf(content, discarded.index),
        "verifier::verify_result_data の戻り値が破棄されています（? で失敗を伝播してください）。",
      );
    }
    if (!/verifier::verify_result_data\s*\(/.test(content)) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/c2x2/mod.rs",
        1,
        "2x2 ソルバーの本番出口に verifier::verify_result_data( による独立検算がありません。",
      );
    }
  }

  const verifierRsPath = path.join(rootDir, "src/verifier.rs");
  if (!fs.existsSync(verifierRsPath)) {
    if (requireCoreFiles) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "src/verifier.rs",
        1,
        "必須ファイル src/verifier.rs が見つかりません。",
      );
    }
  } else {
    const content = maskRustTestModules(
      maskComments(fs.readFileSync(verifierRsPath, "utf-8"), true),
    );
    // ホワイトリスト方式: crate::ResultData 以外の内部探索モジュール / super:: 参照をすべて禁止
    const depRe = /\b(?:crate|super)\s*::\s*(?:\{[^}]*\}|[A-Za-z_]\w*)/g;
    let m;
    while ((m = depRe.exec(content)) !== null) {
      if (!/^crate\s*::\s*ResultData$/.test(m[0].trim())) {
        reportError(
          "F8-SOLUTION-VERIFICATION-GATE",
          "src/verifier.rs",
          lineOf(content, m.index),
          `独立検算器 src/verifier.rs は crate::ResultData 以外の内部モジュール (${m[0]}) に依存してはいけません（同根依存禁止）。`,
        );
      }
    }
  }

  const solverClientPath = path.join(rootDir, "web/solver-client.ts");
  if (!fs.existsSync(solverClientPath)) {
    if (requireCoreFiles) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "web/solver-client.ts",
        1,
        "必須ファイル web/solver-client.ts が見つかりません。",
      );
    }
  } else {
    const content = maskComments(
      fs.readFileSync(solverClientPath, "utf-8"),
      false,
    );
    const verifyIdx = content.indexOf("verifySolutionResult(");
    const resolveIdx = content.indexOf("pending.resolve(");
    if (verifyIdx === -1 || resolveIdx === -1 || verifyIdx > resolveIdx) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "web/solver-client.ts",
        1,
        "SolverClient の応答受付時に pending.resolve( より前で verifySolutionResult( を実行する必要があります。",
      );
    }
  }

  const tsVerifierPath = path.join(rootDir, "web/solution-verifier.ts");
  if (!fs.existsSync(tsVerifierPath)) {
    if (requireCoreFiles) {
      reportError(
        "F8-SOLUTION-VERIFICATION-GATE",
        "web/solution-verifier.ts",
        1,
        "必須ファイル web/solution-verifier.ts が見つかりません。",
      );
    }
  } else {
    const visited = new Set();
    const queue = [tsVerifierPath];
    const forbiddenSpecRe =
      /(?:pkg\/cube_studio|\.wasm\b|solver-client|solver\.worker)/;
    const importRe =
      /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
    while (queue.length > 0) {
      const current = queue.shift();
      if (visited.has(current)) continue;
      visited.add(current);
      const relCurrent = path.relative(rootDir, current);
      const content = maskComments(fs.readFileSync(current, "utf-8"), false);
      const directForbidden = forbiddenSpecRe.exec(content);
      if (directForbidden) {
        reportError(
          "F8-SOLUTION-VERIFICATION-GATE",
          relCurrent,
          lineOf(content, directForbidden.index),
          `TypeScript 独立検算器 (${relCurrent}) またはその依存先が WASM / Solver (${directForbidden[0]}) に依存してはいけません。`,
        );
      }
      importRe.lastIndex = 0;
      let im;
      while ((im = importRe.exec(content)) !== null) {
        const spec = im[1] || im[2];
        if (!spec) continue;
        if (forbiddenSpecRe.test(spec)) {
          reportError(
            "F8-SOLUTION-VERIFICATION-GATE",
            relCurrent,
            lineOf(content, im.index),
            `TypeScript 独立検算器 (${relCurrent}) が WASM / Solver (${spec}) を参照しています。`,
          );
          continue;
        }
        const resolved = resolveLocalTsImport(current, spec);
        if (resolved && !visited.has(resolved)) {
          queue.push(resolved);
        }
      }
    }
  }
}

console.log("🔍 コードレビュー・ガードレール静的検証を実行中...");
checkRustDebugAssertions();
checkFileReadOrder();
checkPathNormalization();
checkServiceWorkerCache();
checkThreeDispose();
checkArtifactFreshness();
checkSolutionVerificationGate();

if (hasErrors) {
  console.error("\n❌ レビュー・ガードレール検査でエラーが検出されました。");
  process.exit(1);
} else if (hasWarnings) {
  console.log(
    "\n⚠️  潜在的なレビュー漏れリスク（警告）が検出されました。修正または意図の確認を推奨します。",
  );
  process.exit(0);
} else {
  console.log("\n✅ レビュー・ガードレール検査をパスしました。");
  process.exit(0);
}
