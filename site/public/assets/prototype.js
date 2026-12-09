// Fix List prototype. Everything lives in this browser (localStorage); the only network call is
// /api/fixlist, which sends the customer's note to the LLM and returns structured jobs.
import { esc, footer, loadJSON } from "./common.js";
import { PAYERS, TRADES, URGENCY, fmtMins, minutes, nudge, plan, ruleParse, validateJobs } from "./fixlist-core.js";

const KEY = "fixlist-v1";
const ANCHORS = ["Plumber", "Electrician", "Bathroom cleaning", "AC service", "Carpenter", "Pest control"];
const WINDOWS = ["Sat morning", "Sat afternoon", "Sun morning", "Sun afternoon", "Weekday evening"];
const EXAMPLES = ["Bathroom tap drips all night", "Flush keeps running", "Bedroom switch sparks", "Balcony door sticks", "Damp patch on the wall"];
const SAMPLE = "Bathroom tap drips all night, the flush keeps running, kitchen sink drains slowly. The bedroom switch sparks when I turn it on. Balcony door sticks. Damp patch on the bedroom wall near the window.";
const DAY = 86400000;

const fresh = () => ({ rented: true, anchor: "Plumber", day: 0, screen: "done", items: [], events: [], mutedUntil: -1, lastParse: null, seq: 1 });
let S = load();
const EVAL = await loadJSON("fixlist_eval", null);
let ui = { sheet: null, menu: null, busy: false, recording: false, toast: "" };

function load() {
  try { return { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return fresh(); }
}
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
function log(type, detail = "") { S.events.push({ type, detail, day: S.day, t: Date.now() }); save(); }
const now = () => S.day * DAY;
const $ = (sel) => document.querySelector(sel);

// ------------------------------------------------------------------ capture
async function capture(note, where) {
  note = note.trim();
  if (note.length < 3 || ui.busy) return;
  ui.busy = true; render();
  let jobs, source = "ai", error = "";
  try {
    const r = await fetch("/api/fixlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note, rented: S.rented }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    jobs = validateJobs(d, { rented: S.rented });
  } catch (e) {
    source = "rules"; error = String(e.message || e);
    jobs = validateJobs(ruleParse(note, { rented: S.rented }), { rented: S.rented });
  }
  for (const j of jobs) S.items.push({ ...j, id: S.seq++, status: "open", addedDay: S.day, source });
  S.lastParse = { note, jobs, source, error, day: S.day };
  if (where === "after job") S.draft = "";
  log("capture", `${where}: ${jobs.length} job${jobs.length === 1 ? "" : "s"} via ${source === "ai" ? "AI" : "offline rules"}`);
  S.screen = "list";
  ui.busy = false;
  const n = nudge(S.items, { mutedUntil: S.mutedUntil * DAY, now: now() });
  log(n.show ? "nudge_shown" : "stayed_quiet", n.show ? n.text : n.reason);
  toast(jobs.length ? `Saved ${jobs.length} job${jobs.length === 1 ? "" : "s"} to your Fix List` : "Couldn't find a home problem in that");
  render();
}

// Voice: the browser's own speech recognition, where available (Chrome, Edge, Android).
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function listen(targetSel) {
  if (!SR) return;
  const rec = new SR();
  rec.lang = "en-IN"; rec.interimResults = false; rec.maxAlternatives = 1;
  ui.recording = targetSel; render();
  rec.onresult = (e) => {
    const t = $(targetSel);
    if (t) t.value = (t.value ? t.value + ". " : "") + e.results[0][0].transcript;
    if (targetSel === "#note") S.draft = t.value;
  };
  rec.onend = () => { ui.recording = false; render(true); };
  rec.onerror = () => { ui.recording = false; toast("Couldn't hear that. Try typing instead."); render(true); };
  rec.start();
}

// ------------------------------------------------------------------ actions
function setStatus(id, status) {
  const it = S.items.find((i) => i.id === id);
  if (!it) return;
  it.status = status;
  log(status, it.title);
  ui.menu = null;
  toast({ not_needed: "Removed: not needed", fixed_elsewhere: "Noted: fixed another way", done: "Marked as done" }[status] || "Updated");
  render();
}
function moveToLandlord(id) {
  const it = S.items.find((i) => i.id === id);
  if (it) { it.payer = it.payer === "landlord" ? "you" : "landlord"; log("payer_changed", `${it.title} -> ${it.payer}`); }
  ui.menu = null; render();
}
function openPlan(kind, key) {
  const p = plan(S.items);
  const jobs = kind === "urgent" ? p.urgent.filter((j) => j.id === key) : (p.visits.find((v) => v.trade === key) || {}).jobs || [];
  if (!jobs.length) return;
  ui.sheet = { kind, trade: jobs[0].trade, ids: jobs.map((j) => j.id), picked: new Set(jobs.map((j) => j.id)), window: kind === "urgent" ? "Today" : "" };
  log("plan_opened", `${TRADES[jobs[0].trade].label}, ${jobs.length} job${jobs.length > 1 ? "s" : ""}`);
  render();
}
function sheetJobs() { return S.items.filter((i) => ui.sheet && ui.sheet.picked.has(i.id)); }
function listText() {
  const jobs = sheetJobs();
  return `${TRADES[ui.sheet.trade].label} visit, about ${fmtMins(minutes(jobs))}:\n` + jobs.map((j, i) => `${i + 1}. ${j.title}${j.said && j.said !== j.title ? ` (${j.said})` : ""}`).join("\n") +
    (ui.sheet.window ? `\nPreferred time: ${ui.sheet.window}` : "");
}
async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast("Copy didn't work in this browser"); }
}
function calendarFile() {
  const jobs = sheetJobs();
  const start = new Date(Date.now() + 2 * DAY); start.setHours(9, 0, 0, 0);
  const z = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const desc = listText().replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fix List prototype//EN", "BEGIN:VEVENT", `UID:${Date.now()}@fixlist`,
    `DTSTAMP:${z(new Date())}`, `DTSTART:${z(start)}`, `DTEND:${z(new Date(start.getTime() + 15 * 60000))}`,
    `SUMMARY:Book ${TRADES[ui.sheet.trade].label.toLowerCase()} visit (${jobs.length} jobs)`, `DESCRIPTION:${desc}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = "fix-list-reminder.ics"; a.click();
  log("calendar_added", TRADES[ui.sheet.trade].label);
  toast("Reminder file downloaded");
}
function openUC() {
  for (const j of sheetJobs()) j.status = "planned";
  log("open_uc", `${TRADES[ui.sheet.trade].label}: ${ui.sheet.picked.size} jobs, ${ui.sheet.window || "no time picked"}`);
  ui.sheet = null; render();
  window.open("https://www.urbancompany.com/", "_blank", "noopener");
}
function landlordNote(items) {
  return "Hi, a few things in the flat need fixing when you get a chance:\n" + items.map((i, n) => `${n + 1}. ${i.title}`).join("\n") + "\nThanks!";
}
function fastForward(days) {
  S.day += days;
  const n = nudge(S.items, { mutedUntil: S.mutedUntil * DAY, now: now() });
  log(n.show ? "nudge_shown" : "stayed_quiet", `Day ${S.day}: ${n.show ? n.text : n.reason}`);
  render();
}
function toast(msg) {
  ui.toast = msg; render();
  clearTimeout(toast.t); toast.t = setTimeout(() => { ui.toast = ""; render(); }, 2200);
}

// ------------------------------------------------------------------ phone screens
function pills(j) {
  const icon = { urgent: "!", soon: "↑", can_wait: "·" }[j.urgency];
  return `<span class="pill ${j.urgency}">${icon} ${URGENCY[j.urgency]}</span>${j.payer === "landlord" ? `<span class="pill ll">Landlord</span>` : ""}`;
}
function jobRow(j) {
  const open = ui.menu === j.id;
  return `<div class="job"><div class="t"><b>${esc(j.title)}</b>${j.said && j.said.toLowerCase() !== j.title.toLowerCase() ? `<small>“${esc(j.said)}”</small>` : ""}
      ${pills(j)}${j.safety ? `<div class="safety">⚠ ${esc(j.safety)}</div>` : ""}
      ${open ? `<div class="menu">
        <button data-act="not_needed" data-id="${j.id}">Not needed</button>
        <button data-act="fixed_elsewhere" data-id="${j.id}">Fixed another way</button>
        ${S.rented ? `<button data-act="landlord" data-id="${j.id}">${j.payer === "landlord" ? "It's mine to book" : "Landlord's job"}</button>` : ""}
      </div>` : ""}</div>
    <button class="more" data-menu="${j.id}" aria-label="Options for ${esc(j.title)}" aria-expanded="${open}">⋯</button></div>`;
}

function screenDone() {
  return `<div class="app-head"><h2>Urban Company</h2><span class="count">Job complete</span></div>
  <div class="app-body">
    <div class="sim">Simulated: in the real product this sits on UC's job-complete screen.</div>
    <div class="done-hero"><div class="tick">✓</div><div><b>${esc(S.anchor)} visit complete</b><span>Thanks for booking. Your receipt is in the app.</span></div></div>
    <div class="pcard ask">
      <h3>Anything else small bugging you at home?</h3>
      <p>A dripping tap, a loose switch, a sticky door. Say it once; we'll hold it until it's worth a visit. Nothing gets booked.</p>
      <textarea id="note" placeholder="e.g. bathroom tap drips, balcony door sticks" aria-label="What else needs fixing">${esc(S.draft || "")}</textarea>
      <div class="chips">${EXAMPLES.map((e) => `<button class="chip" data-example="${esc(e)}">${esc(e)}</button>`).join("")}</div>
      <div class="row" style="margin-top:12px">
        ${SR ? `<button class="icon-btn ${ui.recording === "#note" ? "rec" : ""}" data-mic="#note" aria-label="Say it instead">${ui.recording === "#note" ? "■" : "🎤"}</button>` : ""}
        <button class="pbtn" id="save" ${ui.busy ? "disabled" : ""}>${ui.busy ? "Sorting it out…" : "Save to my Fix List"}</button>
      </div>
      <label class="toggle"><span>I rent this place (we'll flag the landlord's jobs)</span><input type="checkbox" id="rented" ${S.rented ? "checked" : ""}></label>
      <p class="privacy">Only what you write is saved, on this phone. No address, photos or contacts.</p>
    </div>
    <button class="pbtn quiet" id="skip" style="width:100%">Nothing right now</button>
  </div>`;
}

function screenList() {
  const open = S.items.filter((i) => i.status === "open");
  const p = plan(S.items);
  const n = nudge(S.items, { mutedUntil: S.mutedUntil * DAY, now: now() });
  const banner = n.show
    ? `<div class="banner ${n.kind}"><span class="ico">${n.kind === "urgent" ? "!" : "★"}</span><div><b>${n.kind === "urgent" ? "Don't wait on this" : "Worth a visit now"}</b>${esc(n.text)}</div></div>`
    : `<div class="banner quiet"><span class="ico">○</span><div>${esc(n.reason)}</div></div>`;
  const parts = [banner];
  if (p.urgent.length) {
    parts.push(`<div class="sec-t">Don't wait</div>`);
    parts.push(...p.urgent.map((j) => `<div class="pcard">${jobRow(j)}<button class="pbtn" style="width:100%;margin-top:8px" data-plan-urgent="${j.id}">Get it fixed today</button></div>`));
  }
  if (p.visits.length) {
    parts.push(`<div class="sec-t">Your visits</div>`);
    for (const v of p.visits) {
      const meter = Array.from({ length: 3 }, (_, i) => `<i class="${i < Math.min(3, v.jobs.length) ? "on" : ""}"></i>`).join("");
      parts.push(`<div class="pcard visit ${v.worth ? "worth" : ""}">
        <div class="vh"><h3>${esc(TRADES[v.trade].label)}</h3><span>${v.jobs.length} job${v.jobs.length > 1 ? "s" : ""} · ${fmtMins(v.mins)}</span></div>
        <div class="pmeter" aria-hidden="true">${meter}</div>
        <div class="state">${v.worth ? "Worth one visit now" : `Holding: ${v.need ? `${v.need} more small job${v.need > 1 ? "s" : ""}` : "a little more"} and it's worth a visit`}</div>
        ${v.jobs.map(jobRow).join("")}
        ${v.worth ? `<button class="pbtn" style="width:100%;margin-top:10px" data-plan="${v.trade}">Plan this visit</button>`
          : `<button class="pbtn ghost" style="width:100%;margin-top:10px" data-plan="${v.trade}">Book it anyway</button>`}
      </div>`);
    }
  }
  if (p.landlord.length) {
    parts.push(`<div class="sec-t">For your landlord</div><div class="pcard">${p.landlord.map(jobRow).join("")}
      <button class="pbtn ghost" style="width:100%;margin-top:10px" id="llnote">Copy a note for your landlord</button></div>`);
  }
  if (p.diy.length) {
    parts.push(`<div class="sec-t">Quick fixes you can do</div><div class="pcard">${p.diy.map(jobRow).join("")}</div>`);
  }
  if (!open.length) parts.push(`<div class="empty-state">Nothing on your list.<br>Add something when it bugs you.</div>`);
  const closed = S.items.length - open.length;
  if (closed) parts.push(`<p class="privacy" style="text-align:center">${closed} done, planned or removed</p>`);
  return `<div class="app-head"><h2>Fix List</h2><span class="count">${open.length} open</span></div>
    <div class="app-body">${parts.join("")}</div>
    <div class="app-foot"><div class="row">
      ${SR ? `<button class="icon-btn ${ui.recording === "#quick" ? "rec" : ""}" data-mic="#quick" aria-label="Say it instead">${ui.recording === "#quick" ? "■" : "🎤"}</button>` : ""}
      <input type="text" id="quick" placeholder="Save something for later…" aria-label="Save something for later" style="border-radius:12px;height:46px">
      <button class="icon-btn" id="quickadd" aria-label="Add" style="background:var(--blue);color:#fff;border-color:var(--blue)" ${ui.busy ? "disabled" : ""}>${ui.busy ? "…" : "+"}</button>
    </div></div>`;
}

function sheet() {
  if (!ui.sheet) return "";
  const all = S.items.filter((i) => ui.sheet.ids.includes(i.id));
  const jobs = sheetJobs();
  const t = TRADES[ui.sheet.trade];
  return `<div class="sheet-bg" data-close-sheet><div class="sheet" role="dialog" aria-label="Plan this visit">
    <div class="grab"></div>
    <h3>${esc(t.label)} visit</h3>
    <p class="sub2">${jobs.length} job${jobs.length === 1 ? "" : "s"} · about ${fmtMins(minutes(jobs))} on site</p>
    ${all.map((j) => `<label class="chk"><input type="checkbox" data-pick="${j.id}" ${ui.sheet.picked.has(j.id) ? "checked" : ""}><span>${esc(j.title)}<br>${pills(j)}</span></label>`).join("")}
    ${ui.sheet.kind === "urgent" ? "" : `<div class="sec-t" style="margin-top:14px">When are you free?</div>
      <div class="chips">${WINDOWS.map((w) => `<button class="chip" data-window="${w}" aria-pressed="${ui.sheet.window === w}">${w}</button>`).join("")}</div>`}
    <div class="ready">
      <b>Ready to book</b><br>
      In the Urban Company app, search <b>${esc(t.uc)}</b>${ui.sheet.window ? ` and pick a slot for <b>${esc(ui.sheet.window)}</b>` : ""}.
      <br>Show your pro this list:
      <ol>${jobs.map((j) => `<li>${esc(j.title)}</li>`).join("")}</ol>
    </div>
    <div class="btn-grid">
      <button class="pbtn ghost" id="copylist" ${jobs.length ? "" : "disabled"}>Copy the list</button>
      <button class="pbtn ghost" id="ics" ${jobs.length ? "" : "disabled"}>Remind me</button>
      <button class="pbtn wide" id="openuc" ${jobs.length ? "" : "disabled"}>Open Urban Company ↗</button>
    </div>
    <p class="privacy">We can't see Urban Company's slots and never book for you. You book it yourself in the app.</p>
  </div></div>`;
}

// ------------------------------------------------------------------ behind the scenes
function bts() {
  const ev = S.events;
  const count = (t) => ev.filter((e) => e.type === t).length;
  const items = S.items.length;
  const byAI = S.items.filter((i) => i.source === "ai").length;
  const closedByUser = count("not_needed") + count("fixed_elsewhere");
  const p = plan(S.items);
  const lp = S.lastParse;
  const left = Math.max(0, 90 - S.day);
  return `
  <div class="card"><h3>Try it <span class="muted">Day ${S.day} after the ${esc(S.anchor.toLowerCase())} job · ${left} days left in the 90-day window</span></h3>
    <p class="muted" style="margin:0 0 10px">Pick the job that just finished, say what else is bugging you, then skip ahead in time to see when the app speaks up and when it stays quiet.</p>
    <div class="row" style="margin-bottom:10px"><select id="anchor" aria-label="Job that just finished" style="max-width:220px">${ANCHORS.map((a) => `<option ${a === S.anchor ? "selected" : ""}>${a}</option>`).join("")}</select></div>
    <div class="controls">
      <button class="btn ghost" id="sample">Fill a sample home</button>
      <button class="btn ghost" id="ff7">Skip 1 week</button>
      <button class="btn ghost" id="ff21">Skip 3 weeks</button>
      <button class="btn ghost" id="restart">Back to job complete</button>
      <button class="btn ghost" id="reset">Reset demo</button>
    </div></div>

  <div class="card"><h3>What the AI extracted ${lp ? `<span class="src ${lp.source}">${lp.source === "ai" ? "AI" : "Offline rules"}</span>` : ""}</h3>
    ${lp ? `<p class="muted" style="margin:0 0 8px">“${esc(lp.note)}”</p>
      ${lp.jobs.length ? `<div class="table-wrap"><table class="extract"><thead><tr><th>Job</th><th>Who fixes</th><th>Trade</th><th>Urgency</th><th>Size</th></tr></thead><tbody>
      ${lp.jobs.map((j) => `<tr><td>${esc(j.title)}</td><td>${esc(PAYERS[j.payer])}</td><td>${esc(TRADES[j.trade].label)}</td><td>${esc(URGENCY[j.urgency])}</td><td>${esc(j.size)}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="muted">No home problem found in the note.</p>`}
      ${lp.source === "rules" ? `<p class="alert warn" title="${esc(lp.error.slice(0, 200))}">The AI wasn't reachable here, so simple keyword rules were used instead. On the deployed site with a key, the AI does this step.</p>` : ""}`
      : `<p class="muted" style="margin:0">Nothing captured yet. The AI only splits and labels what the customer says. It never adds problems or suggests checks.</p>`}
  </div>

  <div class="card"><h3>What the code decided</h3>
    <ul class="log" style="max-height:none">
      <li>${p.urgent.length} urgent: shown straight away, never held back.</li>
      ${p.visits.map((v) => `<li>${esc(TRADES[v.trade].label)}: ${v.jobs.length} job${v.jobs.length > 1 ? "s" : ""}, ${fmtMins(v.mins)} → ${v.worth ? "worth one visit (3+ jobs, an hour of work, or one big job)" : "hold and stay quiet"}.</li>`).join("")}
      <li>${p.landlord.length} for the landlord: never suggested as a UC booking.</li>
      <li>${p.diy.length} quick fix${p.diy.length === 1 ? "" : "es"} the customer can do: not bundled.</li>
    </ul></div>

  <div class="card"><h3>Leading indicators from this session</h3>
    <div class="metric-grid">
      <div class="tile"><div class="v">${count("capture")}</div><div class="l">captures</div></div>
      <div class="tile"><div class="v">${items}</div><div class="l">jobs on the list (${items ? Math.round(100 * byAI / items) : 0}% by AI)</div></div>
      <div class="tile"><div class="v">${p.visits.filter((v) => v.worth).length}</div><div class="l">visits worth booking</div></div>
      <div class="tile"><div class="v">${count("open_uc")} of ${count("plan_opened")}</div><div class="l">plans that opened UC</div></div>
      <div class="tile"><div class="v">${count("nudge_shown")} / ${count("stayed_quiet")}</div><div class="l">nudges shown / stayed quiet</div></div>
      <div class="tile"><div class="v">${items ? Math.round(100 * closedByUser / items) : 0}%</div><div class="l">guardrail: removed as not needed or fixed elsewhere</div></div>
    </div>
    <p class="note" style="margin-top:10px">In a pilot these become: share of completed jobs that leave a note, jobs per list, share of lists that reach a worth-a-visit bundle,
      open-UC rate, and the north star, repeat booking within 90 days of the anchor job. "Not needed" checks we aren't inventing needs; "fixed another way" counts jobs still lost to a known person.</p></div>

  ${evalCard()}

  <div class="card"><h3>Event log</h3>
    ${ev.length ? `<ol class="log">${ev.slice(-14).reverse().map((e) => `<li>Day ${e.day} · <b>${esc(e.type.replaceAll("_", " "))}</b>${e.detail ? `: ${esc(e.detail)}` : ""}</li>`).join("")}</ol>` : `<p class="muted" style="margin:0">No events yet.</p>`}</div>

  <div class="card"><h3>What this prototype never does</h3>
    <ul class="never">
      <li>Book a service, see UC's slots, or contact UC or a professional.</li>
      <li>Add problems the customer didn't mention, or prompt "have you checked…".</li>
      <li>Change prices, offer discounts, or touch how professionals are managed.</li>
      <li>Store anything off this device except the note sent to the AI to be labelled.</li>
    </ul></div>`;
}

function evalCard() {
  if (!EVAL || !EVAL.methods?.length) return "";
  const f = (x) => (x && x.n ? `${x.k} of ${x.n}` : "–");
  const rows = [["Right number of jobs", "job_count_right"], ["Trade", "trade"], ["Who fixes it", "who_fixes"], ["Urgency", "urgency"], ["Urgent jobs caught (must be all)", "urgent_recall"]];
  const ms = EVAL.methods;
  const passed = (EVAL.decisions || []).filter((d) => d.pass).length;
  return `<div class="card"><h3>How we check the AI <span class="muted">${EVAL.cases} hand-labelled notes</span></h3>
    <div class="table-wrap"><table class="extract"><thead><tr><th>Check</th>${ms.map((m) => `<th>${m.method === "ai" ? "AI" : "Keyword rules"}</th>`).join("")}</tr></thead><tbody>
    ${rows.map(([l, k]) => `<tr><td>${l}</td>${ms.map((m) => `<td>${f(m[k])}</td>`).join("")}</tr>`).join("")}
    <tr><td>Jobs it invented</td>${ms.map((m) => `<td>${m.invented_jobs}</td>`).join("")}</tr>
    </tbody></table></div>
    <p class="note" style="margin-top:8px">Bundling and prompting are plain code, checked with ${EVAL.decisions.length} fixed scenarios: ${passed} of ${EVAL.decisions.length} pass
      (e.g. an urgent job is never held; landlord jobs are never offered as a UC visit; different trades are never bundled).
      ${ms.some((m) => m.method === "ai") ? "" : "Only the keyword rules have been scored so far; the AI column appears after running the eval with a key."}</p></div>`;
}

// ------------------------------------------------------------------ render + events
function render(keepFocus) {
  const quick = $("#quick")?.value;
  const scroll = $(".app-body")?.scrollTop || 0;
  $("#screen").innerHTML = `<div class="sbar"><span>9:41</span><span>●●● ▮</span></div>` +
    (S.screen === "done" ? screenDone() : screenList()) + sheet() + (ui.toast ? `<div class="toast" role="status">${esc(ui.toast)}</div>` : "");
  $("#bts").innerHTML = bts();
  if (quick && $("#quick")) $("#quick").value = quick;
  if ($(".app-body")) $(".app-body").scrollTop = scroll;
  if (keepFocus) $("#note")?.focus();
}

document.addEventListener("click", (e) => {
  const el = e.target.closest("button, [data-close-sheet], select, input");
  if (!el) { if (ui.menu) { ui.menu = null; render(); } return; }
  const d = el.dataset;
  if (el.id === "save") return capture($("#note").value, "after job");
  if (el.id === "skip") { log("skipped_capture", S.anchor); S.screen = "list"; return render(); }
  if (d.example) { const t = $("#note"); t.value = (t.value ? t.value.replace(/[,.\s]*$/, ", ") : "") + d.example; S.draft = t.value; return; }
  if (d.mic) return listen(d.mic);
  if (el.id === "quickadd") { const q = $("#quick").value; $("#quick").value = ""; return capture(q, "save for later"); }
  if (d.menu) { ui.menu = ui.menu === +d.menu ? null : +d.menu; return render(); }
  if (d.act === "landlord") return moveToLandlord(+d.id);
  if (d.act) return setStatus(+d.id, d.act);
  if (d.plan) return openPlan("visit", d.plan);
  if (d.planUrgent) return openPlan("urgent", +d.planUrgent);
  if (d.pick) { const id = +d.pick; ui.sheet.picked.has(id) ? ui.sheet.picked.delete(id) : ui.sheet.picked.add(id); return render(); }
  if (d.window) { ui.sheet.window = d.window; return render(); }
  if (el.id === "copylist") { log("list_copied", TRADES[ui.sheet.trade].label); return copy(listText(), "List"); }
  if (el.id === "ics") return calendarFile();
  if (el.id === "openuc") return openUC();
  if (d.closeSheet !== undefined && e.target === el) { ui.sheet = null; return render(); }
  if (el.id === "llnote") { log("landlord_note_copied"); return copy(landlordNote(plan(S.items).landlord), "Landlord note"); }
  if (el.id === "sample") { S.screen = "done"; S.draft = SAMPLE; render(); return; }
  if (el.id === "ff7") return fastForward(7);
  if (el.id === "ff21") return fastForward(21);
  if (el.id === "restart") { S.screen = "done"; S.draft = ""; save(); return render(); }
  if (el.id === "reset") { S = fresh(); ui = { sheet: null, menu: null, busy: false, recording: false, toast: "" }; save(); return render(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "rented") { S.rented = e.target.checked; save(); render(); }
  if (e.target.id === "anchor") { S.anchor = e.target.value; save(); render(); }
});
document.addEventListener("input", (e) => { if (e.target.id === "note") S.draft = e.target.value; });
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "quick") { const q = e.target.value; e.target.value = ""; capture(q, "save for later"); }
  if (e.key === "Escape" && ui.sheet) { ui.sheet = null; render(); }
});

document.getElementById("foot").innerHTML = footer();
render();
