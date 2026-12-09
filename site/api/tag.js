// POST /api/tag  {text}  ->  {tag}
// Tags one pasted review or post with the same codebook and prompt as tag.py.
import { chatJSON, configured } from "../lib/llm.js";
import { BATCH_INSTR, SCHEMA, SYSTEM } from "../lib/tagger.js";

function allowed(prop) {
  if (!prop) return null;
  if (prop.enum) return prop.enum;
  for (const a of prop.anyOf || []) if (a.enum) return a.enum;
  return null;
}

function problems(tag) {
  if (!tag || typeof tag !== "object") return ["no label returned"];
  const out = [];
  for (const k of SCHEMA.required || []) if (!(k in tag)) out.push(`missing ${k}`);
  for (const [k, prop] of Object.entries(SCHEMA.properties)) {
    const v = tag[k];
    if (v === undefined || v === null) continue;
    const en = allowed(prop);
    if (en && !en.includes(v)) out.push(`${k}=${v}`);
    const items = allowed(prop.items);
    if (items && Array.isArray(v)) v.filter((x) => !items.includes(x)).forEach((x) => out.push(`${k} has ${x}`));
  }
  return out;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  if (!configured()) return res.status(503).json({ error: "The site owner hasn't added an LLM key yet." });
  const text = String(req.body?.text || "").trim().slice(0, 2500);
  if (text.split(/\s+/).length < 4) return res.status(400).json({ error: "Paste at least one full sentence." });
  try {
    const out = await chatJSON(SYSTEM, `${BATCH_INSTR}\n\n### id=pasted | source=pasted\n${text}`);
    const tag = out?.items?.[0]?.tag ?? out?.tag ?? out;
    const errs = problems(tag);
    if (errs.length) {
      return res.status(422).json({ error: "The model's answer didn't fit the codebook (" + errs.slice(0, 3).join(", ") + "). Try again." });
    }
    return res.status(200).json({ tag });
  } catch (e) {
    return res.status(502).json({ error: "The model didn't answer: " + String(e.message || e).slice(0, 250) });
  }
}
