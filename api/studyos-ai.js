// StudyOS · actualización de materiales: teoría y cuestionarios por tema, fieles a las fuentes (NVIDIA NIM)
const ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';
const MODEL = () => process.env.NVIDIA_NIM_MODEL || 'nvidia/nemotron-3.5-lightning-30b-a3b';

function flatten(m) { const sys = m.filter(x => x.role === 'system').map(x => x.content).join('\n'); const rest = m.filter(x => x.role !== 'system'); if (!sys) return rest; return [{ role: 'user', content: sys + '\n\n' + (rest[0] ? rest[0].content : '') }, ...rest.slice(1)]; }
async function callModel(key, messages, maxTokens = 12000) {
  const r = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ model: MODEL(), messages: flatten(messages), temperature: 0.2, top_p: 0.9, max_tokens: maxTokens, stream: false }),
  });
  const raw = await r.text();
  if (!r.ok) throw new Error(`El modelo respondió HTTP ${r.status}: ${raw.slice(0, 300)}`);
  const text = JSON.parse(raw)?.choices?.[0]?.message?.content;
  if (!text) throw new Error('El modelo no devolvió contenido.');
  return text;
}
function extractJson(text) {
  const t = String(text).replace(/```json|```/gi, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('El modelo no devolvió JSON.');
  return JSON.parse(t.slice(a, b + 1));
}
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = s => (norm(s).match(/[a-z0-9]{4,}/g) || []);

function pickDocs(topic, docs, budget = 30000) {
  const tw = new Set(words(topic.title));
  const scored = docs.map(d => {
    const dw = new Set(words(d.text.slice(0, 60000)));
    let hit = 0; for (const w of tw) if (dw.has(w)) hit++;
    return { d, hit };
  }).sort((a, b) => b.hit - a.hit);
  const out = []; let left = budget;
  for (const { d, hit } of scored) {
    if (left <= 500) break;
    if (!hit && out.length) continue;
    const text = d.text.slice(0, Math.min(left, 15000));
    out.push(`### DOCUMENTO: ${d.name} (${d.kind})\n${text}`); left -= text.length;
  }
  return out.join('\n\n');
}

async function processTopic(key, subject, topic, docs) {
  const sources = pickDocs(topic, docs);
  if (!sources) return null;
  const sys = 'Actuás como asistente académico. Trabajá EXCLUSIVAMENTE con los documentos provistos. No inventes datos, autores, definiciones, citas ni explicaciones. Si la fuente cubre el tema solo parcialmente, desarrollá únicamente lo que la fuente respalda (aunque sea breve) y generá solo las preguntas que esa información permita. Devolvé theory y questions vacíos solamente si las fuentes no contienen NINGUNA información sobre el tema. No mezcles documentos de otros temas sin evidencia. Conservá terminología y enfoque de las fuentes. Respondé SOLO con JSON válido.';
  const usr = `Materia: ${subject}\nTema: ${topic.title}\n${topic.notes ? 'Notas: ' + topic.notes + '\n' : ''}${topic.existingTheory ? 'Teoría existente (mejorala solo si las fuentes aportan más):\n' + String(topic.existingTheory).slice(0, 4000) + '\n' : ''}\nFUENTES:\n${sources}\n\nGenerá teoría suficiente para estudiar el tema y hasta 8 preguntas de opción múltiple (4 opciones A-D, una correcta, explicación basada en la fuente). Formato exacto: {"theory":"...","questions":[{"text":"","options":{"A":"","B":"","C":"","D":""},"correct":"A","explanation":""}]}`;
  const rawOut = await callModel(key, [{ role: 'system', content: sys }, { role: 'user', content: usr }]);
  globalThis.__raw = rawOut;
  const parsed = extractJson(rawOut);
  const questions = (parsed.questions || []).filter(q => q && q.text && q.options && ['A', 'B', 'C', 'D'].includes(String(q.correct).toUpperCase()))
    .map(q => ({ text: String(q.text), options: { A: String(q.options.A || ''), B: String(q.options.B || ''), C: String(q.options.C || ''), D: String(q.options.D || '') }, correct: String(q.correct).toUpperCase(), explanation: String(q.explanation || '') }));
  const theory = String(parsed.theory || '').trim();
  if (!theory && !questions.length) return null;
  return { topicId: topic.id, theory, sourceMaterialIds: [], questions };
}

export default async function handler(req, res) {
  const key = process.env.NVIDIA_NIM_API_KEY;
  if (req.method === 'GET' && req.query && req.query.selftest === 'models') {
    const k = process.env.NVIDIA_NIM_API_KEY;
    if (!k) return res.status(500).json({ ok: false, error: 'Falta NVIDIA_NIM_API_KEY' });
    try { const r = await fetch('https://integrate.api.nvidia.com/v1/models', { headers: { Authorization: `Bearer ${k}` } }); const j = await r.json(); return res.status(200).json({ ok: r.ok, ids: (j.data || []).map(m => m.id).filter(id => /instruct|nemotron|llama|glm|qwen|mistral|deepseek|gemma/i.test(id)) }); }
    catch (e) { return res.status(502).json({ ok: false, error: String(e.message || e) }); }
  }
  if (req.method === 'GET' && req.query && req.query.selftest === 'flow') {
    const text = 'La media aritmética se calcula sumando todos los valores y dividiendo por la cantidad de valores. Es sensible a los valores extremos. La mediana es el valor central de los datos ordenados y no se ve afectada por valores extremos. La moda es el valor que más se repite. El desvío estándar mide la dispersión de los datos respecto de la media. La varianza es el promedio de los cuadrados de los desvíos.';
    const fake = { c: 0, o: null, status(c) { this.c = c; return this; }, json(o) { this.o = o; return this; }, setHeader() {} };
    await handler({ method: 'POST', body: { subject: 'Estadística', topics: [{ id: 't1', title: 'Medidas de tendencia central', notes: '', existingTheory: '' }, { id: 't2', title: 'Medidas de dispersión', notes: '', existingTheory: '' }, { id: 't3', title: 'Historia de Roma', notes: '', existingTheory: '' }], documents: [{ name: 'apunte.txt', kind: 'Apuntes', text }] } }, fake);
    const o = fake.o || {};
    return res.status(200).json({ status: fake.c, ok: o.ok, error: o.error, warnings: o.warnings, topics: (o.topics || []).map(t => ({ id: t.topicId, theoryChars: t.theory.length, questions: t.questions.length })) });
  }
  if (req.method === 'GET' && req.query && req.query.selftest === 'update') {
    if (req.query.m) process.env.NVIDIA_NIM_MODEL = String(req.query.m);
    try { const doc = { name: 'apunte.txt', kind: 'Apuntes', text: 'La media aritmética se calcula sumando todos los valores y dividiendo por la cantidad de valores. Es sensible a los valores extremos. La mediana es el valor central de los datos ordenados y no se ve afectada por valores extremos. La moda es el valor que más se repite en un conjunto de datos.' }; const r = await processTopic(key, 'Estadística', { id: 'demo', title: 'Medidas de tendencia central', notes: '', existingTheory: '' }, [doc]); return res.status(200).json({ raw: String(globalThis.__raw || '').slice(0, 900), ok: !!r, theoryChars: r ? r.theory.length : 0, questions: r ? r.questions.length : 0, firstQuestion: r && r.questions[0] ? r.questions[0].text : null }); }
    catch (e) { return res.status(502).json({ ok: false, error: String(e.message || e) }); }
  }
  if (req.method === 'GET' && req.query && req.query.selftest === '1') {
    if (!key) return res.status(500).json({ ok: false, error: 'Falta NVIDIA_NIM_API_KEY' });
    try { const t = await callModel(key, [{ role: 'user', content: 'Respondé solo: OK' }], 10); return res.status(200).json({ ok: true, model: MODEL(), sample: String(t).slice(0, 40) }); }
    catch (e) { return res.status(502).json({ ok: false, model: MODEL(), error: String(e.message || e) }); }
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ ok: false, error: 'Método no permitido' }); }
  try {
    if (!key) return res.status(500).json({ ok: false, error: 'Falta configurar NVIDIA_NIM_API_KEY en Vercel.' });
    const { subject, topics, documents } = req.body || {};
    if (!Array.isArray(topics) || !topics.length || !Array.isArray(documents) || !documents.length) return res.status(400).json({ ok: false, error: 'Faltan temas o documentos con texto extraído.' });
    const docs = documents.map(d => ({ name: String(d.name || ''), kind: String(d.kind || ''), text: String(d.text || '').slice(0, 50000) })).filter(d => d.text.trim());
    const queue = topics.map(t => ({ id: String(t.id), title: String(t.title || ''), notes: String(t.notes || ''), existingTheory: String(t.existingTheory || '') }));
    const results = [], errors = [];
    let i = 0;
    const deadline = Date.now() + 230000;
    const worker = async () => { while (i < queue.length) { if (Date.now() > deadline) { errors.push('Tiempo agotado: algunos temas quedaron sin procesar. Volvé a presionar Actualizar para completar el resto.'); break; } const t = queue[i++]; try { const r = await processTopic(key, String(subject || ''), t, docs); if (r) results.push(r); } catch (e) { errors.push(`${t.title}: ${String(e.message || e)}`); } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!results.length) return res.status(errors.length ? 502 : 422).json({ ok: false, error: errors.length ? 'No se pudo procesar ningún tema. ' + errors[0] : 'Las fuentes no permitieron desarrollar ningún tema con fiabilidad.' });
    return res.status(200).json({ ok: true, topics: results, warnings: errors });
  } catch (err) { return res.status(502).json({ ok: false, error: String(err && err.message || err) }); }
}
