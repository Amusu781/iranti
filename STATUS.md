# Ìrántí — Status (2026-12-11)

Preparatory groundwork only. No account logins, no spending, no one contacted.

## 1. What was verified: Spitch speech-to-text

Checked against Spitch's public documentation on 2026-12-11
(developers.spitch.app / api.spitch.app docs, plus the official Spitch
Python SDK on PyPI). No API key was used, sought, or retrieved.

### Endpoint shape (STT)

- `POST https://api.spitch.app/v1/transcriptions`
- `multipart/form-data`, Bearer auth (`Authorization: Bearer <key>`)
- Fields: `language` (ISO 639 code) + exactly one audio source —
  `content` (audio file upload) or `url` (public audio URL).
- Response JSON includes `text`.
- Accepted audio per the official transcription guide: WAV, OGG, M4A, MP3.
- **Spitch STT has no streaming/WebSocket form** — it transcribes a
  finished audio file. That is why Ìrántí buffers each utterance and sends
  it as one REST call (turn-based, not full-duplex).

### Per language

| Language | STT supported? | Code to send | Evidence |
|---|---|---|---|
| English | ✅ Yes | `en` | Spitch transcription guide lists English; SDK examples use `en` |
| Yoruba | ✅ Yes | `yo` | Guide lists Yoruba; SDK `transcribe(language="yo", ...)` |
| Hausa | ✅ Yes | `ha` | Guide lists Hausa (its example maps anything else to `ha`) |
| Igbo | ✅ Yes | `ig` | Guide lists Igbo |
| Nigerian Pidgin | ❌ **Not documented** | — | No Spitch STT doc lists Pidgin. The guide's language picker is only English / Yoruba / Igbo / Hausa. Cencori's Spitch listing also names only Yoruba, Hausa, Igbo, Amharic, English for STT. Pidgin exists in Spitch only as **TTS voices** (justice, ufoma, tega, boma). |

**Pidgin consequence:** the scaffold sends `en` (Nigerian-accented English
is the closest documented STT language) for Pidgin calls and still answers
in Pidgin via TTS. Whether Spitch accepts a `pcm` STT code at all is
**unverified and must be tested live** once the key is available — do not
assume it works. If `pcm` is rejected, the English fallback stands.

### TTS (for the reply leg — already proven in Sabi Eye)

- `POST https://api.spitch.app/v1/speech`, JSON
  `{text, voice, language, format, speed}` → streamed audio bytes.
- Formats include `mulaw` (what Twilio plays back) — the scaffold requests
  `mulaw` with `sample_rate: 8000`. That combination is **not yet proven
  live**; if Spitch rejects it, fall back to `mp3` + transcode.
- Voices: Yoruba sade/funmi/segun/femi; Hausa amina/hasan/zainab/aliyu;
  Igbo ngozi/obinna/amara/ebuka; Pidgin justice/ufoma/tega/boma;
  English lina/john/lucy/jude/henry/kani/kingsley/remi.

### Doc links

- Spitch docs home: https://docs.spitch.app/
- Transcription guide (STT languages + endpoint): https://developers.spitch.app/docs/code/audio-transcription
- Files doc (confirms `POST /v1/transcriptions`, `content`/`url`): https://developers.spitch.app/docs/advanced/files
- TTS reference: https://developers.spitch.app/docs/api-reference/speech/text-to-speech
- TTS guide: https://developers.spitch.app/docs/features/speech
- Spitch Python SDK (STT call shape): https://pypi.org/project/spitch/
- Cencori × Spitch (STT language list): https://www.cencori.com/newsroom/cencori-spitch-partnership
- Spitch TTS voices by language: https://docs.jambonz.org/guides/features/tts-vendor-settings/spitch

## 2. What the scaffold covers

In `~/workspace/hackathons/iranti/`:

- `package.json` — Node ≥ 20, one dependency (`ws`), `npm start` / `npm test`.
- `src/server.js` — HTTP server: `/health`, `/voice` (TwiML), reminder
  CRUD API, `/api/call/:id` outbound dial (plain fetch to Twilio REST, no
  SDK), every-minute due-reminder scheduler.
- `src/mediaStream.js` — Twilio Media Streams handler: `connected` /
  `start` / `media` / `stop`, utterance buffering (1.2 s silence gap,
  20 s cap), STT → Gemini → TTS → audio back to the caller.
- `src/audio.js` — pure-JS G.711 mu-law decode + WAV writer (8 kHz PCM16).
- `src/spitch.js` — STT (`POST /v1/transcriptions`) + TTS
  (`POST /v1/speech`), incl. the Sabi Eye Pidgin TTS fallback (retry
  without the language code) and `NO_KEY` errors before any network call.
- `src/gemini.js` — conversation client reusing Sabi Eye's pattern
  (gemini-3.8-flash → gemini-3.5-flash-lite fallback on 429/500/503).
- `src/prompts.js` — Ìrántí system prompt, per-language reply rules
  (full Yoruba diacritics, natural Lagos Pidgin), opening lines in all
  five languages, JSON reply contract (`spoken` + `intent`).
- `src/languages.js` — language table encoding the verification above
  (Pidgin STT flagged unsupported, English fallback).
- `src/store.js` — in-memory reminder store with validation and
  `dueNow()` in Africa/Lagos time.
- `src/config.js` + `.env.example` — all config from env vars;
  `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`
  left **empty** (never filled from anywhere). `/health` reports them.
- `test/test.js` — **12/12 tests pass** (`npm test`), offline, no keys:
  config, languages, store CRUD/validation/due-times, mu-law→WAV,
  Spitch no-key refusal + STT language code sent, Gemini reply parsing,
  prompts.
- Server boots with zero credentials and answers `/health` with the
  missing keys listed and `/voice` with valid TwiML (verified 2026-12-11).

## 3. What is still blocked and why

1. **Twilio number + credentials** — no number, no SID/token yet. Without
   them nothing can be dialled and no call can reach the server. They come
   from the Twilio console; JayCrypt pastes them into `.env`.
2. **The $25 promo code** — requested but not yet arrived. It pays for the
   number and call minutes, so buying the number waits on it.
3. **Public URL for the server** — Twilio must reach `/voice` and
   `wss://…/media-stream` from the internet. Needs ngrok or a host;
   `PUBLIC_BASE_URL` is empty until then.
4. **Live Spitch checks** (need the key + a test call): does STT accept
   `pcm` for Pidgin? Does TTS accept `format: mulaw` + `sample_rate: 8000`?
   What is real-world STT accuracy on phone audio (8 kHz mu-law) for
   Yoruba/Hausa/Igbo, especially with elderly voices?
5. **Spitch + Gemini keys in `.env`** — Sabi Eye already has both wired;
   reuse those accounts, do not create new ones without asking.
6. **Persistence** — reminders are in-memory only; a restart loses them.
   SQLite file is the planned next step, not done here.
7. **Turn-taking is crude** — silence threshold on decoded PCM peak, no
   real voice-activity detection; barge-in (elder talking over the agent)
   is not handled yet.
