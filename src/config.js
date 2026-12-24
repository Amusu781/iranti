'use strict';
// Ìrántí configuration. Everything secret comes from the environment.
// Nothing here is ever filled in from anywhere else: the Twilio values
// below stay empty until JayCrypt pastes them in from the Twilio console.
// Copy this file to .env and fill it in. Never commit a real .env.

const REQUIRED = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER'];
const OPTIONAL = ['SPITCH_API_KEY', 'GEMINI_API_KEY', 'PORT', 'PUBLIC_BASE_URL'];

function loadConfig(env = process.env) {
  const cfg = {
    twilioAccountSid: (env.TWILIO_ACCOUNT_SID || '').trim(),
    twilioAuthToken: (env.TWILIO_AUTH_TOKEN || '').trim(),
    twilioPhoneNumber: (env.TWILIO_PHONE_NUMBER || '').trim(),
    spitchApiKey: (env.SPITCH_API_KEY || '').trim(),
    geminiApiKey: (env.GEMINI_API_KEY || '').trim(),
    port: Number(env.PORT || 3000),
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').trim() // e.g. https://iranti.example.com — Twilio must reach this
  };
  cfg.missing = REQUIRED.filter(k => !String(env[k] || '').trim());
  cfg.twilioReady = cfg.missing.length === 0;
  cfg.spitchReady = Boolean(cfg.spitchApiKey);
  cfg.geminiReady = Boolean(cfg.geminiApiKey);
  return cfg;
}

module.exports = { loadConfig, REQUIRED, OPTIONAL };
