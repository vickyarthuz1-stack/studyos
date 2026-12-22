// StudyOS · asistente de IA y generación de cuestionarios (NVIDIA NIM, API compatible con OpenAI)
const ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

function flatten(m) { const sys = m.filter(x => x.role === 'system').map(x => x.content).join('\n'); const rest = m.filter(x => x.role !== 'system'); if (!sys) return rest; return [{ role: 'user', content: sys + '\n\n' + (rest[0] ? rest[0].content : '') }, ...rest.slice(1)]; }
async function callModel(key, messages, { json = false, maxTokens = 8000 } = {}) {
  const model = process.env.NVIDIA_NIM_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b';
  const r = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ model, messages: flatten(messages), temperature: 0.2, top_p: 0.9, max_tokens: maxTokens, stream: false }),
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
  if (req.method === 'GET' && req.query && req.query.selftest === 'probe') {
    const k = process.env.NVIDIA_NIM_API_KEY, id = String(req.query.m || '');
    const t0 = Date.now(), ac = new AbortController(), to = setTimeout(() => ac.abort(), 20000);
    try {
      const r = await fetch(ENDPOINT, { method: 'POST', signal: ac.signal, headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id, messages: [{ role: 'user', content: 'Respondé solo con la palabra: OK' }], max_tokens: Number(req.query.t) || 20, temperature: 0 }) });
      const txt = await r.text(); let sample = '';
      let rc = ''; try { const m = JSON.parse(txt)?.choices?.[0]?.message; sample = String(m?.content || '').slice(0, 80); rc = String(m?.reasoning_content || m?.reasoning || '').slice(0, 80); } catch { sample = txt.slice(0, 120); }
      return res.status(200).json({ id, status: r.status, ms: Date.now() - t0, sample, reasoningStart: rc });
    } catch (e) { return res.status(200).json({ id, status: 0, ms: Date.now() - t0, error: String(e.name === 'AbortError' ? 'timeout 20s' : e.message || e) }); }
    finally { clearTimeout(to); }
  }
  if (req.method === 'GET' && req.query && req.query.selftest === 'flow') {
    if (req.query.m) process.env.NVIDIA_NIM_MODEL = String(req.query.m);
    const docs = [{ name: 'apunte.txt', kind: 'Apuntes', text: 'La media aritmética se calcula sumando todos los valores y dividiendo por la cantidad de valores. Es sensible a los valores extremos. La mediana es el valor central de los datos ordenados y no se ve afectada por valores extremos. La moda es el valor que más se repite en un conjunto de datos.' }];
    const outs = {};
    for (const mode of ['chat', 'quiz', 'chat-fuera']) {
      const fake = { c: 0, o: null, status(c) { this.c = c; return this; }, json(o) { this.o = o; return this; }, setHeader() {} };
      await handler({ method: 'POST', body: { mode: mode === 'quiz' ? 'quiz' : 'chat', subject: 'Estadística', question: mode === 'chat-fuera' ? '¿Quién ganó el mundial de 1950?' : '¿Qué es la media aritmética y cuándo conviene usar la mediana?', topicTitle: 'Medidas de tendencia central', count: 4, documents: docs, topics: [] } }, fake);
      const o = fake.o || {};
      outs[mode] = { status: fake.c, ok: o.ok, answer: o.answer ? String(o.answer).slice(0, 500) : undefined, questions: o.questions ? o.questions.length : undefined, sample: o.questions && o.questions[0] ? o.questions[0] : undefined, error: o.error };
    }
    return res.status(200).json(outs);
  }
  if (req.method === 'GET' && req.query && req.query.selftest === '1') {
    const k = process.env.NVIDIA_NIM_API_KEY;
    if (!k) return res.status(500).json({ ok: false, error: 'Falta NVIDIA_NIM_API_KEY' });
    try { const t = await callModel(k, [{ role: 'user', content: 'Respondé solo: OK' }], { maxTokens: 10 }); return res.status(200).json({ ok: true, model: process.env.NVIDIA_NIM_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b', sample: String(t).slice(0, 40) }); }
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
      const out = await callModel(key, [{ role: 'system', content: sys }, { role: 'user', content: usr }], { maxTokens: 12000 });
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
    const answer = await callModel(key, [{ role: 'system', content: sys }, { role: 'user', content: usr }], { maxTokens: 8000 });
    return res.status(200).json({ ok: true, answer });
  } catch (err) {
    return res.status(502).json({ ok: false, error: String(err && err.message || err) });
  }
}
