import { COLORS, SOURCES, barChart, cap, esc, footer, loadJSON, nice, normText, num, pct, safeUrl, table, tiles } from "./common.js";

const BRANCH = { need: "Need", notice: "Notice", recall: "Recall", choice: "Choice", book: "Book", complete: "Complete", experience: "First job" };
const VERDICT = { "Confirmed": "b-ok", "Challenged": "b-no", "Survey finds more": "b-more", "Engine only": "b-open" };
const app = document.getElementById("app");

const [E, CROSS] = await Promise.all([loadJSON("engine"), loadJSON("crosscheck", [])]);
document.getElementById("foot").innerHTML = footer();

if (!E) {
  app.innerHTML = `<p class="empty">No results yet. Run <code>python analyze.py</code> and <code>python export_site.py</code>, then redeploy.</p>`;
} else {
  render();
}

function quoteHTML(q) {
  const link = safeUrl(q.url) ? ` · <a href="${safeUrl(q.url)}" target="_blank" rel="noopener">source</a>` : "";
  return `<div class="quote">“${esc(q.quote)}”<span class="src">${esc(SOURCES[q.source] || q.source)} · ${q.fine_job ? "job was fine" : "complaint"} · ${esc(q.behaviour)}${link}</span></div>`;
}

function render() {
  const f = E.funnel, b = E.bias, opps = E.opportunities || [];
  const parts = [];

  // ------------------------------------------------------------ hero
  parts.push(`
    <p class="eyebrow">Discovery engine</p>
    <h1>Why customers who were happy with their first home service don't book a second one within 90 days</h1>
    <p class="lead">We pulled ${num(f.collected)} public reviews, Reddit threads and YouTube comments about booking home services in
      India. ${num(f.tagged)} of the most informative were labelled by an LLM against a fixed codebook, every label was checked
      against the customer's own words, and each theme was placed on one branch of the 90-day repeat metric so themes
      can be compared by size.</p>`);

  // ------------------------------------------------------------ how it works
  parts.push(`<section><div class="section-head"><div class="kicker">How it works</div>
    <h2>From ${num(f.collected)} raw posts to a ranked list of problems a product can fix</h2></div>
    <div class="steps">
      ${[
        ["Collect", "Play Store reviews pulled star by star, App Store reviews, Reddit threads about UC, Reddit threads where people ask for a plumber, maid or cleaner without mentioning UC, and YouTube comments."],
        ["Pre-filter", "Free rules keep items that can say something about coming back: 12+ words about returning, going elsewhere, timing, slots, price or trust."],
        ["Tag", "An LLM labels each item: what the person did next, why, what set off the need, and a quote from their own words."],
        ["Gate", "A label is kept only if its quote appears word for word in the text and the model was not unsure. Duplicates count once."],
        ["De-bias", "Store reviews are re-weighted to the app's public star mix. People who were fine but went elsewhere are studied on their own."],
        ["Score", "Each theme: share of leak conversations, how often it shows up after a fine job, and whether a customer-side product may fix it."],
        ["Ask", "Tag a review yourself, or ask a question answered only from cited conversations."],
      ].map(([h, t]) => `<div class="step"><b>${h}</b><span>${t}</span></div>`).join("")}
    </div>
    <div style="margin-top:16px">${tiles([
      [num(f.collected), "pulled"], [num(f.prefiltered), "passed the pre-filter"], [num(f.tagged), "labelled by the LLM"],
      [num(f.on_topic), "about home services"], [num(f.passed_gate), "passed the quality gate"], [num(f.leak), "leak conversations"],
    ])}</div>
    <p class="note">${pct(f.quote_verbatim_share)} of on-topic labels quote the text word for word; ${num(f.quote_failed)} that didn't and
      ${num(f.low_confidence)} low-confidence labels were dropped. A <b>leak</b> is someone who says they went to a local or
      known person, the same pro off the app, another app, did it themselves or put it off (<i>left</i>), or who complains
      without saying what they did next (<i>at risk</i>). ${num(f.left_after_fine_job)} leaks happened after a job that went fine.</p>
  </section>`);

  // ------------------------------------------------------------ metric tree
  parts.push(`<section><div class="section-head"><div class="kicker">Metric tree</div>
    <h2>Where the second booking is lost</h2>
    <p class="sub">Repeat within 90 days = a need arises × they notice it × they think of UC × they pick UC × they find a slot ×
      it completes, with the first job deciding whether they are willing at all. Bars show each branch's share of weighted
      leak mentions; hover for the themes behind it.</p></div>
    <div class="card"><div class="chart" id="tree"></div>
    <details class="more"><summary>Table view</summary>${table(["Branch", "Share of leak mentions", "Mentions after a fine job", "Themes"],
      E.tree.map((t) => [esc(t.label), pct(t.weighted / 100), num(t.after_fine_job), esc(t.themes.join(", "))]), { numeric: ["Share of leak mentions", "Mentions after a fine job"] })}</details></div>
  </section>`);

  // ------------------------------------------------------------ bias
  const turn = b.reddit_need_n >= 20 ? b.reddit_turn_to : b.silent_turn_to;
  parts.push(`<section><div class="section-head"><div class="kicker">Bias check</div>
    <h2>Correcting for complainers, and for people who leave without a word</h2></div>
    <div class="grid g2">
      <div class="card"><h3>1. Store reviews over-represent unhappy customers</h3>
        <div class="chart" id="stars"></div>
        <p class="note">Negative store reviews: ${pct(b.negative_raw)} as pulled, ${pct(b.negative_weighted)} after re-weighting each
          star to its share of the app's public ratings. Every count on this page uses the re-weighted numbers.</p></div>
      <div class="card"><h3>2. People who were fine and simply went elsewhere</h3>
        <p class="muted">Customers who quietly never return rarely post. So the engine looks at the ${num(b.silent_n)} conversations where
          nothing went wrong yet the person went elsewhere${b.reddit_need_n ? `, and ${num(b.reddit_need_n)} Reddit threads where people found help without UC` : ""}.
          Who they turned to:</p>
        <div class="chart" id="turn"></div>
        ${Object.keys(b.silent_trigger || {}).length ? `<p class="note">What set off their need: ${Object.entries(b.silent_trigger).slice(0, 4).map(([k, v]) => `${esc(k)} ${pct(v)}`).join(", ")}.</p>` : ""}
      </div>
    </div></section>`);

  // ------------------------------------------------------------ opportunities
  const maxScore = Math.max(1, ...opps.map((o) => o.score));
  parts.push(`<section><div class="section-head"><div class="kicker">Opportunity ranking</div>
    <h2>Ranked by size, by link to leaving after a fine job, and by whether a product can fix it</h2>
    <p class="sub">Score = 100 × (½ share of leaks + ½ share of fine-job leaks) × fixable. Price, pro pay and operations are out of
      scope under the brief, so they score zero however big they are.</p></div>
    ${table(["Theme", "Branch", "Mentions", "Share of leaks", "After a fine job", "Fixable", "Score"],
      opps.map((o) => [
        `<b>${esc(o.theme)}</b>${o.note ? `<br><span class="muted">${esc(o.note)}</span>` : ""}`,
        esc(BRANCH[o.branch] || o.branch), num(o.mentions), pct(o.weighted_share), num(o.after_fine_job), o.controllable.toFixed(1),
        `<div class="scorebar"><i style="width:${Math.round((o.score / maxScore) * 90)}px"></i>${o.score.toFixed(1)}</div>`,
      ]), { numeric: ["Mentions", "Share of leaks", "After a fine job", "Fixable"] })}
    <h3 style="margin-top:24px">What people said, theme by theme</h3>
    ${opps.slice(0, 8).map((o) => `<details class="theme"><summary><span>${esc(o.theme)} <span class="muted">· ${num(o.mentions)} mentions · score ${o.score.toFixed(1)}</span></span></summary>
      <p class="muted" style="margin:8px 0 0">Categories: ${esc(o.top_categories.join(", ") || "–")} · Turned to: ${esc(o.turn_to.join(", ") || "–")}</p>
      ${o.quotes.map(quoteHTML).join("")}</details>`).join("")}
  </section>`);

  // ------------------------------------------------------------ why they return
  const wr = E.why_return || {};
  if (wr.n) {
    parts.push(`<section><div class="section-head"><div class="kicker">The other side</div>
      <h2>Why the ones who came back came back</h2><p class="sub">${num(wr.n)} conversations describe booking UC again.</p></div>
      <div class="card"><div class="chart" id="return"></div>${(wr.quotes || []).slice(0, 3).map(quoteHTML).join("")}</div></section>`);
  }

  // ------------------------------------------------------------ segments
  const segNames = Object.keys(E.segments || {});
  parts.push(`<section><div class="section-head"><div class="kicker">Segments</div>
    <h2>How the pattern changes by category, trigger and household</h2>
    <p class="sub">Leak rate = share of a group's conversations that are leaks. Groups with fewer than 5 conversations are hidden.</p></div>
    <div class="tabs" role="tablist">${segNames.map((n, i) => `<button role="tab" aria-selected="${i === 0}" data-seg="${i}">${esc(n)}</button>`).join("")}</div>
    <div id="segs"></div></section>`);

  // ------------------------------------------------------------ survey cross-check
  if (CROSS.length) {
    const by = Object.fromEntries(opps.map((o) => [o.reason, o]));
    parts.push(`<section><div class="section-head"><div class="kicker">Primary research vs AI</div>
      <h2>What our own survey says back to the engine</h2>
      <p class="sub">61 survey responses (37 Urban Company users) were set against each engine theme. Where they disagree, the
        survey wins for the 90-day question: reviews are written right after the first job and rarely see the next need.</p></div>
      <div class="grid g2">${CROSS.map((c) => {
        const o = by[c.reason];
        return `<div class="card"><h3>${esc(o ? o.theme : nice(c.reason))} <span class="badge ${VERDICT[c.verdict] || "b-open"}">${esc(c.verdict)}</span></h3>
          <p class="muted" style="margin:0 0 6px"><b>Engine:</b> ${o ? `${pct(o.weighted_share)} of leak mentions, ${num(o.after_fine_job)} after a fine job` : "barely appears in reviews"}</p>
          <p style="margin:0 0 6px"><b>Survey:</b> ${esc(c.survey)}</p>
          <p class="muted" style="margin:0"><b>So what:</b> ${esc(c.so_what)}</p></div>`;
      }).join("")}</div></section>`);
  }

  // ------------------------------------------------------------ unmet needs
  if ((E.unmet_themes || []).length) {
    parts.push(`<section><div class="section-head"><div class="kicker">Gaps</div><h2>Needs nobody meets today</h2>
      <p class="sub">Free-text unmet needs the tagger pulled out, grouped into themes.</p></div>
      <div class="card">${E.unmet_themes.map((t) => `<span class="pill">${esc(t.theme)} · ${num(t.count)}</span>`).join(" ")}</div></section>`);
  }

  // ------------------------------------------------------------ try it
  parts.push(`<section><div class="section-head"><div class="kicker">Try it</div><h2>Run the engine yourself</h2></div>
    <div class="grid g2">
      <div class="card"><h3>Tag any review, post or comment</h3>
        <p class="muted">Uses the same codebook, prompt and quality gate as the pipeline.</p>
        <textarea id="tagText" placeholder="Paste a review or a Reddit comment…"></textarea>
        <button class="btn" id="tagBtn">Tag it</button> <button class="btn ghost" id="sampleBtn">Use a sample</button>
        <div class="result" id="tagOut"></div></div>
      <div class="card"><h3>Ask the corpus a discovery question</h3>
        <p class="muted">Answers come only from the ${num(f.passed_gate)} gated conversations. Every point cites them, points without a
          real citation are removed, and it declines when the evidence is thin.</p>
        <select id="askSel">
          <option>Why do people go back to a local plumber instead of the app?</option>
          <option>What makes a job feel too small to book on an app?</option>
          <option>What do people expect after the service is done?</option>
          <option>Why do customers want the same professional again?</option>
          <option>What stops people from booking a different service next?</option>
          <option value="__own">Write my own…</option>
        </select>
        <input type="text" id="askOwn" placeholder="Your question" style="display:none;margin-top:8px" maxlength="300">
        <button class="btn" id="askBtn">Ask</button>
        <div class="result" id="askOut"></div></div>
    </div></section>`);

  app.innerHTML = parts.join("");

  // charts (after the containers exist)
  barChart(document.getElementById("tree"), E.tree.map((t) => ({
    label: t.label, values: [t.weighted / 100],
    tips: [`${t.label}\n${pct(t.weighted / 100)} of leak mentions\n${t.after_fine_job} after a fine job\nThemes: ${t.themes.join(", ")}`],
  })));
  barChart(document.getElementById("stars"), b.star_mix.map((s) => ({
    label: `${s.stars} star${s.stars > 1 ? "s" : ""}`, values: [s.sample, s.public],
    tips: [`${s.stars}★ in the reviews we pulled: ${pct(s.sample)}`, `${s.stars}★ in the app's public ratings: ${pct(s.public)}`],
  })), { series: [{ name: "Reviews we pulled", color: COLORS.orange }, { name: "App's public rating mix", color: COLORS.blue }] });
  const turnRows = Object.entries(turn || {}).slice(0, 6).map(([k, v]) => ({ label: k, values: [v] }));
  if (turnRows.length) barChart(document.getElementById("turn"), turnRows);
  if (wr.n) {
    barChart(document.getElementById("return"), wr.reasons.map((r) => ({ label: r.theme, values: [r.mentions] })),
      { series: [{ name: "", color: COLORS.grey }], fmt: (v) => num(Math.round(v)) });
  }

  // segments tabs
  const segs = document.getElementById("segs");
  const showSeg = (i) => {
    document.querySelectorAll("[data-seg]").forEach((btn) => btn.setAttribute("aria-selected", btn.dataset.seg == i));
    const cards = E.segments[segNames[i]] || [];
    segs.innerHTML = cards.length ? `<div class="grid g3">${cards.map((c) => `<div class="card seg">
      <h3><span>${esc(c.value)}</span><span class="muted">n=${num(c.n)}</span></h3>
      <div class="rate">${pct(c.leak_rate)} <span class="muted" style="font-size:15px;font-weight:400">leak rate</span></div>
      <div class="meter"><i style="width:${Math.round(c.leak_rate * 100)}%"></i></div>
      <p class="muted" style="margin:0">Came back: ${pct(c.returned_rate)}<br>Top themes: ${esc(c.top_themes.join(", ") || "–")}<br>
      Turn to: ${esc(c.turn_to.join(", ") || "–")}</p></div>`).join("")}</div>` : `<p class="muted">No group has 5 or more conversations yet.</p>`;
  };
  document.querySelectorAll("[data-seg]").forEach((btn) => btn.addEventListener("click", () => showSeg(btn.dataset.seg)));
  if (segNames.length) showSeg(0);

  wireTryIt();
}

// ------------------------------------------------------------ try it: tag + ask
async function post(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let d = {};
  try { d = await r.json(); } catch { d = { error: `The server answered ${r.status}.` }; }
  if (!r.ok) throw new Error(d.error || `The server answered ${r.status}.`);
  return d;
}

function busy(btn, on, label) {
  btn.disabled = on;
  btn.textContent = on ? "Working…" : label;
}

const SAMPLE = "Got my AC serviced through the app last month and the guy was good. Last week the bathroom tap started leaking so I just called the plumber our society uses, he came in 20 mins. Didn't feel worth booking an app for a tap.";

function wireTryIt() {
  const tagBtn = document.getElementById("tagBtn"), tagOut = document.getElementById("tagOut"), tagText = document.getElementById("tagText");
  document.getElementById("sampleBtn").addEventListener("click", () => { tagText.value = SAMPLE; });
  tagBtn.addEventListener("click", async () => {
    const text = tagText.value.trim() || SAMPLE;
    tagText.value = text;
    busy(tagBtn, true, "Tag it");
    tagOut.innerHTML = "";
    try {
      const { tag: t } = await post("/api/tag", { text });
      const inText = normText(t.evidence_quote) && normText(text).includes(normText(t.evidence_quote));
      const pass = inText && t.confidence !== "low";
      tagOut.innerHTML = `<dl class="kv">
          <dt>What they did next</dt><dd>${esc(cap(t.next_behaviour))}</dd>
          <dt>Why</dt><dd>${esc(t.reason_codes.map(nice).join(", "))}</dd>
          <dt>Need set off by</dt><dd>${esc(cap(t.need_trigger))}</dd>
          <dt>Category</dt><dd>${esc(cap(t.category))}</dd>
          <dt>Job went fine?</dt><dd>${t.nothing_went_wrong ? "Yes" : "No"}</dd>
          <dt>Confidence</dt><dd>${esc(cap(t.confidence))}</dd></dl>
        <div class="quote">“${esc(t.evidence_quote)}”<span class="src">evidence quote picked by the model</span></div>
        <div class="alert ${pass ? "good" : "warn"}">${pass ? "Passes the quality gate: the quote is in your text word for word."
          : `Would be dropped by the quality gate: ${inText ? "the model was unsure." : "the quote is not in your text word for word."}`}</div>`;
    } catch (e) {
      tagOut.innerHTML = `<div class="alert err">${esc(e.message)}</div>`;
    }
    busy(tagBtn, false, "Tag it");
  });

  const sel = document.getElementById("askSel"), own = document.getElementById("askOwn");
  sel.addEventListener("change", () => { own.style.display = sel.value === "__own" ? "block" : "none"; });
  const askBtn = document.getElementById("askBtn"), askOut = document.getElementById("askOut");
  let corpus = null;
  askBtn.addEventListener("click", async () => {
    const q = (sel.value === "__own" ? own.value : sel.value).trim();
    if (!q) return;
    busy(askBtn, true, "Ask");
    askOut.innerHTML = "";
    try {
      corpus = corpus || (await loadJSON("corpus", []));
      const hits = retrieve(q, corpus);
      if (hits.length < 3) {
        askOut.innerHTML = `<div class="alert warn">Too few conversations touch this question to answer it honestly.</div>`;
      } else {
        const d = await post("/api/ask", { question: q, items: hits.map(({ id, f, b, t }) => ({ id, f, b, t: t.slice(0, 500) })) });
        const byId = Object.fromEntries(hits.map((h) => [h.id, h]));
        if (!d.enough_evidence) {
          askOut.innerHTML = `<div class="alert warn">The corpus doesn't hold enough evidence to answer this, so the engine declines rather than guess.</div>`;
        } else {
          askOut.innerHTML = d.points.map((p) => `<p style="margin:14px 0 4px"><b>${esc(p.point)}</b></p>${p.ids.map((id) => {
            const h = byId[id];
            const link = safeUrl(h.u) ? ` · <a href="${safeUrl(h.u)}" target="_blank" rel="noopener">source</a>` : "";
            return `<div class="quote">“${esc(h.q)}”<span class="src">${esc(SOURCES[h.f] || h.f)} · ${esc(id)}${link}</span></div>`;
          }).join("")}`).join("") + (d.caveat ? `<p class="note">${esc(d.caveat)}</p>` : "")
            + `<p class="note">Answered from the ${hits.length} best-matching conversations; points without a verifiable citation were removed.</p>`;
        }
      }
    } catch (e) {
      askOut.innerHTML = `<div class="alert err">${esc(e.message)}</div>`;
    }
    busy(askBtn, false, "Ask");
  });
}

const STOP = new Set(("the a an and or of to in for on with why what how do does did is are was were people customers they their them " +
  "instead after app about from this that than when who which would could next").split(" "));

function retrieve(q, corpus, k = 40) {
  const words = [...new Set((q.toLowerCase().match(/[a-z]{3,}/g) || []).filter((w) => !STOP.has(w)))];
  const scored = [];
  for (const r of corpus) {
    const t = `${r.t} ${r.q}`.toLowerCase(), ql = r.q.toLowerCase();
    let s = 0;
    for (const w of words) { s += t.split(w).length - 1; if (ql.includes(w)) s += 2; }
    if (s) scored.push([s, r]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, k).map((x) => x[1]);
}
