// POST /api/ask  {question, items:[{id, f, b, t}]}  ->  {enough_evidence, points:[{point, ids}], caveat}
// The browser picks the matching conversations from the corpus; this function only asks the LLM
// and throws away any point that doesn't cite one of the conversations it was given.
import { chatJSON, configured } from "../lib/llm.js";

const SYSTEM =
  "You answer product research questions using ONLY the numbered conversations given. Every point must " +
  "cite 1-3 ids that directly support it. If the conversations don't answer the question, set " +
  'enough_evidence to false. Return JSON {"enough_evidence": bool, "points": [{"point": str, "ids": [str]}], ' +
  '"caveat": str}. 3-5 points, plain language, no more than 30 words each.';

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  if (!configured()) return res.status(503).json({ error: "The site owner hasn't added an LLM key yet." });
  const question = String(req.body?.question || "").trim().slice(0, 300);
  const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 40).map((it) => ({
    id: String(it.id || "").slice(0, 40), f: String(it.f || "").slice(0, 20),
    b: String(it.b || "").slice(0, 40), t: String(it.t || "").slice(0, 500),
  }));
  if (!question || items.length < 3) return res.status(400).json({ error: "Not enough matching conversations to answer." });

  const ctx = items.map((it) => `[${it.id}] (${it.f}; did next: ${it.b}) ${it.t}`).join("\n");
  try {
    const out = await chatJSON(SYSTEM, `Question: ${question}\n\nConversations:\n${ctx}`);
    const known = new Set(items.map((i) => i.id));
    const points = (Array.isArray(out?.points) ? out.points : [])
      .map((p) => ({ point: String(p?.point || "").slice(0, 400), ids: (p?.ids || []).map(String).filter((i) => known.has(i)).slice(0, 3) }))
      .filter((p) => p.point && p.ids.length);
    return res.status(200).json({
      enough_evidence: Boolean(out?.enough_evidence) && points.length >= 2,
      points,
      caveat: String(out?.caveat || "").slice(0, 400),
    });
  } catch (e) {
    return res.status(502).json({ error: "The model didn't answer: " + String(e.message || e).slice(0, 250) });
  }
}
