'use strict';
// Language table for Ìrántí.
//
// STT support was verified against Spitch's public documentation on
// 2026-12-11 (see STATUS.md for the doc links). Summary:
//   - Spitch STT (POST /v1/transcriptions) is documented for English,
//     Yoruba, Igbo and Hausa. Cencori's Spitch listing also names Amharic.
//   - Nigerian Pidgin is NOT listed anywhere in Spitch's STT docs. Pidgin
//     exists only as TTS voices (justice, ufoma, tega, boma). Do not assume
//     a `pcm` STT code works — it must be tested live against the API, and
//     until then Pidgin calls fall back to English STT (Nigerian-accented
//     English is the closest documented STT language) while replies are
//     still spoken in Pidgin via TTS.
// TTS voices come from Spitch's voice list (jambonz Spitch guide + Sabi Eye).

const LANGUAGES = {
  en: {
    name: 'English',
    sttCode: 'en', sttSupported: true,
    ttsVoice: 'kani', ttsVoices: ['lina', 'john', 'lucy', 'jude', 'henry', 'kani', 'kingsley', 'remi']
  },
  yo: {
    name: 'Yoruba',
    sttCode: 'yo', sttSupported: true,
    ttsVoice: 'sade', ttsVoices: ['sade', 'funmi', 'segun', 'femi']
  },
  ha: {
    name: 'Hausa',
    sttCode: 'ha', sttSupported: true,
    ttsVoice: 'amina', ttsVoices: ['amina', 'hasan', 'zainab', 'aliyu']
  },
  ig: {
    name: 'Igbo',
    sttCode: 'ig', sttSupported: true,
    ttsVoice: 'ngozi', ttsVoices: ['ngozi', 'obinna', 'amara', 'ebuka']
  },
  pcm: {
    name: 'Nigerian Pidgin',
    sttCode: null, sttSupported: false, // NOT documented for Spitch STT — see note above
    sttFallbackCode: 'en',
    ttsVoice: 'justice', ttsVoices: ['justice', 'ufoma', 'tega', 'boma']
  }
};

const LANGUAGE_CODES = Object.keys(LANGUAGES);

function pickLanguage(code, fallback = 'en') {
  return LANGUAGE_CODES.includes(code) ? code : fallback;
}

// The code actually sent to Spitch STT for a call in this language.
function sttCodeFor(code) {
  const lang = LANGUAGES[pickLanguage(code)];
  if (lang.sttSupported) return lang.sttCode;
  return lang.sttFallbackCode || 'en';
}

module.exports = { LANGUAGES, LANGUAGE_CODES, pickLanguage, sttCodeFor };
