'use strict';
// Spitch client for Ìrántí: speech-to-text AND text-to-speech.
// Pattern reused from Sabi Eye's lib/spitch.js (TTS), extended with STT.
//
// STT — POST https://api.spitch.app/v1/transcriptions (multipart/form-data)
//   fields: `language` (ISO 639 code, e.g. yo/ha/ig/en) + `content` (audio
//   file) OR `url` (public audio URL). Exactly one audio source.
//   Response JSON includes `text`.
//   Docs: https://developers.spitch.app/docs/code/audio-transcription
//         https://developers.spitch.app/docs/advanced/files
// TTS — POST https://api.spitch.app/v1/speech (JSON)
//   { text, voice, language, format, speed } -> streamed audio bytes.
//   Docs: https://developers.spitch.app/docs/api-reference/speech/text-to-speech
//
// The API key is read from the server environment only. No key is stored
// here and none is ever sent to a browser or a caller.

const API_BASE = 'https://api.spitch.app/v1';
const { LANGUAGES } = require('./languages');

const MAX_TEXT = 3000;

function requireKey(apiKey) {
  if (!apiKey) throw Object.assign(new Error('SPITCH_API_KEY is not set'), { code: 'NO_KEY' });
}

function clampSpeed(s) {
  const n = Number(s);
  if (!Number.isFinite(n)) return 1;
  return Math.min(1.2, Math.max(0.7, Math.round(n * 100) / 100));
}

/**
 * Transcribe one finished utterance.
 * @param {object} opts
 * @param {string} opts.apiKey
 * @param {Buffer} opts.audioWav - a WAV buffer (see src/audio.js)
 * @param {string} opts.language - call language code (en|yo|ha|ig|pcm)
 * @param {function} [opts.fetchImpl]
 * @returns {Promise<{text: string, language: string}>}
 * For Pidgin the docs list no STT code, so the documented English code is
 * sent instead (see src/languages.js) and the caller is told via `language`.
 */
async function transcribe({ apiKey, audioWav, language, fetchImpl = fetch, timeoutMs = 30000 }) {
  requireKey(apiKey);
  if (!audioWav || !audioWav.length) throw Object.assign(new Error('no audio to transcribe'), { code: 'EMPTY' });
  const { sttCodeFor } = require('./languages');
  const sttLanguage = sttCodeFor(language);
  const form = new FormData();
  form.append('language', sttLanguage);
  form.append('content', new Blob([audioWav], { type: 'audio/wav' }), 'utterance.wav');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${API_BASE}/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: ctrl.signal
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Object.assign(new Error(`Spitch STT error ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
    }
    const data = await res.json();
    return { text: typeof data.text === 'string' ? data.text.trim() : '', language: sttLanguage };
  } finally {
    clearTimeout(timer);
  }
}

/** Pick a voice id: explicit known id, gender, else the language default. */
function pickVoice(language, voice) {
  const lang = LANGUAGES[language] || LANGUAGES.en;
  const all = Object.values(LANGUAGES).flatMap(l => l.ttsVoices);
  if (typeof voice === 'string') {
    const v = voice.toLowerCase();
    if (all.includes(v)) return v;
  }
  return lang.ttsVoice;
}

/**
 * Generate speech. Returns { audio: Buffer, contentType }.
 * format 'mulaw' is what Twilio Media Streams plays back (8 kHz mu-law).
 * If Spitch rejects the mulaw request, the caller should fall back to mp3
 * and transcode — that path is NOT implemented yet; see STATUS.md.
 * For Pidgin, if Spitch rejects the language code, retries once without it
 * (every Spitch voice can read any text; the Pidgin voices then read it
 * as written). Same fallback Sabi Eye uses.
 */
async function synthesize({ apiKey, text, language, voice, speed = 1, format = 'mulaw', fetchImpl = fetch, timeoutMs = 15000 }) {
  requireKey(apiKey);
  if (!text || !String(text).trim()) throw Object.assign(new Error('no text to speak'), { code: 'EMPTY' });
  const body = {
    text: String(text).slice(0, MAX_TEXT),
    voice: pickVoice(language, voice),
    language,
    format,
    speed: clampSpeed(speed)
  };
  if (format === 'mulaw') body.sample_rate = 8000;
  try {
    return await callSpeech({ apiKey, body, fetchImpl, timeoutMs });
  } catch (err) {
    if (language === 'pcm' && err.code === 'UPSTREAM' && [400, 422].includes(err.status)) {
      const { language: _drop, ...noLang } = body;
      return callSpeech({ apiKey, body: noLang, fetchImpl, timeoutMs });
    }
    throw err;
  }
}

async function callSpeech({ apiKey, body, fetchImpl, timeoutMs }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${API_BASE}/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Object.assign(new Error(`Spitch TTS error ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw Object.assign(new Error('Spitch returned no audio'), { code: 'EMPTY' });
    return { audio: buf, contentType: (res.headers && res.headers.get && res.headers.get('content-type')) || 'audio/basic' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { transcribe, synthesize, pickVoice, clampSpeed, API_BASE, MAX_TEXT };
