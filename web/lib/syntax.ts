import type { DiffSpan } from "./diffParser.ts";

export type TokenType = "kw" | "str" | "cmt" | "num" | "type" | "var" | "tag" | "fn";
export type SyntaxToken = { text: string; type?: TokenType };
export type StyledSegment = { text: string; type?: TokenType; changed?: boolean };

export type Lang = "js" | "php" | "py" | "go" | "rs" | "css" | "html" | "json" | "sql" | "sh" | "yaml" | "md" | "plain";

const MAX_HIGHLIGHT_LEN = 1_000;

const EXT_LANG: Record<string, Lang> = {
  ts: "js", tsx: "js", js: "js", jsx: "js", mjs: "js", cjs: "js", vue: "js", svelte: "js",
  php: "php", phtml: "php",
  py: "py", pyw: "py",
  go: "go",
  rs: "rs",
  css: "css", scss: "css", sass: "css", less: "css",
  html: "html", htm: "html", xml: "html", svg: "html",
  json: "json", jsonc: "json",
  sql: "sql",
  sh: "sh", bash: "sh", zsh: "sh", env: "sh", conf: "sh", toml: "yaml", ini: "sh",
  yml: "yaml", yaml: "yaml",
  md: "md", mdx: "md",
};

const KEYWORDS: Record<Lang, Set<string>> = {
  js: new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do",
    "else", "enum", "export", "extends", "false", "finally", "for", "from", "function", "if", "implements", "import",
    "in", "instanceof", "interface", "let", "new", "null", "of", "private", "protected", "public", "readonly", "return",
    "satisfies", "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof", "undefined", "var",
    "void", "while", "yield", "as", "is", "keyof",
  ]),
  php: new Set([
    "abstract", "and", "array", "as", "break", "callable", "case", "catch", "class", "clone", "const", "continue",
    "default", "do", "echo", "else", "elseif", "empty", "endif", "endforeach", "enum", "extends", "false", "final",
    "finally", "fn", "for", "foreach", "function", "if", "implements", "include", "instanceof", "interface", "isset",
    "match", "namespace", "new", "null", "or", "private", "protected", "public", "readonly", "require", "return",
    "self", "static", "switch", "throw", "trait", "true", "try", "unset", "use", "var", "while", "yield", "parent",
  ]),
  py: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else", "except",
    "False", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or",
    "pass", "raise", "return", "True", "try", "while", "with", "yield", "match", "case",
  ]),
  go: new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough", "false", "for", "func",
    "go", "goto", "if", "import", "interface", "iota", "map", "nil", "package", "range", "return", "select", "struct",
    "switch", "true", "type", "var",
  ]),
  rs: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern", "false", "fn",
    "for", "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return", "self", "Self",
    "static", "struct", "super", "trait", "true", "type", "unsafe", "use", "where", "while",
  ]),
  css: new Set(["import", "media", "supports", "keyframes", "layer", "important", "from", "to", "and", "not", "only"]),
  html: new Set([]),
  json: new Set(["true", "false", "null"]),
  sql: new Set([
    "select", "from", "where", "insert", "into", "values", "update", "set", "delete", "create", "table", "alter",
    "drop", "index", "join", "left", "right", "inner", "outer", "on", "group", "by", "order", "asc", "desc", "limit",
    "offset", "having", "as", "and", "or", "not", "null", "is", "in", "exists", "distinct", "case", "when", "then",
    "else", "end", "union", "all", "primary", "key", "foreign", "references", "default", "true", "false", "begin",
    "commit", "rollback",
  ]),
  sh: new Set([
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while", "until", "case", "esac", "function",
    "return", "local", "export", "readonly", "set", "unset", "true", "false", "FROM", "RUN", "COPY", "ADD", "WORKDIR",
    "ENV", "ARG", "EXPOSE", "CMD", "ENTRYPOINT", "USER",
  ]),
  yaml: new Set(["true", "false", "null", "yes", "no"]),
  md: new Set([]),
  plain: new Set([]),
};

export function detectLang(path: string): Lang {
  const lower = path.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  if (base === "dockerfile" || base.startsWith("dockerfile.") || base === "makefile") return "sh";
  if (base.endsWith(".blade.php")) return "php";
  const dot = base.lastIndexOf(".");
  if (dot < 0) return "plain";
  return EXT_LANG[base.slice(dot + 1)] ?? "plain";
}

function isIdentStart(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95;
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || (ch >= 48 && ch <= 57) || ch === 36;
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function pushToken(out: SyntaxToken[], text: string, type?: TokenType): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === type) last.text += text;
  else out.push(type ? { text, type } : { text });
}

/**
 * Tokenizer per baris O(n) tanpa AST permanen: cukup ringan dijalankan hanya untuk
 * ~50 baris yang sedang tampak di layar.
 */
export function tokenizeLine(line: string, lang: Lang): SyntaxToken[] {
  if (!line || lang === "plain" || line.length > MAX_HIGHLIGHT_LEN) return line ? [{ text: line }] : [];

  const out: SyntaxToken[] = [];
  const len = line.length;
  const kws = KEYWORDS[lang];
  const hashComment = lang === "py" || lang === "sh" || lang === "yaml" || lang === "php";
  const slashComment = lang === "js" || lang === "php" || lang === "go" || lang === "rs" || lang === "css" || lang === "json";

  // Baris kelanjutan docblock ` * ...` atau heading Markdown.
  const trimmed = line.trimStart();
  if (slashComment && (trimmed.startsWith("* ") || trimmed === "*" || trimmed.startsWith("*/"))) {
    return [{ text: line, type: "cmt" }];
  }
  if (lang === "md" && trimmed.startsWith("#")) {
    return [{ text: line, type: "kw" }];
  }

  let i = 0;
  while (i < len) {
    const ch = line.charCodeAt(i);
    const next = i + 1 < len ? line.charCodeAt(i + 1) : 0;

    // Komentar satu baris
    if (
      (slashComment && ch === 47 && next === 47) ||
      (hashComment && ch === 35) ||
      (lang === "sql" && ch === 45 && next === 45)
    ) {
      pushToken(out, line.slice(i), "cmt");
      break;
    }

    // Komentar blok inline `/* ... */`
    if (slashComment && ch === 47 && next === 42) {
      const end = line.indexOf("*/", i + 2);
      const stop = end < 0 ? len : end + 2;
      pushToken(out, line.slice(i, stop), "cmt");
      i = stop;
      continue;
    }

    // Komentar HTML `<!-- ... -->`
    if ((lang === "html" || lang === "php") && line.startsWith("<!--", i)) {
      const end = line.indexOf("-->", i + 4);
      const stop = end < 0 ? len : end + 3;
      pushToken(out, line.slice(i, stop), "cmt");
      i = stop;
      continue;
    }

    // String `"..."`, `'...'`, atau `` `...` ``
    if (ch === 34 || ch === 39 || (ch === 96 && (lang === "js" || lang === "go" || lang === "sh" || lang === "md"))) {
      let j = i + 1;
      while (j < len) {
        const c = line.charCodeAt(j);
        if (c === 92 && j + 1 < len) {
          j += 2;
          continue;
        }
        if (c === ch) {
          j++;
          break;
        }
        j++;
      }
      const tokenText = line.slice(i, j);
      // Kunci properti JSON `"key":` diberi warna berbeda dari nilai string.
      if (lang === "json" && /^\s*:/.test(line.slice(j))) {
        pushToken(out, tokenText, "var");
      } else {
        pushToken(out, tokenText, "str");
      }
      i = j;
      continue;
    }

    // Kunci YAML `key:` di awal baris
    if (lang === "yaml" && i === line.length - trimmed.length && isIdentStart(ch)) {
      const colon = line.indexOf(":", i);
      if (colon > i && /^[A-Za-z0-9_.-]+$/.test(line.slice(i, colon))) {
        pushToken(out, line.slice(i, colon), "var");
        i = colon;
        continue;
      }
    }

    // Tag HTML/JSX `<tag` atau `</tag`
    if ((lang === "html" || lang === "js" || lang === "php") && ch === 60) {
      const tagStart = next === 47 ? i + 2 : i + 1;
      if (tagStart < len && isIdentStart(line.charCodeAt(tagStart))) {
        let j = tagStart + 1;
        while (j < len && (isIdentPart(line.charCodeAt(j)) || line.charCodeAt(j) === 45 || line.charCodeAt(j) === 46)) j++;
        pushToken(out, line.slice(i, tagStart));
        pushToken(out, line.slice(tagStart, j), "tag");
        i = j;
        continue;
      }
    }

    // Variabel PHP / Shell `$name`
    if ((lang === "php" || lang === "sh") && ch === 36 && i + 1 < len && isIdentStart(next)) {
      let j = i + 2;
      while (j < len && isIdentPart(line.charCodeAt(j))) j++;
      pushToken(out, line.slice(i, j), "var");
      i = j;
      continue;
    }

    // CSS selector / properti `@rule` atau `--var`
    if (lang === "css" && ((ch === 64 && isIdentStart(next)) || (ch === 45 && next === 45))) {
      let j = i + 2;
      while (j < len && (isIdentPart(line.charCodeAt(j)) || line.charCodeAt(j) === 45)) j++;
      pushToken(out, line.slice(i, j), ch === 64 ? "kw" : "var");
      i = j;
      continue;
    }

    // Angka (termasuk hex `0x...` & desimal)
    if (isDigit(ch) && (i === 0 || !isIdentPart(line.charCodeAt(i - 1)))) {
      let j = i + 1;
      while (j < len && (isDigit(line.charCodeAt(j)) || line.charCodeAt(j) === 46 || line.charCodeAt(j) === 95 || line.charCodeAt(j) === 120 || (line.charCodeAt(j) >= 97 && line.charCodeAt(j) <= 102) || (line.charCodeAt(j) >= 65 && line.charCodeAt(j) <= 70))) {
        j++;
      }
      pushToken(out, line.slice(i, j), "num");
      i = j;
      continue;
    }

    // Identifier / keyword / tipe / pemanggilan fungsi
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < len && isIdentPart(line.charCodeAt(j))) j++;
      const word = line.slice(i, j);
      const lookup = lang === "sql" ? word.toLowerCase() : word;
      let type: TokenType | undefined;
      if (kws.has(lookup)) type = "kw";
      else if (j < len && line.charCodeAt(j) === 40) type = "fn";
      else if (ch >= 65 && ch <= 90 && word.length > 1 && /[a-z]/.test(word)) type = "type";
      pushToken(out, word, type);
      i = j;
      continue;
    }

    pushToken(out, line[i]!);
    i++;
  }

  return out;
}

/** Gabungkan token syntax highlighting dengan segmen word-diff dalam satu lintasan linear O(n). */
export function mergeDiffAndSyntax(tokens: SyntaxToken[], diffSpans?: DiffSpan[]): StyledSegment[] {
  if (!diffSpans || diffSpans.length === 0) return tokens;
  const out: StyledSegment[] = [];
  let ti = 0;
  let toff = 0;
  let di = 0;
  let doff = 0;

  while (ti < tokens.length && di < diffSpans.length) {
    const tok = tokens[ti]!;
    const sp = diffSpans[di]!;
    const tRem = tok.text.length - toff;
    const dRem = sp.text.length - doff;
    const take = Math.min(tRem, dRem);
    if (take > 0) {
      const piece = tok.text.slice(toff, toff + take);
      const last = out[out.length - 1];
      const changed = sp.changed || undefined;
      if (last && last.type === tok.type && last.changed === changed) last.text += piece;
      else out.push({ text: piece, ...(tok.type ? { type: tok.type } : {}), ...(changed ? { changed: true } : {}) });
    }
    toff += take;
    doff += take;
    if (toff >= tok.text.length) {
      ti++;
      toff = 0;
    }
    if (doff >= sp.text.length) {
      di++;
      doff = 0;
    }
  }
  return out;
}
