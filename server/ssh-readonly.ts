/**
 * Penilai perintah `ssh` baca-saja untuk role DevOps di mode "Minta approval".
 *
 * `Bash(ssh:*)` sengaja TIDAK dimasukkan ke allow-list statis `server/roles.ts` karena
 * rule awalan akan meloloskan perintah jarak jauh apa pun (`ssh host 'rm -rf ...'`).
 * Modul ini mem-parse argumen `ssh` secara ketat (default-deny) dan hanya meloloskan
 * perintah jika seluruh perintah jarak jauh (maupun perintah lokal yang dirangkai/di-pipe
 * dengannya) murni read-only tanpa redirect tulis, substitusi perintah, atau opsi berbahaya.
 *
 * Dipakai bersama oleh kedua mesin (Claude `TaskRunner` dan Antigravity `decideCommand`),
 * selalu SESUDAH pagar keras `server/policy.ts` dan aturan `deny` role.
 */
import { matchBashRules, splitCommand } from "./engines/antigravity/rules.ts";

const SAFE_SSH_BOOL_FLAGS = new Set(["4", "6", "q", "T", "n", "v"]);

const SAFE_SSH_OPTIONS = new Set([
  "addressfamily",
  "batchmode",
  "checkhostip",
  "compression",
  "connecttimeout",
  "connectionattempts",
  "hashknownhosts",
  "hostname",
  "identitiesonly",
  "ipqos",
  "kbdinteractiveauthentication",
  "loglevel",
  "numberofpasswordprompts",
  "passwordauthentication",
  "port",
  "preferredauthentications",
  "pubkeyauthentication",
  "serveralivecountmax",
  "serveraliveinterval",
  "stricthostkeychecking",
  "user",
  "userknownhostsfile",
]);

/** Perintah bantu baca-saja yang umum muncul dalam pipeline diagnosa jarak jauh lewat SSH. */
const EXTRA_REMOTE_READ_ONLY = [
  "echo",
  "printf",
  "true",
  "false",
  "pwd",
  "whoami",
  "id",
  "which",
  "cut",
  "tr",
  "file",
  "realpath",
  "dirname",
  "basename",
  "docker images",
  "docker compose images",
  "docker network ls",
  "docker volume ls",
  "docker-compose ps",
  "docker-compose logs",
  "systemctl is-enabled",
  "systemctl list-unit-files",
  "pm2 list",
  "pm2 ls",
  "pm2 status",
  "pm2 jlist",
  "pm2 show",
  "pm2 describe",
  "pm2 info",
].map((cmd) => `Bash(${cmd}:*)`);

const SAFE_HOSTNAME_FLAGS = new Set([
  "-f", "-s", "-i", "-I", "-d", "-A",
  "--fqdn", "--short", "--ip-address", "--all-ip-addresses", "--domain", "--all-fqdns",
]);

const SAFE_IP_FLAGS = new Set([
  "-4", "-6", "-br", "-brief", "--brief", "-c", "-color", "--color",
  "-s", "-stats", "-statistics", "-h", "-human", "-human-readable",
  "-d", "-details", "-o", "-oneline", "-j", "-json", "-p", "-pretty", "-r", "-resolve",
]);

const SAFE_IP_OBJECTS = new Set(["a", "addr", "address", "r", "route", "l", "link", "n", "neigh", "neighbour", "rule", "maddr", "netns"]);
const SAFE_IP_ACTIONS = new Set(["show", "list", "ls", "get", "identify"]);

const SAFE_CURL_BOOL_SHORT = new Set(["s", "S", "f", "I", "L", "k", "v", "i", "4", "6", "g", "N"]);
const SAFE_CURL_BOOL_LONG = new Set([
  "--silent", "--show-error", "--fail", "--head", "--location", "--insecure",
  "--verbose", "--include", "--ipv4", "--ipv6", "--globoff", "--no-buffer",
  "--compressed", "--http1.1", "--http2",
]);
const SAFE_CURL_VALUE_FLAGS = new Set([
  "-m", "--max-time", "--connect-timeout", "-w", "--write-out", "-H", "--header", "-A", "--user-agent", "--resolve",
]);

function isBoundaryBefore(text: string, index: number): boolean {
  if (index <= 0) return true;
  return /[\s;|&(\n]/.test(text[index - 1] ?? "");
}

function isBoundaryAfter(text: string, index: number): boolean {
  if (index >= text.length) return true;
  return /[\s;|&)\n]/.test(text[index] ?? "");
}

/**
 * Periksa efek tersembunyi (substitusi perintah, redirect tulis, subshell, background `&`, kutipan tak tertutup)
 * sambil membuang redirect stderr yang aman (`2>&1`, `2>/dev/null`, `</dev/null`).
 * Mengembalikan `undefined` bila perintah tidak aman atau tidak bisa dipastikan aman.
 */
function stripSafeRedirectsAndCheckUnsafe(command: string): string | undefined {
  if (!command || command.includes("\0")) return undefined;
  let out = "";
  let quote: "'" | '"' | undefined;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] ?? "";

    if (quote === "'") {
      out += ch;
      if (ch === "'") quote = undefined;
      continue;
    }

    if (quote === '"') {
      if (ch === "\\") {
        if (i + 1 >= command.length) return undefined;
        out += ch + (command[i + 1] ?? "");
        i += 1;
        continue;
      }
      if ((ch === "$" && command[i + 1] === "(") || ch === "`") return undefined;
      out += ch;
      if (ch === '"') quote = undefined;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      continue;
    }

    if (ch === "\\") {
      if (i + 1 >= command.length) return undefined;
      out += ch + (command[i + 1] ?? "");
      i += 1;
      continue;
    }

    // Substitusi perintah, subshell, grouping, heredoc, dan process substitution ditolak.
    if (ch === "`") return undefined;
    if (ch === "$" && command[i + 1] === "(") return undefined;
    if (ch === "(" || ch === ")" || ch === "{" || ch === "}") return undefined;

    if (ch === "&") {
      if (command[i + 1] === "&") {
        out += "&&";
        i += 1;
        continue;
      }
      // Background (`cmd &`), `|&`, dan `&>` ditolak.
      return undefined;
    }

    // Redirect stderr/stdin yang benar-benar tidak menulis berkas.
    if (ch === "2" && isBoundaryBefore(command, i)) {
      if (command.startsWith("2>&1", i) && isBoundaryAfter(command, i + 4)) {
        out += " ";
        i += 3;
        continue;
      }
      if (command.startsWith("2>/dev/null", i) && isBoundaryAfter(command, i + 11)) {
        out += " ";
        i += 10;
        continue;
      }
    }
    if (ch === "<" && command.startsWith("</dev/null", i) && isBoundaryBefore(command, i) && isBoundaryAfter(command, i + 10)) {
      out += " ";
      i += 9;
      continue;
    }

    // Semua redirect lain (`>`, `>>`, `1>`, `2>file`, `<<`, `<(`, `<file`) ditolak.
    if (ch === ">" || ch === "<") return undefined;

    out += ch;
  }

  if (quote !== undefined) return undefined;
  return out;
}

/**
 * Pecah satu segmen shell menjadi daftar argumen (argv) mengikuti aturan kutipan POSIX sh/bash.
 * Jika `rejectUnquotedDollar` aktif, `$` tak ter-escape di luar kutipan tunggal ditolak agar
 * ekspansi variabel shell lokal tidak bisa menyuntikkan argumen/perintah ke `ssh`.
 */
function tokenizeShellWords(segment: string, options: { rejectUnquotedDollar: boolean }): string[] | undefined {
  const words: string[] = [];
  let current = "";
  let inWord = false;
  let quote: "'" | '"' | undefined;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? "";

    if (quote === "'") {
      if (ch === "'") {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = undefined;
        continue;
      }
      if (ch === "\\") {
        const next = segment[i + 1];
        if (next === undefined) return undefined;
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
        } else {
          current += "\\" + next;
        }
        i += 1;
        continue;
      }
      if (ch === "`" || (ch === "$" && segment[i + 1] === "(")) return undefined;
      if (options.rejectUnquotedDollar && ch === "$") return undefined;
      current += ch;
      continue;
    }

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (inWord) {
        words.push(current);
        current = "";
        inWord = false;
      }
      continue;
    }

    inWord = true;
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "\\") {
      const next = segment[i + 1];
      if (next === undefined) return undefined;
      current += next;
      i += 1;
      continue;
    }
    if (ch === "`" || (ch === "$" && segment[i + 1] === "(")) return undefined;
    if (options.rejectUnquotedDollar && ch === "$") return undefined;
    current += ch;
  }

  if (quote !== undefined) return undefined;
  if (inWord) words.push(current);
  return words;
}

function isSafeSshOptionValue(spec: string): boolean {
  if (!spec || /[\0\r\n]/.test(spec)) return false;
  const match = /^([A-Za-z][A-Za-z0-9]*)\s*(?:=|\s)\s*(.+)$/.exec(spec.trim());
  if (!match) return false;
  const key = (match[1] ?? "").toLowerCase();
  const value = (match[2] ?? "").trim();
  return SAFE_SSH_OPTIONS.has(key) && value.length > 0;
}

const SAFE_TIMEOUT_DURATION = /^\d+(?:\.\d+)?[smhd]?$/;
const SAFE_TIMEOUT_SIGNAL = /^[A-Z0-9]+$/i;

/**
 * Jika segmen diawali `timeout [opsi aman] <durasi> ssh …`, kupas prefix `timeout`-nya lalu
 * kembalikan sisa argumen mulai dari `ssh`. Selain itu kembalikan `undefined`.
 */
function stripSafeTimeoutPrefix(words: string[]): string[] | undefined {
  if (words[0] !== "timeout") return words;
  let i = 1;
  while (i < words.length) {
    const token = words[i] ?? "";
    if (token === "--") {
      i += 1;
      break;
    }
    if (!token.startsWith("-") || token === "-") break;
    if (token === "--preserve-status" || token === "--foreground") {
      i += 1;
      continue;
    }
    if (token === "-k" || token === "--kill-after") {
      const value = words[++i];
      if (!value || !SAFE_TIMEOUT_DURATION.test(value)) return undefined;
      i += 1;
      continue;
    }
    if (token.startsWith("--kill-after=")) {
      if (!SAFE_TIMEOUT_DURATION.test(token.slice("--kill-after=".length))) return undefined;
      i += 1;
      continue;
    }
    if (token === "-s" || token === "--signal") {
      const value = words[++i];
      if (!value || !SAFE_TIMEOUT_SIGNAL.test(value)) return undefined;
      i += 1;
      continue;
    }
    if (token.startsWith("--signal=")) {
      if (!SAFE_TIMEOUT_SIGNAL.test(token.slice("--signal=".length))) return undefined;
      i += 1;
      continue;
    }
    return undefined;
  }
  const duration = words[i];
  if (!duration || !SAFE_TIMEOUT_DURATION.test(duration)) return undefined;
  const rest = words.slice(i + 1);
  return rest[0] === "ssh" ? rest : undefined;
}

/**
 * Parse satu segmen `[timeout <durasi>] ssh [opsi aman] tujuan <perintah jarak jauh>`.
 * Mengembalikan string perintah jarak jauh persis seperti yang dikirim OpenSSH ke `sshd`
 * (seluruh argumen setelah tujuan digabung dengan spasi), atau `undefined` jika bukan `ssh` aman.
 */
export function extractSafeSshRemoteCommand(segment: string): string | undefined {
  const rawWords = tokenizeShellWords(segment, { rejectUnquotedDollar: true });
  if (!rawWords) return undefined;
  const words = stripSafeTimeoutPrefix(rawWords);
  if (!words || words[0] !== "ssh") return undefined;

  let i = 1;
  while (i < words.length) {
    const token = words[i] ?? "";
    if (token === "--") {
      i += 1;
      break;
    }
    if (!token.startsWith("-") || token === "-") break;

    const flag = token.slice(1);
    if (!flag) return undefined;

    // Opsi berargumen: `-p`, `-l`, `-i`, `-J`, `-o` (bentuk terpisah atau menempel seperti `-p2222`).
    const first = flag[0] ?? "";
    if (first === "p" || first === "l" || first === "i" || first === "J" || first === "o") {
      const value = flag.length > 1 ? flag.slice(1) : words[++i];
      if (!value) return undefined;
      if (first === "p" && !/^\d+$/.test(value)) return undefined;
      if (first === "l" && !/^[A-Za-z0-9._-]+$/.test(value)) return undefined;
      if (first === "i" && /[\0\r\n]/.test(value)) return undefined;
      if (first === "J" && !/^[A-Za-z0-9._@:,\-\[\]]+$/.test(value)) return undefined;
      if (first === "o" && !isSafeSshOptionValue(value)) return undefined;
      i += 1;
      continue;
    }

    // Opsi boolean aman (bisa digabung seperti `-qTn`).
    if ([...flag].every((ch) => SAFE_SSH_BOOL_FLAGS.has(ch))) {
      i += 1;
      continue;
    }

    // Opsi lain (-L, -R, -D, -F, -W, -f, -N, -A, -X, -Y, -M, -O, -S, dst.) tidak lolos otomatis.
    return undefined;
  }

  const destination = words[i];
  if (!destination || !/^[A-Za-z0-9._@:\-\[\]]+$/.test(destination)) return undefined;

  const remoteWords = words.slice(i + 1);
  // `ssh host` interaktif tanpa perintah jarak jauh tetap butuh persetujuan.
  if (remoteWords.length === 0) return undefined;

  return remoteWords.join(" ");
}

function isSafeReadOnlyCurl(words: string[]): boolean {
  if (words[0] !== "curl" || words.length < 2) return false;
  let positional = 0;
  let endOptions = false;

  for (let i = 1; i < words.length; i += 1) {
    const arg = words[i] ?? "";
    if (endOptions || !arg.startsWith("-") || arg === "-") {
      positional += 1;
      continue;
    }
    if (arg === "--") {
      endOptions = true;
      continue;
    }
    if (SAFE_CURL_BOOL_LONG.has(arg)) continue;

    if (arg === "-o" || arg === "--output") {
      const target = words[++i];
      if (target !== "/dev/null") return false;
      continue;
    }
    if (arg.startsWith("--output=")) {
      if (arg.slice("--output=".length) !== "/dev/null") return false;
      continue;
    }
    if (arg.startsWith("-o") && arg.length > 2) {
      if (arg.slice(2) !== "/dev/null") return false;
      continue;
    }

    if (arg === "-X" || arg === "--request") {
      const method = (words[++i] ?? "").toUpperCase();
      if (method !== "GET" && method !== "HEAD") return false;
      continue;
    }
    if (arg.startsWith("--request=")) {
      const method = arg.slice("--request=".length).toUpperCase();
      if (method !== "GET" && method !== "HEAD") return false;
      continue;
    }
    if (arg.startsWith("-X") && arg.length > 2) {
      const method = arg.slice(2).toUpperCase();
      if (method !== "GET" && method !== "HEAD") return false;
      continue;
    }

    if (SAFE_CURL_VALUE_FLAGS.has(arg)) {
      if (i + 1 >= words.length) return false;
      i += 1;
      continue;
    }
    const eqIndex = arg.indexOf("=");
    if (eqIndex > 0 && SAFE_CURL_VALUE_FLAGS.has(arg.slice(0, eqIndex))) {
      continue;
    }

    // Gabungan flag pendek seperti `-fsSL` atau `-sI`.
    if (!arg.startsWith("--") && arg.length >= 2) {
      const letters = arg.slice(1);
      if ([...letters].every((ch) => SAFE_CURL_BOOL_SHORT.has(ch))) continue;
    }

    // Flag tak dikenal atau pengubah (-d, -F, -T, -O, -K, --json, dst.) tidak lolos otomatis.
    return false;
  }

  return positional >= 1;
}

function isSafeReadOnlyIp(words: string[]): boolean {
  if (words[0] !== "ip" || words.length < 2) return false;
  let i = 1;
  while (i < words.length && (words[i] ?? "").startsWith("-")) {
    if (!SAFE_IP_FLAGS.has(words[i] ?? "")) return false;
    i += 1;
  }
  const obj = words[i];
  if (!obj || !SAFE_IP_OBJECTS.has(obj)) return false;
  const action = words[i + 1];
  if (action === undefined) return true;
  return SAFE_IP_ACTIONS.has(action);
}

function isSafeReadOnlySort(words: string[]): boolean {
  for (let i = 1; i < words.length; i += 1) {
    const arg = words[i] ?? "";
    if (arg === "--") break;
    if (arg === "-o" || arg === "--output" || arg.startsWith("--output=")) return false;
    if (arg === "--compress-program" || arg.startsWith("--compress-program=")) return false;
    if (!arg.startsWith("--") && arg.startsWith("-") && arg.slice(1).includes("o")) return false;
  }
  return true;
}

function isSafeReadOnlyUniq(words: string[]): boolean {
  let positional = 0;
  let endOptions = false;
  for (let i = 1; i < words.length; i += 1) {
    const arg = words[i] ?? "";
    if (endOptions || !arg.startsWith("-") || arg === "-") {
      positional += 1;
      continue;
    }
    if (arg === "--") {
      endOptions = true;
      continue;
    }
    if (arg === "-f" || arg === "-s" || arg === "-w" || arg === "--skip-fields" || arg === "--skip-chars" || arg === "--check-chars") {
      if (i + 1 >= words.length) return false;
      i += 1;
    }
  }
  // `uniq input output` menulis ke berkas kedua — hanya boleh stdin atau 1 berkas masukan.
  return positional <= 1;
}

function isSafeReadOnlyDate(words: string[]): boolean {
  let endOptions = false;
  for (let i = 1; i < words.length; i += 1) {
    const arg = words[i] ?? "";
    if (endOptions || !arg.startsWith("-") || arg === "-") {
      // Argumen non-flag selain `+FORMAT` menyetel jam sistem (`date MMDDhhmm`).
      if (!arg.startsWith("+")) return false;
      continue;
    }
    if (arg === "--") {
      endOptions = true;
      continue;
    }
    if (arg === "-s" || arg === "--set" || arg.startsWith("--set=")) return false;
    if (!arg.startsWith("--") && arg.slice(1).includes("s")) return false;
    if (arg === "-d" || arg === "--date" || arg === "-r" || arg === "--reference" || arg === "-f" || arg === "--file") {
      if (i + 1 >= words.length) return false;
      i += 1;
    }
  }
  return true;
}

function isSafeReadOnlySingleCommand(
  part: string,
  allowRules: string[],
  options: { allowRemoteExtras: boolean },
): { ok: boolean; isCd?: boolean } {
  const words = tokenizeShellWords(part, { rejectUnquotedDollar: false });
  if (!words || words.length === 0) return { ok: false };
  const cmd = words[0] ?? "";
  // Tolak prefix assignment variabel (`LD_PRELOAD=... cmd`) atau nama perintah dinamis (`$CMD`).
  if (!cmd || cmd.includes("=") || cmd.startsWith("$")) return { ok: false };

  // Pagar flag berbahaya untuk perintah yang sebenarnya ada di allow-list baca-saja.
  if (cmd === "find") {
    if (words.slice(1).some((arg) => /^-(?:delete|exec|execdir|ok|okdir|fprint.*|fls)$/.test(arg))) {
      return { ok: false };
    }
  } else if (cmd === "rg") {
    if (words.slice(1).some((arg) => arg === "--pre" || arg.startsWith("--pre=") || arg === "--pre-glob" || arg.startsWith("--pre-glob="))) {
      return { ok: false };
    }
  } else if (cmd === "git") {
    if (words.slice(1).some((arg) => arg === "--output" || arg.startsWith("--output=") || arg === "--output-directory" || arg.startsWith("--output-directory=") || arg === "--ext-diff")) {
      return { ok: false };
    }
  } else if (cmd === "journalctl") {
    if (words.slice(1).some((arg) => /^--(?:rotate|vacuum-.*|flush|relinquish-var|smart-relinquish-var|sync|update-catalog)(?:=|$)/.test(arg))) {
      return { ok: false };
    }
  } else if (cmd === "ss") {
    if (words.slice(1).some((arg) => arg === "--kill" || (!arg.startsWith("--") && arg.startsWith("-") && arg.slice(1).includes("K")))) {
      return { ok: false };
    }
  } else if (cmd === "docker" && words[1] === "compose" && words[2] === "config") {
    if (words.slice(3).some((arg) => arg === "-o" || arg === "--output" || arg.startsWith("--output="))) {
      return { ok: false };
    }
  } else if (cmd === "ip") {
    return { ok: isSafeReadOnlyIp(words) && matchBashRules(allowRules, part, "every") };
  } else if (cmd === "curl") {
    return { ok: allowRules.some((rule) => rule.startsWith("Bash(curl")) && isSafeReadOnlyCurl(words) };
  }

  if (options.allowRemoteExtras) {
    if (cmd === "cd") {
      return { ok: words.length === 2 && Boolean(words[1]), isCd: true };
    }
    if (cmd === "hostname") {
      return { ok: words.slice(1).every((arg) => SAFE_HOSTNAME_FLAGS.has(arg)) };
    }
    if (cmd === "date") {
      return { ok: isSafeReadOnlyDate(words) };
    }
    if (cmd === "sort") {
      return { ok: isSafeReadOnlySort(words) };
    }
    if (cmd === "uniq") {
      return { ok: isSafeReadOnlyUniq(words) };
    }
    if (matchBashRules(EXTRA_REMOTE_READ_ONLY, part, "every")) {
      return { ok: true };
    }
  }

  return { ok: matchBashRules(allowRules, part, "every") };
}

/**
 * Mengembalikan `true` jika perintah memuat minimal satu segmen `ssh` dan seluruh perintah jarak jauh
 * maupun segmen lokal yang dirangkai/di-pipe dengannya dipastikan murni read-only.
 */
export function isReadOnlySshAllowed(
  command: string,
  permissions: { allow: string[]; deny: string[] },
): boolean {
  const cleanOuter = stripSafeRedirectsAndCheckUnsafe(command);
  if (!cleanOuter) return false;
  const outerParts = splitCommand(cleanOuter);
  if (outerParts.length === 0) return false;

  let sawSsh = false;
  for (const segment of outerParts) {
    const words = tokenizeShellWords(segment, { rejectUnquotedDollar: false });
    if (!words || words.length === 0) return false;

    if (words[0] === "ssh" || words[0] === "timeout") {
      const remote = extractSafeSshRemoteCommand(segment);
      if (!remote) return false;
      const cleanRemote = stripSafeRedirectsAndCheckUnsafe(remote);
      if (!cleanRemote) return false;
      if (matchBashRules(permissions.deny, cleanRemote, "some")) return false;

      const remoteParts = splitCommand(cleanRemote);
      if (remoteParts.length === 0) return false;

      let hasNonCd = false;
      for (const remotePart of remoteParts) {
        const res = isSafeReadOnlySingleCommand(remotePart, permissions.allow, { allowRemoteExtras: true });
        if (!res.ok) return false;
        if (!res.isCd) hasNonCd = true;
      }
      if (!hasNonCd) return false;
      sawSsh = true;
      continue;
    }

    if (matchBashRules(permissions.deny, segment, "some")) return false;
    // Segmen lokal di sebelah `ssh` (mis. `ssh prod 'docker logs api' | grep ERROR | head -20`).
    const localRes = isSafeReadOnlySingleCommand(segment, permissions.allow, { allowRemoteExtras: false });
    if (!localRes.ok) return false;
  }

  return sawSsh;
}
