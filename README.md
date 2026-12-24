# Ìrántí

A Twilio voice agent that **calls an elder at medicine time** and talks with
them in their own language — English, Pidgin, Yoruba, Hausa or Igbo — to
confirm they took their medicine.

Track 1, Twilio Voice AI Hackathon. Submissions close 26 January 2027.

## How it works

```
Twilio call (phone)
  → Media Streams WebSocket: 8 kHz mu-law audio, 20 ms frames
  → buffer one utterance (silence gap / 20 s cap)
  → mu-law → 16-bit PCM WAV (src/audio.js)
  → Spitch STT  POST /v1/transcriptions   (multipart: language + audio file)
  → Gemini conversation (reply as JSON: spoken + intent)
  → Spitch TTS  POST /v1/speech  (format: mulaw, 8 kHz — what Twilio plays)
  → Media Streams: audio back to the caller
Reminders live in an in-memory store (src/store.js):
  elder name, phone, medicine, dose, dose times (Africa/Lagos), language.
A every-minute check dials whoever is due — once Twilio is configured.
```

The one big design fact: **Spitch STT is a file endpoint, not a live
stream.** Each utterance is one REST call, so the call is turn-based
(speak → pause → answer), not full-duplex streaming. See STATUS.md.

## Run it

```bash
npm install
cp .env.example .env   # fill in keys (see below)
npm start              # listens on :3000
npm test               # 12 tests, no credentials, no network
```

## Endpoints

| Route | What it does |
|---|---|
| `GET /health` | readiness: which keys are set, what is missing, reminder count |
| `POST /voice` | TwiML — connects the call to the Media Stream |
| `GET /api/reminders` | list reminders |
| `POST /api/reminders` | add one: `{elderName, phone, medicine, dose, doseTimes: ["08:00"], language}` |
| `GET /api/reminders/:id` | one reminder |
| `POST /api/call/:id` | dial that elder now (503 until Twilio is configured) |
| `GET /api/due` | reminders due this minute (Africa/Lagos) |
| `WS /media-stream` | Twilio Media Streams |

## Still needed (nothing here is done yet)

1. **Twilio phone number** — buy one in the Twilio console (or use the
   trial number). It must be able to call Nigerian numbers for the demo.
2. **Twilio credentials** — `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
   `TWILIO_PHONE_NUMBER` from the Twilio console → paste into `.env`.
   The server never fills these in from anywhere; empty is fine, `/health`
   just reports them missing.
3. **The $25 promo code** — requested, not yet arrived. It is what pays for
   the Twilio number / call minutes.
4. **A public URL for the server** — Twilio must reach `/voice` and the
   Media Stream WebSocket, so the server needs a public HTTPS/WSS URL
   (e.g. ngrok for the demo, or a host). Set it as `PUBLIC_BASE_URL`.
5. **Spitch + Gemini keys** — `SPITCH_API_KEY`, `GEMINI_API_KEY` in `.env`.
   (Sabi Eye already has both wired; reuse the same accounts.)
6. **Live checks** (see STATUS.md): Pidgin STT is **not** in Spitch's docs
   — test whether `pcm` (or anything) transcribes, and confirm the TTS
   `mulaw` format + `sample_rate` 8000 is accepted. Until then Pidgin
   calls transcribe as English and answer in Pidgin.

## Files

- `src/server.js` — HTTP + WebSocket entrypoint, outbound dial, scheduler
- `src/mediaStream.js` — Twilio Media Streams handler + turn-taking
- `src/audio.js` — mu-law decode, WAV writer (pure JS, no deps)
- `src/spitch.js` — Spitch STT + TTS clients
- `src/gemini.js` — Gemini conversation client (main model + lite fallback)
- `src/prompts.js` — Ìrántí system prompt, per-language rules, opening lines
- `src/languages.js` — language table: STT support, codes, TTS voices
- `src/store.js` — in-memory reminder store
- `src/config.js` — env config, reports missing keys
- `test/test.js` — 12 tests, run offline with no keys
- `STATUS.md` — what was verified, what the scaffold covers, what is blocked
