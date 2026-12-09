// Fix List core: shared by the browser (prototype.js), the Vercel function (api/fixlist.js)
// and the eval script (scripts/eval-fixlist.mjs). Pure functions, no DOM, no network.
//
// Split of work, on purpose:
//   the LLM only EXTRACTS: messy note -> separate jobs with trade, who fixes it, urgency, size.
//   plain code DECIDES: what bundles into one visit, when to prompt, when to stay quiet.
// So the decisions are predictable, testable and never invented by the model.

export const TRADES = {
  plumber: { label: "Plumber", uc: "Plumber: tap, leak and drain repair" },
  electrician: { label: "Electrician", uc: "Electrician: switch, socket and fan repair" },
  carpenter: { label: "Carpenter", uc: "Carpenter: door, hinge and furniture repair" },
  appliance_repair: { label: "Appliance repair", uc: "Appliance repair (washing machine, fridge, RO)" },
  ac_service: { label: "AC service", uc: "AC service and repair" },
  cleaning: { label: "Cleaning", uc: "Bathroom, kitchen or full home cleaning" },
  pest_control: { label: "Pest control", uc: "Pest control" },
  painting: { label: "Painting and walls", uc: "Painting and waterproofing" },
  other: { label: "Other", uc: "Search the Urban Company app" },
};
export const PAYERS = { you: "Book it", landlord: "Landlord or building", diy: "Do it yourself" };
export const URGENCY = { urgent: "Urgent", soon: "Soon", can_wait: "Can wait" };
export const SIZES = { small: 20, medium: 45, large: 120 }; // rough minutes on site

// A visit is "worth booking" when a trade has at least this much work queued.
export const WORTH_VISIT = { minItems: 3, minMinutes: 60 };

export const SYSTEM = `You turn a customer's quick note about small problems at home into separate, structured jobs.
The customer lives in an Indian city. Extract ONLY problems the customer actually states. Never add problems
they did not mention, never suggest checks, never upsell.

For each problem return:
- title: 2-6 plain words, e.g. "Bathroom tap dripping"
- said: the customer's own words for it, copied from the note
- trade: one of plumber, electrician, carpenter, appliance_repair, ac_service, cleaning, pest_control, painting, other
- payer: "you" (a service they would book), "landlord" (only if the home is rented AND it is a building, structural
  or fixed-installation fault: seepage, damp wall, cracked tile, wiring inside walls, main water line, building pump,
  broken door frame), or "diy" (a 2-minute fix needing no tools or skills, e.g. resetting a tripped switch, replacing a bulb)
- urgency: "urgent" if there is any safety risk or active damage (sparks, burning smell, shock, gas smell, water
  leaking or flooding now, no water or no power at all); "soon" if it is getting worse or blocks daily use;
  otherwise "can_wait"
- size: "small" (under ~30 min for a pro), "medium" (about an hour), or "large" (half a day or more)
- safety: one short instruction if urgent and there is a safety step (e.g. "Switch off this circuit at the MCB"), else null

Return JSON: {"jobs": [ ... ]}. If the note has no home problem, return {"jobs": []}.`;

const pick = (v, allowed, dflt) => (Object.prototype.hasOwnProperty.call(allowed, v) ? v : dflt);

// Keep only well-formed jobs; anything outside the allowed values falls back to a safe default.
export function validateJobs(raw, { rented = true } = {}) {
  const list = Array.isArray(raw?.jobs) ? raw.jobs : Array.isArray(raw) ? raw : [];
  return list.slice(0, 12).map((j) => {
    const urgency = pick(j?.urgency, URGENCY, "soon");
    let payer = pick(j?.payer, PAYERS, "you");
    if (payer === "landlord" && !rented) payer = "you";
    return {
      title: String(j?.title || j?.said || "Home job").slice(0, 60),
      said: String(j?.said || j?.title || "").slice(0, 160),
      trade: pick(j?.trade, TRADES, "other"),
      payer,
      urgency,
      size: pick(j?.size, SIZES, "small"),
      safety: urgency === "urgent" && j?.safety ? String(j.safety).slice(0, 120) : null,
    };
  }).filter((j) => j.title.trim());
}

// ------------------------------------------------------------------ offline rules
// Used when the AI is unavailable (local preview, quota out). Deliberately simple; the eval
// script reports how much worse it is than the AI, which is part of the story.
const RULES = [
  ["electrician", /switch|socket|\bplug|spark|shock|\bfans?\b|\blights?\b|bulb|tube ?light|wiring|\bwires?\b|\bmcb\b|fuse|inverter|\bpower\b|regulator|doorbell/i],
  ["plumber", /tap|leak|drip|pipe|flush|toilet|commode|drain|sink|basin|shower|geyser|water pressure|clog|choke|tank|faucet/i],
  ["painting", /paint|damp|seepage|peel|crack|wall stain|mould|mold|fungus/i],
  ["pest_control", /cockroach|\bants?\b|termite|\brats?\b|\bmice\b|\bmouse\b|bed ?bugs?|mosquito|lizard|\bpests?\b/i],
  ["ac_service", /\bac\b|air ?con|cooling/i],
  ["appliance_repair", /washing machine|fridge|refrigerator|\bro\b|purifier|microwave|chimney|mixer|\boven\b|\btv\b/i],
  ["carpenter", /door|hinge|lock|drawer|cupboard|wardrobe|almirah|cabinet|bed|chair|table|window|handle|latch|sliding/i],
  ["cleaning", /clean|dirty|stain|grease|dust|smell|sofa|carpet|bathroom tiles|kitchen tiles/i],
];
const URGENT = /spark|shock|burn|smoke|gas smell|flood|leaking (?:fast|badly|a lot)|no water|no power|short circuit|overflow/i;
const SOON = /worse|every day|daily|can't use|cant use|not working|stopped|broken|keeps|again/i;
const LANDLORD = /seepage|damp|crack|main (?:water )?line|water pump|building pump|ceiling|\btiles?\b|door frame|inside the wall|concealed/i;
const DIY = /bulb|tripped|reset|battery|remote/i;

export function ruleParse(text, { rented = true } = {}) {
  const parts = String(text || "")
    .split(/\n|;|\.|,(?=\s*(?:and\s+)?[a-z])|\band\b(?=\s+(?:the|my|a|bathroom|kitchen|bedroom|balcony|hall))/i)
    .map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 2);
  return parts.slice(0, 12).map((p) => {
    const trade = (RULES.find(([, re]) => re.test(p)) || ["other"])[0];
    const urgency = URGENT.test(p) ? "urgent" : SOON.test(p) ? "soon" : "can_wait";
    const payer = DIY.test(p) ? "diy" : rented && LANDLORD.test(p) ? "landlord" : "you";
    const title = p.replace(/^(?:also|and|the|my)\s+/i, "").replace(/\s+(?:when|because|since|every|all|near)\b.*$/i, "").split(/\s+/).slice(0, 6).join(" ");
    return {
      title: title.charAt(0).toUpperCase() + title.slice(1, 60), said: p, trade, payer, urgency,
      size: /not working|broken|stopped|replace/i.test(p) ? "medium" : "small",
      safety: urgency === "urgent" && trade === "electrician" ? "Switch off this circuit at the MCB until it is fixed" :
        urgency === "urgent" && trade === "plumber" ? "Close the nearest water valve if you can" : null,
    };
  });
}

// ------------------------------------------------------------------ decisions (code, not AI)
export const minutes = (jobs) => jobs.reduce((s, j) => s + (SIZES[j.size] || 20), 0);

// Group open jobs into what the customer should do with them.
export function plan(items) {
  const open = items.filter((i) => i.status === "open");
  const urgent = open.filter((i) => i.urgency === "urgent" && i.payer !== "diy");
  const landlord = open.filter((i) => i.payer === "landlord" && i.urgency !== "urgent");
  const diy = open.filter((i) => i.payer === "diy");
  const byTrade = {};
  for (const i of open) {
    if (i.payer !== "you" || i.urgency === "urgent") continue;
    (byTrade[i.trade] ||= []).push(i);
  }
  const visits = Object.entries(byTrade).map(([trade, jobs]) => {
    const mins = minutes(jobs);
    const worth = jobs.length >= WORTH_VISIT.minItems || mins >= WORTH_VISIT.minMinutes || jobs.some((j) => j.size === "large");
    const need = Math.max(0, WORTH_VISIT.minItems - jobs.length);
    return { trade, jobs, mins, worth, need };
  }).sort((a, b) => (b.worth - a.worth) || (b.mins - a.mins));
  return { urgent, landlord, diy, visits };
}

// Should the app interrupt the customer? Only for something they can act on now.
export function nudge(items, { mutedUntil = 0, now = Date.now() } = {}) {
  const p = plan(items);
  if (p.urgent.length) return { show: true, kind: "urgent", text: p.urgent.length > 1 ? `${p.urgent.length} jobs need fixing today.` : `${p.urgent[0].title}. Get this one fixed today.` };
  if (now < mutedUntil) return { show: false, reason: "You asked for a quiet week." };
  const ready = p.visits.find((v) => v.worth);
  if (ready) {
    return { show: true, kind: "ready", trade: ready.trade,
      text: `Your ${ready.jobs.length} ${TRADES[ready.trade].label.toLowerCase()} jobs now make one visit worth booking (about ${fmtMins(ready.mins)}).` };
  }
  const nearest = p.visits[0];
  return { show: false, reason: nearest
    ? `Nothing is worth a visit yet: ${nearest.jobs.length} ${TRADES[nearest.trade].label.toLowerCase()} job${nearest.jobs.length > 1 ? "s" : ""} so far. Staying quiet.`
    : "Your list is empty. Staying quiet." };
}

export function fmtMins(m) {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}
