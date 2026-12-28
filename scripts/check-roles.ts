/** Uji kontrak role yang hanya menilai (UI/UX, Reviewer). Deterministik, tanpa model: bun run check:roles */
import { readFileSync } from "node:fs";
import { CONFIG } from "../server/config.ts";
import { ANTIGRAVITY_CODE_DIR, PERSONAL_GEMINI_DIR } from "../server/protected.ts";
import { findingHeads, reportRounds, summaryOf, verdictOf } from "../server/recap.ts";
import { ARTIFACT_TOOLS, DENY_ALWAYS, ROLES, ROLE_IDS, permissionsFor, resolvePermissionMode } from "../server/roles.ts";
import { isReadOnlySshAllowed } from "../server/ssh-readonly.ts";
import { commandVerdict } from "../server/agent/guard.ts";
import { ACCEPTS_EDITS } from "../server/engines/antigravity/permissions.ts";
import { hasHiddenEffects, matchBashRules } from "../server/engines/antigravity/rules.ts";
import { titleOptions } from "../server/agent/titler.ts";
import { usageQueryOptions } from "../server/accounts/usage.ts";
import { findingStatusTools } from "../server/team/mcp.ts";
import { extractHandoffSummary, hasHandoffSummary, taskDir } from "../server/tasks.ts";
import type { RoleId } from "../server/types.ts";

let failed = 0;
function expect(name: string, actual: unknown, wanted: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "GAGAL"} ${name}${ok ? "" : ` — dapat ${JSON.stringify(actual)}, harusnya ${JSON.stringify(wanted)}`}`);
}

const WORKSPACE = "/srv/contoh";
const blocksWorkspace = (role: RoleId) => permissionsFor(role, WORKSPACE).deny.includes(`Edit(//srv/contoh/**)`);

expect("QA dilarang menyunting workspace", blocksWorkspace("qa"), true);
expect("UI/UX dilarang menyunting workspace", blocksWorkspace("uiux"), true);
expect("Reviewer dilarang menyunting workspace", blocksWorkspace("reviewer"), true);
expect("Engineer tetap boleh menyunting workspace", blocksWorkspace("engineer"), false);
expect("DevOps tetap boleh menyunting workspace", blocksWorkspace("devops"), false);

const uiux = ROLES.uiux;
expect("UI/UX memakai browser", uiux.usesBrowser, true);
expect("UI/UX menulis laporan", uiux.producesReport, true);
expect("UI/UX boleh memakai tool browser", uiux.permissions.allow.includes("mcp__browser__*"), true);
expect("UI/UX tidak boleh commit", uiux.permissions.deny.includes("Bash(git commit:*)"), true);
expect("konektor pribadi tetap diblokir", uiux.permissions.deny.includes("mcp__claude_ai_*"), true);
for (const role of ROLE_IDS) {
  // Larangan Artifact pemilik (halaman claude.ai) berlaku untuk semua bot, juga di mode Auto.
  const deny = permissionsFor(role, WORKSPACE).deny;
  expect(`${role}: tool Artifact ditolak`, ["Artifact", "ArtifactComments", "ArtifactData"].every((tool) => deny.includes(tool)), true);
}
expect(
  "DENY_ALWAYS (juga dipakai panel Tanya & kurator) menolak Artifact",
  ["Artifact", "ArtifactComments", "ArtifactData"].every((tool) => DENY_ALWAYS.includes(tool)),
  true,
);
// Rule path dengan glob di bawah /proc mengembang ke setiap proses (/proc/<pid>/…, /proc/<pid>/task/<tid>/…)
// saat sandbox Bash menyala: puluhan ribu argumen bwrap, batasnya 9000, dan semua Bash bot gagal.
expect(
  "DENY_ALWAYS tanpa rule glob di bawah /proc",
  DENY_ALWAYS.filter((rule) => /\(\/\/proc\/.*[*?]/.test(rule)),
  [],
);
for (const role of ROLE_IDS) {
  const deny = ROLES[role].permissions.deny;
  const guarded =
    deny.includes(`Edit(/${CONFIG.antigravity.dir}/**)`) &&
    deny.includes(`Read(/${CONFIG.antigravity.dir}/**)`) &&
    deny.includes(`Read(/${PERSONAL_GEMINI_DIR}/**)`) &&
    deny.includes(`Edit(/${ANTIGRAVITY_CODE_DIR}/**)`);
  expect(`${role}: data & kode pagar Antigravity diblokir`, guarded, true);
  const accounts =
    deny.includes(`Read(/${CONFIG.accountsDir}/**)`) &&
    deny.includes(`Write(/${CONFIG.accountsDir}/**)`) &&
    deny.includes(`Edit(/${CONFIG.accountsDir}/**)`) &&
    deny.includes(`Read(/${CONFIG.browserSessionsDir}/**)`) &&
    deny.includes(`Write(/${CONFIG.browserSessionsDir}/**)`) &&
    deny.includes(`Edit(/${CONFIG.browserSessionsDir}/**)`) &&
    deny.includes(`Read(/${CONFIG.dataDir}/accounts.json)`);
  expect(`${role}: akun AI & profil sesi browser milik app diblokir`, accounts, true);
}
// Sesi pemberi judul otomatis juga sesi Claude milik app: aturan Artifact di CLAUDE.md berlaku.
const titleSession = titleOptions(new AbortController());
const titleDeny = (titleSession.settings as { permissions?: { deny?: string[] } } | undefined)?.permissions?.deny ?? [];
expect("judul otomatis: Artifact disembunyikan", ARTIFACT_TOOLS.every((tool) => titleSession.disallowedTools?.includes(tool)), true);
expect("judul otomatis: DENY_ALWAYS dipasang", DENY_ALWAYS.every((tool) => titleDeny.includes(tool)), true);
expect("judul otomatis: tanpa tool", titleSession.tools, []);
expect("judul otomatis: tanpa transcript", titleSession.persistSession, false);

const usageSession = usageQueryOptions(new AbortController());
const usageDeny = (usageSession.settings as { permissions?: { deny?: string[] } } | undefined)?.permissions?.deny ?? [];
expect("pembaca /usage: Artifact disembunyikan", ARTIFACT_TOOLS.every((tool) => usageSession.disallowedTools?.includes(tool)), true);
expect("pembaca /usage: Artifact & konektor ditolak", DENY_ALWAYS.every((rule) => usageDeny.includes(rule)), true);

expect("mode ask memakai acceptEdits untuk report.md", resolvePermissionMode(uiux, "ask"), "acceptEdits");
expect("mode readonly memakai plan", resolvePermissionMode(uiux, "readonly"), "plan");

const toolNames = (role: RoleId) => findingStatusTools("T-TIDAK-ADA", role).map((item) => item.name);
expect("UI/UX tidak bisa mengubah status temuan", toolNames("uiux"), []);
expect("QA tetap punya finding_retest", toolNames("qa"), ["finding_retest"]);
expect("Engineer tetap punya finding_report_fixed", toolNames("engineer"), ["finding_report_fixed"]);
expect("DevOps tetap punya finding_report_fixed", toolNames("devops"), ["finding_report_fixed"]);
// Yang memperbaiki tidak memverifikasi: Reviewer tidak pernah memperbaiki, jadi ia me-review ulang temuan kode.
expect("Reviewer punya finding_retest, bukan finding_report_fixed", toolNames("reviewer"), ["finding_retest"]);
const retestText = (role: RoleId) => findingStatusTools("T-TIDAK-ADA", role)[0]?.description ?? "";
expect("finding_retest Reviewer khusus temuan kode", /review ulang/.test(retestText("reviewer")) && /QA/.test(retestText("reviewer")), true);
expect("finding_retest QA tidak berubah", retestText("qa").startsWith("Catat hasil uji ulang satu temuan register."), true);

expect("persona termuat", uiux.persona.startsWith("# Peran Anda: Senior UI/UX Designer"), true);

// ---------- DevOps ----------
const devops = ROLES.devops;
const devopsPerms = permissionsFor("devops", WORKSPACE);
expect("DevOps: allow-list statis tidak memakai Bash(ssh:*) bebas", devopsPerms.allow.some((rule) => /^Bash\(ssh\b/.test(rule)), false);
expect(
  "DevOps: contoh perintah read-only di persona sesuai allow-list",
  ["cat", "ls", "systemctl status", "docker ps", "journalctl"].every((cmd) => devopsPerms.allow.includes(`Bash(${cmd}:*)`)),
  true,
);
expect("DevOps: persona menyebut read-only lewat ssh tanpa sudo/redirect", /read-only[^.\n]*`ssh`/.test(devops.persona), true);

for (const cmd of [
  "ssh prod 'systemctl status nginx'",
  "ssh -p 2222 -i ~/.ssh/id_ed25519 -o ConnectTimeout=5 -o StrictHostKeyChecking=no deploy@10.0.0.5 'docker ps && docker logs --tail 50 api'",
  'ssh prod "cd /var/www/app && git status && git log -n 5"',
  "ssh prod 'journalctl -u nginx -n 100 --no-pager 2>&1 | grep -i error | tail -20 || true'",
  "ssh prod 'cat /etc/nginx/nginx.conf 2>/dev/null' | grep server_name | head -20",
  "ssh prod 'curl -s -o /dev/null -w \"%{http_code}\" http://127.0.0.1:3000/health'",
  "ssh prod 'curl -fsSI https://example.com'",
  "ssh prod 'ip -br addr show && df -h && free -m && uptime && hostname -f'",
  "ssh prod 'pm2 status && docker compose ps'",
  "ssh -J bastion -qTn deploy@app 'nginx -t 2>&1'",
  "ssh prod 'echo \"=== logs ===\" && tail -n 30 /var/log/app.log'",
]) {
  expect(`DevOps SSH read-only lolos: ${cmd}`, isReadOnlySshAllowed(cmd, devopsPerms), true);
}

for (const cmd of [
  "ssh prod",
  "ssh prod 'cd /var/www'",
  "ssh prod 'systemctl restart nginx'",
  "ssh prod 'rm -rf /tmp/x'",
  "ssh prod 'touch /tmp/a'",
  "ssh prod 'bash -c \"ls\"'",
  "ssh prod 'cat /etc/hosts | tee /tmp/b'",
  "ssh prod 'sudo cat /var/log/auth.log'",
  "ssh prod 'cat /etc/hosts > /tmp/pwn'",
  "ssh prod 'ls 2>/tmp/err'",
  "ssh prod 'cat /etc/hosts' > /tmp/local",
  "ssh prod 'echo $(whoami)'",
  "ssh prod 'echo `id`'",
  "ssh prod '(ls)'",
  "ssh prod 'ls &'",
  'ssh prod "$CMD"',
  "ssh $HOST 'ls'",
  "ssh prod 'ssh prod2 \"ls\"'",
  "ssh -o ProxyCommand='touch /tmp/pwn' prod 'ls'",
  "ssh -o LocalCommand='id' prod 'ls'",
  "ssh -o RemoteCommand='rm -rf /' prod 'ls'",
  "ssh -L 8080:localhost:80 prod 'ls'",
  "ssh -F /tmp/cfg prod 'ls'",
  "ssh -A prod 'ls'",
  "ssh prod 'find /var -delete'",
  "ssh prod 'find /var -exec rm {} \\;'",
  "ssh prod 'rg --pre sh x .'",
  "ssh prod 'git log --output=/tmp/x'",
  "ssh prod 'curl -s -X POST http://localhost/reset'",
  "ssh prod 'curl -s -d a=1 http://localhost/reset'",
  "ssh prod 'curl -s -o /tmp/x http://localhost'",
  "ssh prod 'ip route add 10.0.0.0/8 via 10.0.0.1'",
  "ssh prod 'journalctl --vacuum-time=1d'",
  "ssh prod 'ss -K dst 1.2.3.4'",
  "ssh prod 'hostname evil'",
  "ssh prod 'date 01010000'",
  "ssh prod 'date -s \"2026-01-01\"'",
  "ssh prod 'sort -o /tmp/out /etc/hosts'",
  "ssh prod 'sort --compress-program=sh /etc/hosts'",
  "ssh prod 'uniq /etc/hosts /tmp/out'",
  "ssh prod 'docker compose config -o /tmp/out.yml'",
  "ssh prod cat 'a; rm -rf /'",
  "ssh prod 'ls' && rm /tmp/x",
]) {
  expect(`DevOps SSH non-readonly tetap minta approval: ${cmd}`, isReadOnlySshAllowed(cmd, devopsPerms), false);
}

// ---------- Reviewer ----------
const reviewer = ROLES.reviewer;
const reviewerPerms = permissionsFor("reviewer", WORKSPACE);
expect("Reviewer tanpa browser", [reviewer.usesBrowser, reviewer.permissions.allow.includes("mcp__browser__*")], [false, false]);
expect("Reviewer menulis laporan", reviewer.producesReport, true);
expect("Reviewer: mode ask tetap acceptEdits untuk report.md", resolvePermissionMode(reviewer, "ask"), "acceptEdits");
expect("Reviewer: mode readonly memakai plan", resolvePermissionMode(reviewer, "readonly"), "plan");
expect(
  "Reviewer: git baca-saja tanpa kartu",
  ["status", "diff", "log", "show", "blame", "rev-parse"].every((sub) => reviewerPerms.allow.includes(`Bash(git ${sub}:*)`)),
  true,
);
expect(
  "Reviewer: alat baca shell untuk mesin tanpa Grep/Glob",
  ["ls", "grep", "rg", "head", "tail", "wc"].every((cmd) => reviewerPerms.allow.includes(`Bash(${cmd}:*)`)),
  true,
);
expect(
  "Reviewer: git yang mengubah working tree/index/branch/remote ditolak",
  ["add", "commit", "push", "pull", "checkout", "switch", "restore", "reset", "stash", "clean", "merge", "rebase", "cherry-pick", "revert", "apply"].filter(
    (sub) => !reviewerPerms.deny.includes(`Bash(git ${sub}:*)`),
  ),
  [],
);
expect("Reviewer: jalan memutar git -C ditolak", reviewerPerms.deny.includes("Bash(git -C:*)"), true);
expect("Reviewer: rm ditolak", reviewerPerms.deny.includes("Bash(rm:*)"), true);
// Bandingkan awalan per kata (seperti kedua mesin mencocokkan `:*`), bukan string persis: `Bash(git:*)` di allow
// akan menelan semua deny git, sedangkan `git merge` tidak menyentuh `git merge-base`.
const bashPrefix = (rule: string) => /^Bash\((.*):\*\)$/.exec(rule)?.[1];
const allowPrefixes = reviewerPerms.allow.map(bashPrefix).filter((prefix): prefix is string => Boolean(prefix));
const denyPrefixes = reviewerPerms.deny.map(bashPrefix).filter((prefix): prefix is string => Boolean(prefix));
expect(
  "Reviewer: tidak ada awalan allow yang menelan atau tumpang tindih dengan deny",
  allowPrefixes.filter((allow) => denyPrefixes.some((deny) => deny === allow || deny.startsWith(`${allow} `) || allow.startsWith(`${deny} `))),
  [],
);
// `find` bisa -delete/-exec, jadi tidak di-allow. `git branch` di-allow untuk mendaftar branch; bentuk yang mengubah
// ditolak pagar keras (readonly-repo.ts) di semua mode, jadi allow-list tidak membuka jalan ke sana.
expect("Reviewer: allow tidak memuat find", reviewerPerms.allow.filter((rule) => /^Bash\(find\b/.test(rule)), []);
expect(
  "Reviewer: git branch yang mengubah tetap ditolak pagar keras",
  ["git branch -D feat/x", "git branch baru", "git branch -m lama baru", "git branch --set-upstream-to=origin/x"].map(
    (command) => commandVerdict("T-TIDAK-ADA", "reviewer", command).decision,
  ),
  ["deny", "deny", "deny", "deny"],
);
expect("Reviewer: konektor pribadi & Artifact ditolak", DENY_ALWAYS.every((rule) => reviewerPerms.deny.includes(rule)), true);
expect("persona Reviewer termuat", reviewer.persona.startsWith("# Peran Anda: Senior Code Reviewer"), true);
// Pagar keras: semua bentuk commit Reviewer ditolak, termasuk lewat -C yang lolos dari deny awalan.
expect("Reviewer: git -C <ws> commit ditolak pagar keras", commandVerdict("T-TIDAK-ADA", "reviewer", 'git -C /srv/contoh commit -m "fix: x"').decision, "deny");
expect("Reviewer: git diff lolos pagar keras", commandVerdict("T-TIDAK-ADA", "reviewer", "git diff HEAD --stat").decision, "pass");
expect("QA: perilaku commit tidak berubah", commandVerdict("T-TIDAK-ADA", "qa", 'git -C /srv/contoh commit -m "fix: x"').decision, "pass");
// Bentuk-bentuk yang lolos dari deny awalan; tabel lengkapnya di check:policy.
for (const command of ['git -P commit -m "fix: x"', "git --no-pager stash", 'env git checkout -- a.ts', 'bash -c "git reset --hard"', "git bisect start", "rg --pre rm x ."]) {
  expect(`Reviewer: pagar keras menolak \`${command}\``, commandVerdict("T-TIDAK-ADA", "reviewer", command).decision, "deny");
}
expect("QA: pagar Reviewer tidak berlaku", commandVerdict("T-TIDAK-ADA", "qa", "git --no-pager stash").decision, "pass");
// Kedua mesin harus sepakat soal siapa yang menyunting berkas tanpa bertanya di mode ask.
expect("ACCEPTS_EDITS Antigravity = role acceptEdits", [...ACCEPTS_EDITS].sort(), ["engineer", "qa", "reviewer", "uiux"]);
expect("ACCEPTS_EDITS memuat Reviewer (report.md tanpa kartu di Gemini)", ACCEPTS_EDITS.includes("reviewer"), true);

// Daftar role di web tidak ditangkap typecheck, jadi diperiksa dari sumbernya.
const webSource = (path: string) => readFileSync(new URL(`../web/${path}`, import.meta.url), "utf8");
// ROLE_SHORT, ROLE_CODE, dan ROLE_TONE bertipe Record<RoleId, …> (dijaga typecheck); daftar lain harus diturunkan dari ROLE_SHORT.
expect("ROLE_SHORT web memuat Reviewer", /reviewer: "Reviewer"/.test(webSource("api.ts")), true);
expect(
  "avatar Reviewer RV ungu",
  /reviewer: "RV"/.test(webSource("lib/sidebar.ts")) &&
    /reviewer: \{ ink: "text-tag-purple-ink", surface: "bg-tag-purple" \}/.test(webSource("lib/role-presentation.ts")),
  true,
);
expect("ROLE_IDS web diturunkan dari ROLE_SHORT", /ROLE_IDS = Object\.keys\(ROLE_SHORT\)/.test(webSource("lib/paths.ts")), true);
expect("filter daftar tugas diturunkan dari ROLE_SHORT", /Object\.entries\(ROLE_SHORT\)/.test(webSource("components/TaskList.tsx")), true);
expect("label operan di thread memakai ROLE_SHORT", !/ROLE_LABEL/.test(webSource("components/TaskThread.tsx")), true);
const styles = webSource("styles.css");
expect(
  "token ungu ada di tema terang, gelap (media & data-theme), dan @theme",
  [(styles.match(/--tag-purple-bg:/g) ?? []).length, (styles.match(/--tag-purple-ink:/g) ?? []).length, /--color-tag-purple: var\(--tag-purple-bg\)/.test(styles), /--color-tag-purple-ink: var\(--tag-purple-ink\)/.test(styles)],
  [3, 3, true, true],
);

// Laporan mengikuti template persona, jadi mesin rekap harus membacanya tanpa perubahan.
const REPORT = `# Laporan UI/UX — Audit checkout

- **Tanggal:** 2026-11-07 10:00
- **Target:** /checkout
- **Lingkungan:** 390×844, 1440×900
- **Hasil:** LULUS DENGAN CATATAN

## Ringkasan
Alur selesai, tetapi tombol utama tidak terbaca di ponsel.

## Layar yang diaudit
| Layar / state | Viewport | Hasil | Bukti |
|---------------|----------|-------|-------|
| Checkout | 390×844 | ada temuan | \`./assets/checkout-390.png\` |

## Temuan
### T-1 · Kontras tombol bayar rendah · major · ref F-012
- **Lokasi:** checkout, 390×844
- **Masalah:** teks sulit dibaca
- **Dasar:** WCAG 1.4.3
- **Bukti:** kontras 3,2:1 dari inspect

### T-2 · Label kupon tidak konsisten · minor
- **Lokasi:** checkout

## Spesifikasi untuk Engineer
### S-1 · Ganti warna tombol · menangani T-1
- **File:** \`web/Pay.tsx:12\`

## Tidak teraudit / terblokir
tidak ada

## Rekomendasi
Perbaiki T-1 lebih dulu.
`;

expect("verdict terbaca", verdictOf(REPORT), { text: "LULUS DENGAN CATATAN", tone: "warn" });
const heads = findingHeads(REPORT);
expect(
  "temuan terbaca, spesifikasi tidak ikut",
  heads.map((head) => [head.id, head.severity, head.ref]),
  [
    ["T-1", "major", "F-012"],
    ["T-2", "minor", undefined],
  ],
);

const appended = `${REPORT}\n## Audit UI/UX — UI/UX Designer · 2026-11-08\n\n- **Hasil:** LULUS\n\n### Temuan\ntidak ada\n`;
const rounds = reportRounds(appended);
expect("bagian tambahan jadi putaran baru", rounds.length, 2);
expect("verdict memakai bagian terakhir", verdictOf(appended)?.text, "LULUS");

// ---------- laporan Reviewer ----------
// Fixture mengikuti template server/prompts/reviewer.md; mesin rekap harus membacanya tanpa perubahan.
const REVIEW = `# Laporan Code Review — Review validasi kupon

- **Tanggal:** 2026-11-25 09:00
- **Lingkup:** perubahan belum di-commit
- **Basis:** main @ a1b2c3d
- **Hasil:** PERLU PERBAIKAN

## Ringkasan
Validasi kupon baru bisa dilewati lewat nilai negatif.

## Berkas yang di-review
| Berkas | Perubahan | Hasil |
|--------|-----------|-------|
| \`app/coupon_service.py\` | +12 −3 | ada temuan |

## Temuan
### T-1 · Diskon negatif lolos validasi · major
- **Lokasi:** \`app/coupon_service.py:42\`
- **Masalah:** amount -10 diterima
- **Dampak:** total belanja bertambah
- **Bukti:** cabang if hanya memeriksa > 100
- **Saran perbaikan:** tolak amount < 0

### T-2 · Util format rupiah ditulis ulang · minor · ref F-007
- **Lokasi:** \`app/coupon_service.py:80\`

## Status temuan register
tidak ada yang relevan dengan lingkup ini

## Catatan non-blocking
Nama variabel tmp kurang jelas.

## Tidak di-review
tidak ada

## Rekomendasi
Perbaiki T-1 lebih dulu.
`;

expect("Reviewer: verdict PERLU PERBAIKAN bernada bad", verdictOf(REVIEW), { text: "PERLU PERBAIKAN", tone: "bad" });
expect(
  "Reviewer: temuan terbaca, catatan non-blocking tidak ikut",
  findingHeads(REVIEW).map((head) => [head.id, head.severity, head.ref]),
  [
    ["T-1", "major", undefined],
    ["T-2", "minor", "F-007"],
  ],
);
expect("Reviewer: laporan baru satu putaran", reportRounds(REVIEW).length, 1);
const withNotes = REVIEW.replace("**Hasil:** PERLU PERBAIKAN", "**Hasil:** DISETUJUI DENGAN CATATAN");
expect("DISETUJUI DENGAN CATATAN tidak terbaca sebagai DISETUJUI", verdictOf(withNotes), { text: "DISETUJUI DENGAN CATATAN", tone: "warn" });
const rereview = `${REVIEW}\n## Review ulang — Code Reviewer · 2026-11-26\n\n- **Hasil:** DISETUJUI\n\n### Status temuan register\ntidak ada yang relevan dengan lingkup ini\n\n### Temuan\ntidak ada\n`;
expect("Reviewer: review ulang jadi putaran baru", reportRounds(rereview).length, 2);
expect("Reviewer: verdict review ulang yang berlaku", verdictOf(rereview), { text: "DISETUJUI", tone: "good" });
// Operan Engineer → Reviewer: bagian Reviewer ditambahkan di laporan Engineer yang sudah ada.
const afterEngineer = `# Laporan Engineer — Kupon\n\n- **Hasil:** SELESAI\n\n## Ringkasan\nValidasi kupon ditambah.\n\n## Code Review — Code Reviewer · 2026-11-25\n\n- **Hasil:** PERLU PERBAIKAN\n\n### Temuan\n#### T-1 · Diskon negatif lolos validasi · major\n- **Lokasi:** app/coupon.py:42\n`;
expect("Reviewer: bagian setelah Engineer jadi putaran sendiri", reportRounds(afterEngineer).length, 2);
expect("Reviewer: verdict setelah Engineer", verdictOf(afterEngineer)?.text, "PERLU PERBAIKAN");
expect("Reviewer: temuan di bagian tambahan terbaca", findingHeads(afterEngineer).map((head) => head.id), ["T-1"]);
// Setiap verdict yang dijanjikan persona harus dikenali mesin rekap.
for (const word of ["DISETUJUI DENGAN CATATAN", "PERLU PERBAIKAN", "TERBLOKIR", "DISETUJUI"]) {
  expect(`persona Reviewer: verdict ${word} ada dan dikenali`, [reviewer.persona.includes(word), verdictOf(`- **Hasil:** ${word}`)?.text], [true, word]);
}
expect(
  "persona Reviewer: heading bagian tambahan memakai judul role",
  [reviewer.persona.includes(`## Code Review — ${reviewer.title} · <tanggal>`), reviewer.persona.includes(`## Review ulang — ${reviewer.title} · <tanggal>`)],
  [true, true],
);

// ---------- persona Reviewer: lingkup dari chat, fleksibel ----------
const reviewerPersona = reviewer.persona;
expect(
  "persona Reviewer: pembanding tidak di-hardcode ke main",
  /git (?:diff|log)[^`\n]*\bmain\b|\bmain\.\./.test(reviewerPersona),
  false,
);
expect(
  "persona Reviewer: lingkup perubahan, perubahan dibanding branch pilihan, branch vs branch, dan commit",
  ["review perubahan", "review perubahan dibanding develop", "review branch feat/x dibanding release/2.1", "review commit abc123"].map((phrase) =>
    reviewerPersona.includes(phrase),
  ),
  [true, true, true, true],
);
// Perintah git yang disarankan persona harus benar-benar bisa dijalankan Reviewer: lolos pagar keras, dan yang di
// langkah kerja juga lolos allow-list tanpa kartu. Kalau persona menyarankan perintah yang diblokir, model akan
// mentok di tengah review.
const PLACEHOLDERS: Record<string, string> = {
  "<branch>": "feat/x",
  "<pembanding>": "develop",
  "<kandidat>": "develop",
  "<hash>": "abc123",
  "<a>": "abc123",
  "<b>": "def456",
  "<ref>": "feat/x",
  "<path>": "src/a.ts",
  "<pola>": "kupon",
  "<run_dir>": taskDir("T-TIDAK-ADA"),
};
/** Contoh yang disebut persona justru sebagai larangan. */
const FORBIDDEN_EXAMPLES = new Set(["git -C", "git -c", "git fetch"]);
const gitSpans = (text: string) =>
  [...text.matchAll(/`([^`\n]+)`/g)]
    .map((match) => match[1] ?? "")
    .filter((span) => /^git(?: |$)/.test(span))
    .map((span) => Object.entries(PLACEHOLDERS).reduce((filled, [key, value]) => filled.replaceAll(key, value), span));
const personaCommands = gitSpans(reviewerPersona);
expect("persona Reviewer: perintah git terbaca dari persona", personaCommands.length >= 20, true);
expect("persona Reviewer: semua placeholder perintah git dikenal tes", personaCommands.filter((command) => /<[^>]+>/.test(command)), []);
expect(
  "persona Reviewer: semua perintah git yang disarankan lolos pagar keras",
  personaCommands.filter((command) => !FORBIDDEN_EXAMPLES.has(command) && commandVerdict("T-TIDAK-ADA", "reviewer", command).decision !== "pass"),
  [],
);
const workflowSection = reviewerPersona.split("\n## ").find((part) => part.startsWith("Cara kerja\n")) ?? "";
const workflowCommands = gitSpans(workflowSection);
expect("persona Reviewer: langkah kerja memuat perintah git", workflowCommands.length >= 15, true);
expect(
  "persona Reviewer: perintah git di langkah kerja jalan tanpa kartu di mode Minta approval",
  workflowCommands.filter((command) => hasHiddenEffects(command) || !matchBashRules(reviewerPerms.allow, command, "every")),
  [],
);
// Laporan proporsional: hanya bagian wajib, tetap terbaca mesin rekap.
const SHORT_REVIEW = `# Laporan Code Review — Helper tanggal

- **Tanggal:** 2026-11-25 10:00
- **Lingkup:** perubahan feat/tanggal sejak bercabang dari develop, termasuk yang belum di-commit; pembanding tidak disebut, dipilih titik cabang terdekat
- **Basis:** feat/tanggal @ 9f8e7d6; pembanding develop @ 1a2b3c4
- **Hasil:** DISETUJUI DENGAN CATATAN

## Ringkasan
Helper tanggal baru benar untuk zona waktu lokal; satu fungsi format ditulis ulang.

## Temuan
### T-1 · Format tanggal menduplikasi util yang ada · minor
- **Lokasi:** \`src/date.ts:12\`
`;
expect(
  "Reviewer: laporan ringkas (hanya bagian wajib) tetap terbaca",
  [verdictOf(SHORT_REVIEW)?.text, findingHeads(SHORT_REVIEW).map((head) => head.id), summaryOf(SHORT_REVIEW)?.startsWith("Helper tanggal baru")],
  ["DISETUJUI DENGAN CATATAN", ["T-1"], true],
);
const CLEAN_REVIEW = "# Laporan Code Review — Kupon\n\n- **Lingkup:** commit a1b2c3d\n- **Hasil:** DISETUJUI\n\n## Ringkasan\nTidak ada masalah.\n\n## Temuan\ntidak ada temuan\n";
expect("Reviewer: laporan tanpa temuan", [verdictOf(CLEAN_REVIEW)?.text, findingHeads(CLEAN_REVIEW).length], ["DISETUJUI", 0]);
expect(
  "Reviewer: effort bawaan xhigh (kalau EFFORT_REVIEWER tidak diisi)",
  CONFIG.effort.reviewer,
  process.env.EFFORT_REVIEWER ? CONFIG.effort.reviewer : "xhigh",
);

// Laporan chat Engineer = satu bagian "## Ringkasan serah terima" yang mudah dibaca, bukan ringkasan ganda.
const engineerPersona = ROLES.engineer.persona;
const chatTemplate = engineerPersona.match(/```markdown\n(## Ringkasan serah terima\n[\s\S]*?)```/)?.[1] ?? "";
expect("persona Engineer: template chat diawali Ringkasan serah terima", chatTemplate.length > 0, true);
expect("persona Engineer: format chat lama (**Ringkasan** —) sudah hilang", engineerPersona.includes("**Ringkasan** —"), false);
expect(
  "persona Engineer: template chat memuat semua bagian, berurutan",
  ["### Temuan", "### Perlu jawaban Anda", "### Perubahan", "### Verifikasi", "### Langkah berikutnya"].map((head) => chatTemplate.indexOf(head)).every((at, i, all) => at > 0 && (i === 0 || at > (all[i - 1] ?? -1))),
  true,
);
expect(
  "persona Engineer: kode wajib ditulis sebagai kode, tanpa tautan file://",
  [engineerPersona.includes("Semua yang berupa kode ditulis sebagai kode"), engineerPersona.includes("Jangan pakai tautan `file://`")],
  [true, true],
);
expect("template chat Engineer terbaca sebagai ringkasan serah terima", hasHandoffSummary(chatTemplate), true);
const engineerChat = [
  "Selesai dikerjakan, tapi ada satu hal yang perlu Anda putuskan.",
  "",
  "## Ringkasan serah terima",
  "",
  "Belum ada berkas yang diubah karena tugas ini berjalan di mode Hanya baca.",
  "",
  "### Rencana perubahan",
  "- `V2PeriodReportService.php`: ganti kolom Type jadi Segmen dan Sub-Segmen",
  "",
  "### Verifikasi",
  "```",
  "./vendor/bin/phpunit tests/Unit/V2PeriodReportRowTest.php",
  "```",
  "",
  "### Langkah berikutnya",
  "1. Buka izin tulis untuk tugas ini (Anda)",
].join("\n");
const handoff = extractHandoffSummary(engineerChat);
expect("serah terima Engineer dimulai dari kalimat status", handoff.split("\n")[0], "Belum ada berkas yang diubah karena tugas ini berjalan di mode Hanya baca.");
expect(
  "serah terima Engineer membawa sub-bagian dan blok kode sampai akhir",
  [handoff.includes("```\n./vendor/bin/phpunit"), handoff.endsWith("1. Buka izin tulis untuk tugas ini (Anda)"), handoff.includes("putuskan")],
  [true, true, false],
);

console.log(failed === 0 ? "\nSemua kasus sesuai harapan" : `\n${failed} kasus GAGAL`);
if (failed > 0) process.exitCode = 1;
