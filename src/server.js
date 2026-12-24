'use strict';
// Ìrántí server entrypoint.
//
// HTTP routes:
//   GET  /health            -> { ok, twilioReady, spitchReady, geminiReady, missing }
//   POST /voice             -> TwiML: connects the call to the Media Stream
//   POST /api/reminders     -> add a reminder (JSON body)
//   GET  /api/reminders     -> list reminders
//   GET  /api/reminders/:id -> one reminder
//   POST /api/call/:id      -> dial the elder now (needs Twilio creds)
//   GET  /api/due           -> reminders due this minute (Africa/Lagos)
// WebSocket:
//   /media-stream           -> Twilio Media Streams (see src/mediaStream.js)
//
// Outbound dialling and the every-minute scheduler are stubs until the
// Twilio number and credentials exist: /api/call/:id answers 503 with the
// missing keys named, and checkDueReminders() only logs.

const http = require('http');
const { loadConfig } = require('./config');
const { ReminderStore } = require('./store');
const { attachMediaStream } = require('./mediaStream');

const config = loadConfig();
const store = new ReminderStore();

// Demo reminder so a first test call has something to say. Replace with
// real data via POST /api/reminders once the server is up.
store.add({
  elderName: 'Mama',
  phone: '+2340000000000',
  medicine: 'Paracetamol',
  dose: '500 milligrams, two tablets',
  doseTimes: ['08:00', '20:00'],
  language: 'yo'
});

function twimlForStream(req) {
  const host = req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const wsProto = proto === 'https' ? 'wss' : 'ws';
  const streamUrl = `${wsProto}://${host}/media-stream`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Connect>\n    <Stream url="${streamUrl}" />\n  </Connect>\n</Response>`;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// POST /Accounts/:sid/Calls.json — the Twilio REST call to dial an elder.
// Implemented with plain fetch so no Twilio SDK is needed.
async function dialElder(reminder) {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${config.twilioAccountSid}/Calls.json`;
  const auth = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
  const params = new URLSearchParams({
    To: reminder.phone,
    From: config.twilioPhoneNumber,
    Url: `${config.publicBaseUrl || ''}/voice`
  });
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`Twilio dial failed ${res.status}`), { code: 'UPSTREAM', status: res.status, detail: detail.slice(0, 300) });
  }
  return res.json();
}

// Runs every minute in production: find due reminders and dial them.
// Until Twilio is configured this only logs what it WOULD do.
async function checkDueReminders(date) {
  const due = store.dueNow(date);
  for (const r of due) {
    if (!config.twilioReady) {
      console.log(`[scheduler] due now but Twilio not configured: ${r.elderName} (${r.medicine} ${r.doseTimes.join(',')}) — missing: ${config.missing.join(', ')}`);
      continue;
    }
    try {
      const call = await dialElder(r);
      console.log(`[scheduler] dialled ${r.elderName} (${r.phone}) — call ${call.sid}`);
    } catch (err) {
      console.error(`[scheduler] dial failed for ${r.elderName}:`, err.message);
    }
  }
  return due.length;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true, service: 'iranti', twilioReady: config.twilioReady,
        spitchReady: config.spitchReady, geminiReady: config.geminiReady,
        missing: config.missing, reminders: store.list().length
      });
    }
    if (req.method === 'POST' && url.pathname === '/voice') {
      res.writeHead(200, { 'Content-Type': 'text/xml' });
      return res.end(twimlForStream(req));
    }
    if (req.method === 'GET' && url.pathname === '/api/reminders') {
      return sendJson(res, 200, store.list());
    }
    if (req.method === 'POST' && url.pathname === '/api/reminders') {
      const body = await readBody(req);
      return sendJson(res, 201, store.add(body));
    }
    const idMatch = url.pathname.match(/^\/api\/reminders\/([\w-]+)$/);
    if (req.method === 'GET' && idMatch) {
      const r = store.get(idMatch[1]);
      return r ? sendJson(res, 200, r) : sendJson(res, 404, { error: 'not found' });
    }
    const callMatch = url.pathname.match(/^\/api\/call\/([\w-]+)$/);
    if (req.method === 'POST' && callMatch) {
      const r = store.get(callMatch[1]);
      if (!r) return sendJson(res, 404, { error: 'not found' });
      if (!config.twilioReady) {
        return sendJson(res, 503, { error: 'Twilio not configured', missing: config.missing });
      }
      const call = await dialElder(r);
      return sendJson(res, 200, { callSid: call.sid, to: r.phone });
    }
    if (req.method === 'GET' && url.pathname === '/api/due') {
      return sendJson(res, 200, store.dueNow());
    }
    return sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    return sendJson(res, err.code === 'VALIDATION' ? 400 : 500, { error: err.message });
  }
});

// WebSocket upgrade for Twilio Media Streams (needs the `ws` package).
let wss = null;
try {
  const { WebSocketServer } = require('ws');
  wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname !== '/media-stream') { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      attachMediaStream(ws, {
        config,
        // The demo reminder serves every call until per-call routing lands
        // (reminder id passed as ?reminder=<id> on the Stream URL).
        lookupReminder: () => {
          const id = url.searchParams.get('reminder');
          return (id && store.get(id)) || store.list()[0];
        }
      });
    });
  });
} catch (_) {
  console.warn('ws package not installed — run `npm install` to enable /media-stream');
}

if (require.main === module) {
  server.listen(config.port, () => {
    console.log(`Ìrántí listening on :${config.port}`);
    console.log(`Twilio: ${config.twilioReady ? 'ready' : 'NOT configured — missing ' + config.missing.join(', ')}`);
    console.log(`Spitch: ${config.spitchReady ? 'ready' : 'key not set'} | Gemini: ${config.geminiReady ? 'ready' : 'key not set'}`);
    setInterval(() => checkDueReminders().catch(console.error), 60 * 1000);
  });
}

module.exports = { server, store, config, checkDueReminders, dialElder };
