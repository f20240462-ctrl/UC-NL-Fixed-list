// Checks the Fix List AI against 40 hand-labelled home problems, and the bundling/prompting code
// against fixed scenarios. Run from the site folder:
//
//   node scripts/eval-fixlist.mjs            # offline rules only (no key needed)
//   node scripts/eval-fixlist.mjs --ai       # also the AI (reads GEMINI_API_KEY / GROQ_API_KEY / LLM_MODEL from ../.env)
//
// Writes public/data/fixlist_eval.json, which the prototype page shows under "How we check the AI".
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SYSTEM, nudge, plan, ruleParse, validateJobs } from "../public/assets/fixlist-core.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const useAI = process.argv.includes("--ai");

// load ../.env (the Python engine's) so the same keys work here
const envFile = path.join(root, "..", ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const { chatJSON, configured } = await import("../lib/llm.js");

const { cases } = JSON.parse(fs.readFileSync(path.join(root, "eval", "fixlist_eval.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// pair each expected job with the best unused predicted job (same trade first)
function score(expected, predicted) {
  const used = new Set(), pairs = [];
  for (const e of expected) {
    let best = -1, bestS = -1;
    predicted.forEach((p, i) => {
      if (used.has(i)) return;
      const s = (p.trade === e.trade) * 2 + (p.urgency === e.urgency) + (p.payer === e.payer);
      if (s > bestS) { best = i; bestS = s; }
    });
    if (best >= 0) { used.add(best); pairs.push([e, predicted[best]]); } else pairs.push([e, null]);
  }
  return pairs;
}

async function run(name, parse) {
  const t = { cases: 0, count_ok: 0, jobs: 0, trade: 0, payer: 0, urgency: 0, urgent_total: 0, urgent_caught: 0, false_urgent: 0, invented: 0, errors: 0 };
  const misses = [];
  for (const c of cases) {
    let pred;
    try { pred = await parse(c); } catch (e) { t.errors++; pred = []; misses.push({ id: c.id, note: c.note, problem: "error: " + String(e.message).slice(0, 80) }); }
    t.cases++;
    if (pred.length === c.expected.length) t.count_ok++;
    t.invented += Math.max(0, pred.length - c.expected.length);
    for (const [e, p] of score(c.expected, pred)) {
      t.jobs++;
      if (e.urgency === "urgent") { t.urgent_total++; if (p?.urgency === "urgent") t.urgent_caught++; }
      if (!p) { misses.push({ id: c.id, note: c.note, problem: `missed a ${e.trade} job` }); continue; }
      if (e.urgency !== "urgent" && p.urgency === "urgent") t.false_urgent++;
      for (const f of ["trade", "payer", "urgency"]) {
        if (p[f] === e[f]) t[f]++;
        else misses.push({ id: c.id, note: c.note, problem: `${f}: expected ${e[f]}, got ${p[f]}` });
      }
    }
    if (name === "ai") await sleep(2500); // stay under free-tier per-minute limits
  }
  const r = (k, n) => ({ k: t[k], n, share: n ? +(t[k] / n).toFixed(3) : null });
  return {
    method: name, cases: t.cases, errors: t.errors,
    job_count_right: r("count_ok", t.cases), trade: r("trade", t.jobs), who_fixes: r("payer", t.jobs), urgency: r("urgency", t.jobs),
    urgent_recall: r("urgent_caught", t.urgent_total), false_urgent: t.false_urgent, invented_jobs: t.invented,
    misses: misses.slice(0, 25),
  };
}

// deterministic checks of the decisions made in code
function decisionTests() {
  const job = (o) => ({ id: Math.random(), title: "x", said: "", trade: "plumber", payer: "you", urgency: "can_wait", size: "small", status: "open", ...o });
  const tests = [
    ["2 small plumber jobs: hold and stay quiet", () => !nudge([job(), job()]).show],
    ["3 small plumber jobs: worth a visit, nudge", () => plan([job(), job(), job()]).visits[0].worth && nudge([job(), job(), job()]).show],
    ["1 large job alone is worth a visit", () => plan([job({ size: "large" })]).visits[0].worth],
    ["urgent job is never held, even with 1 item", () => nudge([job({ urgency: "urgent" })]).kind === "urgent"],
    ["landlord job is never offered as a UC visit", () => plan([job({ payer: "landlord" }), job({ payer: "landlord" }), job({ payer: "landlord" })]).visits.length === 0],
    ["do-it-yourself job is not bundled", () => plan([job({ payer: "diy" })]).visits.length === 0],
    ["different trades are not bundled together", () => plan([job(), job({ trade: "electrician" }), job({ trade: "carpenter" })]).visits.every((v) => !v.worth)],
    ["removed jobs don't count toward a visit", () => !plan([job(), job(), job({ status: "not_needed" })]).visits[0].worth],
    ["owned home: AI 'landlord' label is turned back into 'you'", () => validateJobs({ jobs: [{ title: "Damp wall", payer: "landlord", trade: "painting", urgency: "can_wait", size: "small" }] }, { rented: false })[0].payer === "you"],
    ["values outside the schema fall back safely", () => validateJobs({ jobs: [{ title: "x", trade: "astrologer", urgency: "now!!", payer: "?", size: "huge" }] })[0].trade === "other"],
  ];
  return tests.map(([name, fn]) => { let pass = false; try { pass = !!fn(); } catch { pass = false; } return { name, pass }; });
}

const results = { run_at: new Date().toISOString(), cases: cases.length, decisions: decisionTests(), methods: [] };
results.methods.push(await run("rules", async (c) => validateJobs(ruleParse(c.note, { rented: c.rented }), { rented: c.rented })));
if (useAI) {
  if (!configured()) console.log("No LLM key found (set it in ../.env); skipping the AI run.");
  else results.methods.push(await run("ai", async (c) => validateJobs(
    await chatJSON(SYSTEM, `Home: ${c.rented ? "rented" : "owned"}.\nCustomer's note:\n"""${c.note}"""`, 3000), { rented: c.rented })));
}

const out = path.join(root, "public", "data", "fixlist_eval.json");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(results, null, 1));

const pct = (x) => (x.share === null ? "-" : `${x.k} of ${x.n} (${Math.round(x.share * 100)}%)`);
console.log(`Decision rules: ${results.decisions.filter((d) => d.pass).length} of ${results.decisions.length} pass`);
for (const d of results.decisions.filter((d) => !d.pass)) console.log("  FAIL:", d.name);
for (const m of results.methods) {
  console.log(`\n${m.method.toUpperCase()}  (${m.cases} notes${m.errors ? `, ${m.errors} errors` : ""})`);
  console.log(`  right number of jobs  ${pct(m.job_count_right)}`);
  console.log(`  trade                 ${pct(m.trade)}`);
  console.log(`  who fixes it          ${pct(m.who_fixes)}`);
  console.log(`  urgency               ${pct(m.urgency)}`);
  console.log(`  urgent caught         ${pct(m.urgent_recall)}   (must be 100%)`);
  console.log(`  false urgent: ${m.false_urgent}   invented jobs: ${m.invented_jobs}`);
}
console.log(`\nWrote ${path.relative(process.cwd(), out)}`);
