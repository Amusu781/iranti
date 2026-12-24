'use strict';
// Audio helpers for Twilio Media Streams.
//
// Twilio sends telephone audio: 8 kHz, 8-bit mu-law, base64 in each
// `media` message. Spitch STT takes a finished audio FILE (WAV, OGG, M4A
// or MP3 — per Spitch's transcription guide), not a live stream, so the
// handler buffers one utterance, decodes mu-law to 16-bit PCM and wraps
// it in a WAV header before sending it to Spitch. Pure JS, no deps.

// Standard G.711 mu-law decode table (values are signed 16-bit PCM).
const MULAW_TABLE = (() => {
  const t = new Int16Array(256);
  for (let i = 0; i < 256; i++) {
    const u = ~i & 0xff;
    const sign = (u & 0x80) ? -1 : 1;
    const exponent = (u >> 4) & 0x07;
    const mantissa = u & 0x0f;
    const sample = ((mantissa << 3) + 0x84) << exponent;
    t[i] = sign * (sample - 0x84);
  }
  return t;
})();

function mulawToPcm16(mulawBuf) {
  const out = new Int16Array(mulawBuf.length);
  for (let i = 0; i < mulawBuf.length; i++) out[i] = MULAW_TABLE[mulawBuf[i]];
  return out;
}

// Wrap 16-bit PCM samples in a minimal WAV header.
function pcm16ToWav(pcm, sampleRate = 8000) {
  const dataBytes = pcm.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM format chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < pcm.length; i++) buf.writeInt16LE(pcm[i], 44 + i * 2);
  return buf;
}

// One buffered utterance: Twilio media payloads in, a WAV out.
function mulawBufferToWav(chunks, sampleRate = 8000) {
  const joined = Buffer.concat(chunks);
  return pcm16ToWav(mulawToPcm16(joined), sampleRate);
}

module.exports = { mulawToPcm16, pcm16ToWav, mulawBufferToWav, MULAW_TABLE };
