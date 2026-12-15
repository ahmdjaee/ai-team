/** Gate regresi frontend. Semua pemeriksaan memakai data lokal/mocks, tanpa model AI. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const checks = [
  "activity", "thread-items", "thread-scroll", "text-quote", "escape-stop",
  "sidebar", "inbox", "task-header", "button", "clipboard", "notifications", "diff", "accounts", "refactor-ui", "kanban",
];
for (const name of checks) {
  const script = `scripts/check-${name}.${name === "inbox" ? "tsx" : "ts"}`;
  const result = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8", timeout: 120_000 });
  if (result.error || result.status !== 0) {
    console.error(`GAGAL ${name}\n${result.stdout}\n${result.stderr}`);
    if (result.error) console.error(result.error.message);
    process.exit(1);
  }
  console.log(`LULUS ${name}`);
}
console.log(`${checks.length} pemeriksaan regresi lulus.`);
