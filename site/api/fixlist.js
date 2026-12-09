// POST /api/fixlist  {note, rented}  ->  {jobs:[...], source:"ai", model?}
// The LLM only extracts jobs from what the customer typed or said. Bundling and prompting are
// decided in code (public/assets/fixlist-core.js). Nothing is stored on the server.
import { chatJSON, configured } from "../lib/llm.js";
import { SYSTEM, validateJobs } from "../public/assets/fixlist-core.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  if (!configured()) return res.status(503).json({ error: "No LLM key on the server; the page uses its offline rules instead." });
  const note = String(req.body?.note || "").trim().slice(0, 800);
  const rented = req.body?.rented !== false;
  if (note.length < 3) return res.status(400).json({ error: "Tell us what's bugging you first." });
  try {
    const out = await chatJSON(SYSTEM, `Home: ${rented ? "rented" : "owned"}.\nCustomer's note:\n"""${note}"""`, 3000);
    return res.status(200).json({ jobs: validateJobs(out, { rented }), source: "ai" });
  } catch (e) {
    return res.status(502).json({ error: "The AI didn't answer: " + String(e.message || e).slice(0, 200) });
  }
}
