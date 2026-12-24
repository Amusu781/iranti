'use strict';
// Ìrántí tests. Run with `npm test`. No credentials, no network, no
// Twilio/Spitch/Gemini calls — every test here works with the keys unset.

const test = require('node:test');
const assert = require('node:assert/strict');

const { loadConfig } = require('../src/config');
const { LANGUAGES, sttCodeFor, pickLanguage } = require('../src/languages');
const { ReminderStore } = require('../src/store');
const { mulawToPcm16, pcm16ToWav, mulawBufferToWav } = require('../src/audio');
const { transcribe, synthesize, pickVoice } = require('../src/spitch');
const { parseReply } = require('../src/gemini');
const { buildSystem, openingLine } = require('../src/prompts');

test('config: empty env reports the Twilio keys as missing', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.twilioReady, false);
  assert.deepEqual(cfg.missing, ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER']);
  assert.equal(cfg.spitchReady, false);
  assert.equal(cfg.geminiReady, false);
});

test('config: filled env reports ready', () => {
  const cfg = loadConfig({
    TWILIO_ACCOUNT_SID: 'ACxxx', TWILIO_AUTH_TOKEN: 'tok',
    TWILIO_PHONE_NUMBER: '+15551234567', SPITCH_API_KEY: 'sp', GEMINI_API_KEY: 'gm'
  });
  assert.equal(cfg.twilioReady, true);
  assert.deepEqual(cfg.missing, []);
  assert.equal(cfg.spitchReady, true);
  assert.equal(cfg.geminiReady, true);
});

test('languages: STT verified for en/yo/ha/ig, Pidgin falls back to en', () => {
  for (const code of ['en', 'yo', 'ha', 'ig']) {
    assert.equal(LANGUAGES[code].sttSupported, true, code);
    assert.equal(sttCodeFor(code), code);
  }
  assert.equal(LANGUAGES.pcm.sttSupported, false);
  assert.equal(LANGUAGES.pcm.sttCode, null);
  assert.equal(sttCodeFor('pcm'), 'en');
  assert.equal(pickLanguage('xx'), 'en');
});

test('languages: every language has a TTS voice', () => {
  for (const [code, lang] of Object.entries(LANGUAGES)) {
    assert.ok(lang.ttsVoices.includes(lang.ttsVoice), code);
    assert.equal(pickVoice(code), lang.ttsVoice);
  }
  assert.equal(pickVoice('yo'), 'sade');
  assert.equal(pickVoice('pcm'), 'justice');
});

test('store: add / get / list / update / markTaken / remove', () => {
  const store = new ReminderStore();
  const r = store.add({
    elderName: 'Mama Ada', phone: '+2348012345678', medicine: 'Paracetamol',
    dose: '500 milligrams, two tablets', doseTimes: ['08:00', '20:00'], language: 'yo'
  });
  assert.equal(r.id, '1');
  assert.equal(r.language, 'yo');
  assert.equal(r.lastStatus, null);
  assert.equal(store.get('1').elderName, 'Mama Ada');
  assert.equal(store.list().length, 1);
  const updated = store.update('1', { dose: '500 milligrams, one tablet' });
  assert.equal(updated.dose, '500 milligrams, one tablet');
  const taken = store.markTaken('1', 'taken');
  assert.equal(taken.lastStatus, 'taken');
  assert.ok(taken.lastTakenAt);
  assert.equal(store.remove('1'), true);
  assert.equal(store.get('1'), null);
});

test('store: validation rejects bad input', () => {
  const store = new ReminderStore();
  assert.throws(() => store.add({ elderName: '', phone: 'x', medicine: 'm', dose: 'd', doseTimes: ['08:00'] }), /elderName/);
  assert.throws(() => store.add({ elderName: 'A', phone: 'x', medicine: 'm', dose: 'd', doseTimes: [] }), /doseTimes/);
  assert.throws(() => store.add({ elderName: 'A', phone: 'x', medicine: 'm', dose: 'd', doseTimes: ['8:00'] }), /bad dose time/);
});

test('store: dueNow matches dose times in Africa/Lagos', () => {
  const store = new ReminderStore();
  store.add({ elderName: 'A', phone: '1', medicine: 'm', dose: 'd', doseTimes: ['08:00'], language: 'en' });
  store.add({ elderName: 'B', phone: '2', medicine: 'm', dose: 'd', doseTimes: ['09:30'], language: 'en' });
  // 08:00 WAT == 07:00 UTC
  const due = store.dueNow(new Date('2026-12-11T07:00:00Z'));
  assert.equal(due.length, 1);
  assert.equal(due[0].elderName, 'A');
  assert.equal(store.dueNow(new Date('2026-12-11T07:01:00Z')).length, 0);
});

test('audio: mu-law silence decodes to near-zero PCM and WAV header is valid', () => {
  const silence = Buffer.alloc(160, 0xff); // 20ms of mu-law silence (0xff)
  const pcm = mulawToPcm16(silence);
  assert.equal(pcm.length, 160);
  assert.ok([...pcm].every(v => Math.abs(v) < 100));
  const wav = mulawBufferToWav([silence, silence]);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 8000); // sample rate
  assert.equal(wav.length, 44 + 320 * 2);
  const empty = pcm16ToWav(new Int16Array(0));
  assert.equal(empty.length, 44);
});

test('spitch: transcribe and synthesize refuse without a key, before any fetch', async () => {
  let fetchCalled = false;
  const fetchImpl = async () => { fetchCalled = true; throw new Error('must not be called'); };
  await assert.rejects(
    transcribe({ apiKey: '', audioWav: Buffer.from([1, 2, 3]), language: 'yo', fetchImpl }),
    err => err.code === 'NO_KEY'
  );
  await assert.rejects(
    synthesize({ apiKey: '', text: 'hello', language: 'en', fetchImpl }),
    err => err.code === 'NO_KEY'
  );
  assert.equal(fetchCalled, false);
});

test('spitch: transcribe sends the documented STT language code', async () => {
  let seenForm;
  const fetchImpl = async (_url, opts) => {
    seenForm = opts.body;
    return { ok: true, json: async () => ({ text: 'Bawo ni' }) };
  };
  const out = await transcribe({ apiKey: 'k', audioWav: Buffer.from([0, 1]), language: 'yo', fetchImpl });
  assert.equal(out.text, 'Bawo ni');
  assert.equal(out.language, 'yo');
  assert.equal(seenForm.get('language'), 'yo');
  assert.ok(seenForm.get('content') instanceof Blob);
  // Pidgin falls back to English for STT
  const outPcm = await transcribe({ apiKey: 'k', audioWav: Buffer.from([0, 1]), language: 'pcm', fetchImpl });
  assert.equal(outPcm.language, 'en');
  assert.equal(seenForm.get('language'), 'en');
});

test('gemini: parseReply handles JSON, fenced JSON and plain text', () => {
  const j = parseReply('{"status":"ok","spoken":"Hello Mama.","intent":"confirm_taken"}');
  assert.deepEqual(j, { status: 'ok', spoken: 'Hello Mama.', intent: 'confirm_taken' });
  const f = parseReply('```json\n{"status":"unsure","spoken":"Sorry?","intent":"unclear"}\n```');
  assert.equal(f.status, 'unsure');
  const p = parseReply('Just take your medicine now.');
  assert.equal(p.spoken, 'Just take your medicine now.');
  assert.equal(p.intent, 'unclear');
});

test('prompts: system prompt names the elder, medicine and dose; opening line speaks the language', () => {
  const r = { elderName: 'Mama Ada', medicine: 'Paracetamol', dose: '500 milligrams', doseTimes: ['08:00'], language: 'yo' };
  const sys = buildSystem(r);
  assert.ok(sys.includes('Mama Ada'));
  assert.ok(sys.includes('Paracetamol'));
  assert.ok(sys.includes('ẹ')); // Yoruba diacritic rule present
  assert.ok(openingLine(r).includes('Ìrántí'));
  const pcm = openingLine({ ...r, language: 'pcm' });
  assert.ok(pcm.includes('Na Ìrántí be this'));
  const en = openingLine({ ...r, language: 'en' });
  assert.ok(en.includes('medicine reminder'));
});
