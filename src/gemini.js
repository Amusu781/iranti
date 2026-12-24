'use strict';
// Minimal Gemini conversation client for Ìrántí.
// Pattern reused from Sabi Eye's lib/gemini.js: one generateContent call,
// main model with automatic fallback to the lite model on 429/500/503 or
// timeout. The API key is read from the environment on the server only.

const DEFAULT_MODEL = 'gemini-3.8-flash';
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

function parseReply(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { status: 'unsure', spoken: '', intent: 'unclear' };
  }
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const obj = JSON.parse(cleaned);
    return {
      status: obj.status === 'unsure' ? 'unsure' : 'ok',
      spoken: typeof obj.spoken === 'string' ? obj.spoken.trim() : '',
      intent: typeof obj.intent === 'string' ? obj.intent.trim() : 'unclear'
    };
  } catch (_) {
    return { status: 'ok', spoken: cleaned, intent: 'unclear' };
  }
}

async function askOnce({ apiKey, model = DEFAULT_MODEL, system, user, fetchImpl = fetch, timeoutMs = 20000 }) {
  if (!apiKey) throw Object.assign(new Error('GEMINI_API_KEY is not set'), { code: 'NO_KEY' });
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: {
      temperature: 0.3,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          status: { type: 'STRING', enum: ['ok', 'unsure'] },
          spoken: { type: 'STRING' },
          intent: { type: 'STRING', enum: ['confirm_taken', 'not_taken', 'ask_later', 'help', 'unclear', 'end'] }
        },
        required: ['status', 'spoken', 'intent']
      }
    }
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`Gemini error ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
  }
  const data = await res.json();
  const cand = data && data.candidates && data.candidates[0];
  const text = cand ? (cand.content && cand.content.parts || []).map(p => p.text || '').join('') : '';
  return parseReply(text);
}

async function askGemini(opts) {
  try {
    return await askOnce(opts);
  } catch (err) {
    const busy = err.code === 'UPSTREAM' && [429, 500, 503].includes(err.status);
    const timedOut = err.name === 'AbortError';
    const model = opts.model || DEFAULT_MODEL;
    if ((busy || timedOut) && FALLBACK_MODEL && model !== FALLBACK_MODEL) {
      return askOnce({ ...opts, model: FALLBACK_MODEL });
    }
    throw err;
  }
}

module.exports = { askGemini, parseReply, DEFAULT_MODEL, FALLBACK_MODEL, API_BASE };
