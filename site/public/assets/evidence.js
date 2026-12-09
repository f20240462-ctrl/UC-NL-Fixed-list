import { esc, footer, loadJSON, nice, num, pct, table, tiles } from "./common.js";

const app = document.getElementById("app");
const [E, S, G, C, H, B, N] = await Promise.all([
  loadJSON("engine", {}), loadJSON("surveys", {}), loadJSON("golden", {}), loadJSON("corrections", []), loadJSON("hypotheses", []),
  loadJSON("codebook", {}), loadJSON("not_pursued", []),
]);
const FX = await loadJSON("fixlist_eval", {});
document.getElementById("foot").innerHTML = footer();

const f = E.funnel || {};
const FIELDS = { relevant: "On topic", category: "Category", journey_stage: "Journey stage", next_behaviour: "What they did next", primary_reason: "Main reason", nothing_went_wrong: "Job went fine?" };
const STATUS = (s) => (/^supported/i.test(s) ? "b-ok" : /^(rejected|not supported)/i.test(s) ? "b-no" : /mixed/i.test(s) ? "b-more" : "b-open");
const parts = [];

parts.push(`<p class="eyebrow">AI evidence log</p>
  <h1>What the AI read, how we checked it, and what we threw out</h1>
  <p class="lead">Everything the discovery engine says rests on LLM labels. This page shows the raw volume behind them, the checks
    every label had to pass, how often the AI agreed with a human, and the places where its output was wrong and what we
    changed because of it.</p>`);

// 1. sources
parts.push(`<section><div class="section-head"><div class="kicker">1 · Sources and volume</div>
  <h2>${num(f.collected)} conversations pulled, ${num(f.passed_gate)} kept for analysis</h2></div>
  ${(E.sources || []).length ? table(["Source", "Pulled", "Passed the pre-filter", "Labelled by the LLM", "Kept after the gate", "Period"],
    E.sources.map((s) => [esc(s.source), num(s.pulled), num(s.prefiltered), num(s.tagged), num(s.kept), esc(s.period || "–")]),
    { numeric: ["Pulled", "Passed the pre-filter", "Labelled by the LLM", "Kept after the gate"] }) : `<p class="muted">No sources yet.</p>`}
  <p class="note">Collecting is free, but labelling is limited by free LLM quotas, so a rule-based pre-filter picks the items that can
    say something about coming back (prefilter.py), and the richest are labelled first.</p>
  ${(S.surveys || []).length ? `<h3 style="margin-top:26px">Our own primary research</h3>
  ${table(["Survey", "Responses", "UC users", "Notes"], S.surveys.map((s) => [`<b>${esc(s.survey)}</b>`, num(s.responses), num(s.uc_users), esc(s.notes)]), { numeric: ["Responses", "UC users"] })}
  ${S.interviews ? `<p class="note"><b>Interviews:</b> ${esc(S.interviews.method)}. ${num(S.interviews.done)} of ${num(S.interviews.target)} done.</p>` : ""}` : ""}
</section>`);

// 2. quality gate
const models = Object.entries(E.models || {});
parts.push(`<section><div class="section-head"><div class="kicker">2 · Quality gate</div>
  <h2>Every label had to point to the customer's own words</h2></div>
  ${tiles([[num(f.tagged), "labelled by the LLM"], [num(f.on_topic), "about home services"], [pct(f.quote_verbatim_share), "quotes found word for word"],
    [num((f.quote_failed || 0) + (f.low_confidence || 0)), "labels dropped"], [num(f.passed_gate), "kept"]])}
  <p class="note"><b>Method:</b> each item is labelled against a fixed codebook (taxonomy.py) and the answer is validated against its
    schema. A label is then kept only if its evidence quote appears verbatim in the text (${num(f.quote_failed)} failed) and the model was
    not unsure (${num(f.low_confidence)} low-confidence). ${num(f.duplicates)} duplicate texts were counted once.
    ${models.length ? `Models used: ${models.map(([m, n]) => `${esc(m)} (${num(n)})`).join(", ")}.` : ""}</p>
</section>`);

// 2b. codebook and denominators
const D = E.definitions || {};
const books = (B.fields || []).filter((b) => b.codes.length);
parts.push(`<section><div class="section-head"><div class="kicker">2b · Codebook and denominators</div>
  <h2>A fixed codebook the tagger must use, each code with a real example</h2>
  <p class="sub">The LLM extracts labels item by item as structured JSON. Counting, comparing and ranking happen in code
    (analyze.py), and every theme cites item ids, so the model cannot invent a pattern.</p></div>
  ${books.map((b) => `<details class="card" style="margin-bottom:10px"><summary><b>${esc(nice(b.field))}</b> · ${esc(b.about)}</summary>
    ${table(["Code", "Definition", "Real example (item id)"], b.codes.map((c) => [`<code>${esc(c.code)}</code>`, esc(c.definition),
      c.example ? `“${esc(c.example.quote)}” <span class="muted">${esc(c.example.id)}</span>` : `<span class="muted">no kept item yet</span>`]))}
  </details>`).join("")}
  ${(B.boundaries || []).length ? `<h3 style="margin-top:20px">Tricky boundaries the golden set checks on purpose</h3>
    ${table(["Boundary", "Rule"], B.boundaries.map((x) => [esc(x.pair), esc(x.rule)]))}` : ""}
  ${Object.keys(D).length ? `<h3 style="margin-top:20px">What each percentage is out of</h3>
    ${table(["Number", "Denominator", "Definition"], Object.entries(D).filter(([, v]) => typeof v === "object").map(([k, v]) => [esc(nice(k)), num(v.n), esc(v.text)]), { numeric: ["Denominator"] })}
    ${D.cannot_see ? `<p class="note"><b>What the engine cannot see:</b> ${esc(D.cannot_see)}</p>` : ""}` : ""}
</section>`);

// 3. golden set
const items = G.items || [];
parts.push(`<section><div class="section-head"><div class="kicker">3 · Golden set</div>
  <h2>A human labelled ${items.length || 20} items before seeing the AI's labels</h2>
  <p class="sub">Items were picked to be hard on purpose: fine jobs where the person went elsewhere, Hinglish, possible sarcasm,
    several reasons in one post, price versus "too small", happy five-star reviews and posts off the app stores.</p></div>
  ${items.length ? tiles(Object.entries(G.scores || {}).map(([k, v]) => typeof v === "object" && v
      ? [v.n ? `${v.agree} of ${v.n}` : "–", `${FIELDS[k] || k}${v.range ? ` · range ${pct(v.range[0])}–${pct(v.range[1])}` : ""}`]
      : [v === null ? "–" : pct(v), `agreement: ${FIELDS[k] || k}`])) +
    `<p class="note">Twenty items is a small check: the range is where the true agreement plausibly lies (95% Wilson interval).</p>` +
    (G.second_look ? `<h3 style="margin-top:16px">Second look at every disagreement</h3><p class="sub">${esc(G.second_look.note)}</p>` +
      table(["Field", "Raw agreement", "AI right after second look"], Object.entries(G.scores || {}).filter(([, v]) => v && v.n).map(([k, v]) => {
        const r = (G.second_look.scores || {})[k] || {}; return [esc(FIELDS[k] || k), `${v.agree} of ${v.n}`, r.n ? `${r.agree} of ${r.n}` : "–"]; })) +
      `<p class="note"><b>Verdict:</b> ${esc(G.second_look.verdict)}</p>` : "") +
    ((G.confusion || []).length ? `<h3 style="margin-top:16px">Where it failed</h3>${table(["Field", "Human said", "AI said", "Times"],
      G.confusion.map((c) => [esc(FIELDS[c.field] || c.field), esc(nice(c.human)), esc(nice(c.engine)), num(c.count)]), { numeric: ["Times"] })}` : "") +
    `<div style="margin-top:14px">${table(["#", "Text", ...Object.values(FIELDS)], items.map((it, i) => [
      String(i + 1), `<div style="min-width:280px">${esc(it.text)}<br><span class="muted">${esc(it.source)}${it.picked_because ? ` · picked: ${esc(it.picked_because)}` : ""}</span></div>`,
      ...Object.keys(FIELDS).map((k) => {
        const v = it[k] || {};
        if (v.agree === null || v.agree === undefined) return `<span class="muted">–</span>`;
        return v.agree ? `<span class="ok">✓</span> ${esc(nice(v.ai))}` : `<span class="bad">✕</span> human: ${esc(nice(v.human))}<br>AI: ${esc(nice(v.ai))}`;
      }),
    ]))}</div>` : `<div class="card"><p class="muted" style="margin:0">Not scored yet. Run <code>python golden.py sample</code>, label
      <code>data/golden_set.csv</code> by hand, then <code>python golden.py score</code> and <code>python export_site.py</code>.</p></div>`}
</section>`);

// 3b. MVP eval
if (FX.methods) {
  const M = FX.methods, K = { job_count_right: "Right number of jobs", trade: "Right trade", who_fixes: "Who fixes it (you, landlord, DIY)", urgency: "Urgency", urgent_recall: "Urgent jobs caught" };
  const pass = (FX.decisions || []).filter((d) => d.pass).length;
  parts.push(`<section><div class="section-head"><div class="kicker">3b · MVP eval</div>
    <h2>The Fix List AI is checked against ${num(FX.cases)} hand-labelled problems before it ships</h2>
    <p class="sub">The prototype's AI does one job: turn a customer's note into separate jobs with a trade, who pays and urgency. Each method
      below is scored against the same labelled set. Bundling and when to nudge are decided in code, and checked by ${num((FX.decisions || []).length)} fixed tests.</p></div>
    ${table(["Check", ...M.map((m) => m.method === "rules" ? "Keyword rules (no AI)" : `AI (${esc(m.method)})`)],
      Object.entries(K).map(([k, label]) => [esc(label), ...M.map((m) => m[k] ? `${m[k].k} of ${m[k].n} (${pct(m[k].share)})` : "–")]))}
    <p class="note">Decision tests passed: <b>${pass} of ${num((FX.decisions || []).length)}</b>. Gate: the AI version ships only if it catches every urgent job
      the rules catch and invents no jobs; otherwise the app falls back to the rules and says so on screen. Last run ${esc((FX.run_at || "").slice(0, 10))}.</p>
    ${M.length < 2 ? `<p class="note muted">AI run pending: <code>node scripts/eval-fixlist.mjs --ai</code> adds the AI column.</p>` : ""}
  </section>`);
}

// 4. corrections
parts.push(`<section><div class="section-head"><div class="kicker">4 · Corrections</div>
  <h2>Where the AI's output was rejected or corrected</h2></div>
  ${C.map((c, i) => `<div class="card" style="margin-bottom:12px"><p class="muted" style="margin:0 0 4px">${String(i + 1).padStart(2, "0")} · ${esc(c.where)}</p>
    <h3>${esc(c.title)}</h3>
    <div class="grid g3">
      <div><p class="kicker" style="margin:0">What the AI produced</p><p style="margin:4px 0 0">${esc(c.ai_output)}</p></div>
      <div><p class="kicker" style="margin:0">Why it was rejected</p><p style="margin:4px 0 0">${esc(c.why_rejected)}</p></div>
      <div><p class="kicker" style="margin:0">What changed</p><p style="margin:4px 0 0">${esc(c.change)}</p></div>
    </div></div>`).join("")}
</section>`);

const OPP = Object.fromEntries((E.opportunities || []).map((o) => [o.reason, o]));
// 4b. themes not pursued
if (N.length) {
  parts.push(`<section><div class="section-head"><div class="kicker">4b · Themes we chose not to pursue</div>
    <h2>The engine was not built to confirm our idea</h2>
    <p class="sub">Themes the engine surfaced, with their live numbers, and why the product does not go after them.</p></div>
    ${table(["Theme", "Share of reasons", "After a fine job", "Why not"], N.map((n) => {
      const o = OPP[n.reason] || {};
      return [`<b>${esc(n.theme)}</b>`, o.weighted_share === undefined ? "–" : pct(o.weighted_share), o.after_fine_job === undefined ? "–" : num(o.after_fine_job), esc(n.why_not)];
    }), { numeric: ["Share of reasons", "After a fine job"] })}
  </section>`);
}

// 5. hypotheses
if (H.length) {
  parts.push(`<section><div class="section-head"><div class="kicker">5 · Hypotheses</div>
    <h2>What we believed, and what the engine, the survey and the interviews said</h2></div>
    ${table(["#", "We believed", "Type", "Engine", "Survey", "Interviews", "Status"], H.map((h) => [
      `<b>${esc(h.id)}</b>`, esc(h.belief), esc(h.type), esc(h.engine), esc(h.survey), esc(h.interviews || "Pending"),
      `<span class="badge ${STATUS(h.status)}">${esc(h.status)}</span>`]))}
  </section>`);
}

// 6. limits
parts.push(`<section><div class="section-head"><div class="kicker">6 · Known limits</div><h2>What this evidence can't tell you</h2></div>
  <div class="card"><ul style="margin:0;padding-left:20px">
    <li>Public posts skew negative and are written right after the first job, so they under-count the moment the next need appears (for example "too small to book" is rare in reviews). The survey and interviews cover that gap, and where they disagree we report it as a finding.</li>
    <li>People who quietly never come back leave no trace. The engine sees only silent leavers who wrote something; the survey cohort and reviews that mention switching to a local provider are the proxy.</li>
    <li>${pct((E.definitions || {}).nothing_went_wrong_share ? E.definitions.nothing_went_wrong_share.share : null)} of kept items report no problem with the job; they are analysed separately because they are the brief's real target.</li>
    <li>The golden set is small: it shows direction, not a precise accuracy figure.</li>
    <li>Reviews rarely state city, household or how the person found the app, so segment cards rest on the items that do.</li>
    <li>The survey is a convenience sample (61 responses, 23 measurable against the 90-day window); its numbers are directional, not the company's real rates.</li>
    <li>Labels came from more than one free model as daily quotas ran out; the golden set is the check on consistency.</li>
  </ul></div></section>`);

app.innerHTML = parts.join("");
