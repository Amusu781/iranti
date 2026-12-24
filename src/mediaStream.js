'use strict';
// Twilio Media Streams WebSocket handler.
//
// Twilio opens one WebSocket per call and sends JSON messages:
//   {event:'connected'} -> {event:'start', start:{streamSid, callSid, ...}}
//   {event:'media', media:{payload: base64 mu-law 8kHz}} (many)
//   {event:'stop'} / {event:'mark'}
// We play audio back with {event:'media', streamSid, media:{payload}}.
//
// Turn-taking (skeleton): audio is buffered into an utterance and sent to
// Spitch STT when the caller has been quiet for SILENCE_MS or the buffer
// hits MAX_UTTERANCE_MS. Silence is measured crudely here — mu-law frames
// whose decoded peak stays below a threshold. A proper voice-activity
// detector is a later improvement; this is enough for a demo call.
// Spitch STT is a file endpoint, not a stream, so each utterance is one
// REST call (see STATUS.md — this is the main latency fact of the design).

const { mulawBufferToWav, mulawToPcm16 } = require('./audio');
const { transcribe, synthesize } = require('./spitch');
const { askGemini } = require('./gemini');
const { buildSystem, openingLine } = require('./prompts');

const SILENCE_MS = 1200; // quiet gap that ends an utterance
const MAX_UTTERANCE_MS = 20000; // never buffer more than 20s per STT call
const FRAME_MS = 20; // Twilio sends 20ms frames
const SILENCE_PEAK = 400; // decoded PCM peak below this counts as quiet

class CallSession {
  constructor({ ws, streamSid, callSid, reminder, config, onEnd }) {
    this.ws = ws;
    this.streamSid = streamSid;
    this.callSid = callSid;
    this.reminder = reminder; // reminder object from the store
    this.config = config;
    this.onEnd = onEnd || (() => {});
    this.chunks = []; // Buffer[] of raw mu-law
    this.quietFrames = 0;
    this.busy = false; // true while an utterance is being processed
    this.ended = false;
    this.history = []; // {role, text} turns, for Gemini context
  }

  async greet() {
    const line = openingLine(this.reminder);
    this.history.push({ role: 'assistant', text: line });
    await this.speak(line);
  }

  async speak(text) {
    if (this.ended) return;
    try {
      const { audio } = await synthesize({
        apiKey: this.config.spitchApiKey,
        text,
        language: this.reminder.language,
        format: 'mulaw'
      });
      this.sendMedia(audio);
    } catch (err) {
      console.error(`[${this.streamSid}] TTS failed:`, err.message);
      // The call stays up; the elder just hears nothing for this turn.
      // Gemini's next turn can repeat the reminder.
    }
  }

  sendMedia(mulawBuffer) {
    if (this.ended || this.ws.readyState !== 1) return;
    this.ws.send(JSON.stringify({
      event: 'media',
      streamSid: this.streamSid,
      media: { payload: mulawBuffer.toString('base64') }
    }));
  }

  // One Twilio `media` frame.
  onMedia(payloadBase64) {
    if (this.ended || this.busy) return; // drop audio while we think
    const raw = Buffer.from(payloadBase64, 'base64');
    this.chunks.push(raw);
    const peak = Math.max(...mulawToPcm16(raw).map(v => Math.abs(v)));
    this.quietFrames = peak < SILENCE_PEAK ? this.quietFrames + 1 : 0;
    const bufferedMs = this.chunks.length * FRAME_MS;
    const saidSomething = this.chunks.length > 5;
    if ((saidSomething && this.quietFrames * FRAME_MS >= SILENCE_MS) || bufferedMs >= MAX_UTTERANCE_MS) {
      this.flushUtterance().catch(err => console.error(`[${this.streamSid}] turn failed:`, err.message));
    }
  }

  async flushUtterance() {
    const chunks = this.chunks;
    this.chunks = [];
    this.quietFrames = 0;
    if (chunks.length <= 5) return; // too short to be speech
    this.busy = true;
    try {
      const wav = mulawBufferToWav(chunks);
      const { text } = await transcribe({
        apiKey: this.config.spitchApiKey,
        audioWav: wav,
        language: this.reminder.language
      });
      if (!text) return; // silence / unintelligible — wait for the next utterance
      console.log(`[${this.streamSid}] elder: ${text}`);
      this.history.push({ role: 'user', text });
      const system = buildSystem(this.reminder);
      const convo = this.history.map(h => `${h.role}: ${h.text}`).join('\n');
      const reply = await askGemini({
        apiKey: this.config.geminiApiKey,
        system,
        user: `Conversation so far:\n${convo}\n\nThe elder just said: "${text}". Reply as Ìrántí.`
      });
      if (reply.spoken) {
        this.history.push({ role: 'assistant', text: reply.spoken });
        await this.speak(reply.spoken);
      }
      if (reply.intent === 'confirm_taken') {
        this.reminder.lastStatus = 'taken';
        this.reminder.lastTakenAt = new Date().toISOString();
      } else if (reply.intent === 'end') {
        this.end();
      }
    } finally {
      this.busy = false;
    }
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    this.onEnd(this);
  }
}

// Attach one Media Streams socket. `lookupReminder` maps a stream/call to
// the reminder being served (by callSid, or a default demo reminder).
function attachMediaStream(ws, { config, lookupReminder }) {
  let session = null;
  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    if (msg.event === 'start') {
      const start = msg.start || {};
      const reminder = lookupReminder(start.callSid, start);
      session = new CallSession({
        ws, streamSid: start.streamSid, callSid: start.callSid,
        reminder, config,
        onEnd: (s) => { if (s === session) session = null; }
      });
      console.log(`[${start.streamSid}] call started (${start.callSid}) — ${reminder.elderName}, ${reminder.language}`);
      await session.greet().catch(err => console.error('greet failed:', err.message));
    } else if (msg.event === 'media' && session) {
      session.onMedia(msg.media.payload);
    } else if (msg.event === 'stop' && session) {
      console.log(`[${session.streamSid}] call ended`);
      session.end();
      session = null;
    }
  });
  ws.on('close', () => { if (session) session.end(); });
  ws.on('error', (err) => console.error('media stream socket error:', err.message));
}

module.exports = { attachMediaStream, CallSession, SILENCE_MS, MAX_UTTERANCE_MS };
