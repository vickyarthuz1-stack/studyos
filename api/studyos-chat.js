// StudyOS · asistente de IA y generación de cuestionarios (NVIDIA NIM, API compatible con OpenAI)
const ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

async function callModel(key, messages, { json = false, maxTokens = 3500 } = {}) {
  const model = process.env.NVIDIA_NIM_MODEL || 'meta/llama-3.3-70b-instruct';
  const r = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ model, messages, temperature: 0.2, top_p: 0.9, max_tokens: maxTokens, stream: false }),
  });
  const raw = await r.text();
  if (!r.ok) throw new Error(`El modelo respondió HTTP ${r.status}: ${raw.slice(0, 300)}`);
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('Respuesta del modelo no válida.'); }
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('El modelo no devolvió contenido.');
  return text;
}

function extractJson(text) {
  const t = String(text).replace(/```json|```/gi, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('El modelo no devolvió JSON.');
  return JSON.parse(t.slice(a, b + 1));
}

function packSources(documents, topics, budget = 60000) {
  let left = budget;
  const docs = [];
  for (const d of documents || []) {
    if (left <= 0) break;
    const text = String(d.text || '').slice(0, Math.min(20000, left));
    if (!text.trim()) continue;
    left -= text.length;
    docs.push(`### DOCUMENTO: ${String(d.name || '').slice(0, 120)} (${String(d.kind || '').slice(0, 60)})\n${text}`);
  }
  const th = (topics || []).map(t => `### TEORÍA DEL TEMA: ${String(t.title || '').slice(0, 160)}\n${String(t.theory || '').slice(0, 4000)}`).filter(x => x.length > 40);
  return { docs, th, empty: !docs.length && !th.length };
}

export default async function handler(req, res) {
  if (req.method === 'GET' && req.query && req.query.selftest === 'models') {
    const k = process.env.NVIDIA_NIM_API_KEY;
    if (!k) return res.status(500).json({ ok: false, error: 'Falta NVIDIA_NIM_API_KEY' });
    try { const r = await fetch('https://integrate.api.nvidia.com/v1/models', { headers: { Authorization: `Bearer ${k}` } }); const j = await r.json(); return res.status(200).json({ ok: r.ok, ids: (j.data || []).map(m => m.id).filter(id => /instruct|nemotron|llama|glm|qwen|mistral|deepseek|gemma/i.test(id)) }); }
    catch (e) { return res.status(502).json({ ok: false, error: String(e.message || e) }); }
  }
  if (req.method === 'GET' && req.query && req.query.selftest === '1') {
    const k = process.env.NVIDIA_NIM_API_KEY;
    if (!k) return res.status(500).json({ ok: false, error: 'Falta NVIDIA_NIM_API_KEY' });
    try { const t = await callModel(k, [{ role: 'user', content: 'Respondé solo: OK' }], { maxTokens: 10 }); return res.status(200).json({ ok: true, model: process.env.NVIDIA_NIM_MODEL || 'meta/llama-3.3-70b-instruct', sample: String(t).slice(0, 40) }); }
    catch (e) { return res.status(502).json({ ok: false, error: String(e.message || e) }); }
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Método no permitido' }); }
  try {
    const key = process.env.NVIDIA_NIM_API_KEY;
    if (!key) return res.status(500).json({ ok: false, error: 'Falta configurar NVIDIA_NIM_API_KEY en Vercel.' });
    const { mode, subject, question, topicTitle, documents, topics, count } = req.body || {};
    const src = packSources(documents, topics);
    if (src.empty) return res.status(400).json({ ok: false, error: 'No hay fuentes con texto legible para esta consulta.' });
    const sources = [...src.docs, ...src.th].join('\n\n');

    if (mode === 'quiz') {
      const n = Math.max(3, Math.min(15, Number(count) || 8));
      const sys = 'Sos un docente universitario. Trabajás EXCLUSIVAMENTE con las fuentes provistas. No inventes datos, autores, citas ni conceptos que no estén en ellas. Si las fuentes no alcanzan para una pregunta, no la escribas. Respondé SOLO con JSON válido, sin texto adicional.';
      const usr = `Materia: ${String(subject || '')}\nTema: ${String(topicTitle || '')}\n\nFUENTES:\n${sources}\n\nGenerá hasta ${n} preguntas de opción múltiple sobre el tema indicado, con 4 opciones (A, B, C, D), una sola correcta y una explicación breve basada en la fuente. Formato exacto: {"questions":[{"text":"...","options":{"A":"","B":"","C":"","D":""},"correct":"A","explanation":"..."}]}`;
      const out = await callModel(key, [{ role: 'system', content: sys }, { role: 'user', content: usr }], { maxTokens: 4000 });
      const parsed = extractJson(out);
      const questions = (parsed.questions || []).filter(q => q && q.text && q.options && ['A', 'B', 'C', 'D'].includes(String(q.correct).toUpperCase()))
        .map(q => ({ text: String(q.text), options: { A: String(q.options.A || ''), B: String(q.options.B || ''), C: String(q.options.C || ''), D: String(q.options.D || '') }, correct: String(q.correct).toUpperCase(), explanation: String(q.explanation || '') }));
      if (!questions.length) return res.status(422).json({ ok: false, error: 'Las fuentes no permitieron generar preguntas fiables para este tema.' });
      return res.status(200).json({ ok: true, questions });
    }

    const q = String(question || '').trim();
    if (!q) return res.status(400).json({ ok: false, error: 'Falta la pregunta.' });
    const sys = 'Sos el asistente de estudio de un estudiante universitario. Respondé en español, claro y de nivel universitario. Regla central: basá la respuesta EXCLUSIVAMENTE en las fuentes provistas. Estructurá la respuesta en dos partes: (1) "Según tus documentos:" con lo que las fuentes sostienen y, cuando puedas, el nombre del documento o tema del que sale; (2) solo si es imprescindible, "Información complementaria (no figura en tus documentos):" claramente separada y marcada como externa. Si las fuentes no contienen la respuesta, decilo explícitamente y no inventes autores, citas, páginas ni datos.';
    const usr = `Materia: ${String(subject || '')}\n\nFUENTES:\n${sources}\n\nPREGUNTA DEL ESTUDIANTE: ${q.slice(0, 2000)}`;
    const answer = await callModel(key, [{ role: 'system', content: sys }, { role: 'user', content: usr }], { maxTokens: 2000 });
    return res.status(200).json({ ok: true, answer });
  } catch (err) {
    return res.status(502).json({ ok: false, error: String(err && err.message || err) });
  }
}
