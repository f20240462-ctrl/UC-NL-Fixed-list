// Calls a free OpenAI-compatible LLM from a Vercel function. Keys live in Vercel's
// Environment Variables (Project Settings > Environment Variables), never in the browser.
//
//   GEMINI_API_KEY   required (or GROQ_API_KEY / OPENROUTER_API_KEY)
//   LLM_PROVIDER     default provider for model ids without a prefix (default: gemini)
//   LLM_MODEL        comma-separated chain, e.g. gemini-3.8-flash,gemini-flash-latest,groq:openai/gpt-oss-120b
//                    if one model is out of quota or missing, the next one is tried

const PROVIDERS = {
  gemini: { base: "https://generativelanguage.googleapis.com/v1beta/openai", key: "GEMINI_API_KEY", model: "gemini-2.5-flash" },
  groq: { base: "https://api.groq.com/openai/v1", key: "GROQ_API_KEY", model: "openai/gpt-oss-120b" },
  openrouter: { base: "https://openrouter.ai/api/v1", key: "OPENROUTER_API_KEY", model: "openai/gpt-oss-120b:free" },
};

function chain() {
  const def = (process.env.LLM_PROVIDER || "gemini").toLowerCase();
  const raw = process.env.LLM_MODEL || (PROVIDERS[def] || PROVIDERS.gemini).model;
  return raw.split(",").map((s) => s.trim()).filter(Boolean).map((m) => {
    const i = m.indexOf(":");
    const p = i > 0 ? m.slice(0, i) : "";
    return PROVIDERS[p] && m.slice(i + 1) ? [p, m.slice(i + 1)] : [PROVIDERS[def] ? def : "gemini", m];
  });
}

export function configured() {
  return chain().some(([p]) => process.env[PROVIDERS[p].key]);
}

function parseJSON(txt) {
  let t = String(txt || "").trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  if (!t.startsWith("{") && !t.startsWith("[")) {
    const m = t.match(/[\[{][\s\S]*[\]}]/); // models without JSON mode may add a sentence first
    if (m) t = m[0];
  }
  return JSON.parse(t);
}

export async function chatJSON(system, user, maxTokens = 8000) {
  let lastErr = "No LLM key is set on the server.";
  for (const [prov, model] of chain()) {
    const cfg = PROVIDERS[prov];
    const key = process.env[cfg.key];
    if (!key) continue;
    let json = true, sys = true, max = maxTokens;
    for (let attempt = 0; attempt < 4; attempt++) {
      const messages = sys
        ? [{ role: "system", content: system }, { role: "user", content: user }]
        : [{ role: "user", content: system + "\n\n" + user }];
      const body = { model, messages, temperature: 0, max_tokens: max };
      if (json) body.response_format = { type: "json_object" };
      let r;
      try {
        r = await fetch(`${cfg.base}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      } catch (e) {
        lastErr = `${prov}/${model}: ${e.message}`;
        break;
      }
      if (r.ok) {
        const d = await r.json();
        try {
          return parseJSON(d.choices?.[0]?.message?.content);
        } catch {
          lastErr = `${prov}/${model}: the answer was not valid JSON`;
          break;
        }
      }
      const t = await r.text();
      lastErr = `${prov}/${model}: HTTP ${r.status} ${t.slice(0, 200)}`;
      if (r.status === 400 && json && /json|response_format|mime/i.test(t)) { json = false; continue; }
      if (r.status === 400 && sys && /instruction|system/i.test(t)) { sys = false; continue; }
      if (r.status === 400 && max > 8192 && /max_tokens|max_output|maximum/i.test(t)) { max = 8192; continue; }
      // Groq counts input + max_tokens against its per-minute cap: shrink the reply budget and retry
      if (r.status === 413 && max > 2048) { max = max > 4096 ? 4096 : 2048; continue; }
      break; // quota (429), missing model (404) or server error: try the next model in the chain
    }
  }
  throw new Error(lastErr);
}
