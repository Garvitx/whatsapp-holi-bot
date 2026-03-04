const express = require('express');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────
//  CONFIG — edit these to personalize
// ─────────────────────────────────────────────
const PORT = 3000;
const SCAN_HOURS_BACK = 48;
const CSV_FILE = path.join(__dirname, 'replied_log.csv');
const YOUR_NAME = 'Your Name';  // ← change this

// ─────────────────────────────────────────────
//  CSV LOGGER
// ─────────────────────────────────────────────
function initCSV() {
  if (!fs.existsSync(CSV_FILE)) {
    fs.writeFileSync(CSV_FILE, 'chatId,senderName,messageBody,detectedAs,repliedAt,replyText\n');
    console.log('📄 Created replied_log.csv');
  }
}

function loadRepliedIds() {
  const replied = new Set();
  if (!fs.existsSync(CSV_FILE)) return replied;
  const lines = fs.readFileSync(CSV_FILE, 'utf-8').split('\n').slice(1);
  for (const line of lines) {
    if (!line.trim()) continue;
    const chatId = line.split(',')[0];
    if (chatId) replied.add(chatId.trim().replace(/"/g, ''));
  }
  return replied;
}

function logReply({ chatId, senderName, messageBody, detectedAs, replyText }) {
  const repliedAt = new Date().toLocaleString('en-IN');
  const clean = (s) => `"${String(s || '').replace(/"/g, "'").replace(/\n/g, ' ')}"`;
  const row = [
    clean(chatId), clean(senderName), clean(messageBody),
    clean(detectedAs), clean(repliedAt), clean(replyText),
  ].join(',') + '\n';
  fs.appendFileSync(CSV_FILE, row);
}

// ─────────────────────────────────────────────
//  HOLI DETECTION
// ─────────────────────────────────────────────
const HOLI_KEYWORDS = [
  'holi', 'happy holi', 'holi hai', 'holi mubarak',
  'festival of colors', 'festival of colours',
  'holi ki hardik shubhkamnaye', 'holi ki shubhkamnaye',
  'होली', 'हैप्पी होली', 'होली मुबारक', 'होली है',
  'रंगों का त्योहार', 'बुरा न मानो होली है',
  'होली की हार्दिक शुभकामनाएं', 'होली की शुभकामनाएं',
  'bura na mano', 'rang de', 'rangpanchami',
];

function isHoliText(text) {
  if (!text) return false;
  const lower = text.toLowerCase().trim();
  return HOLI_KEYWORDS.some(k => lower.includes(k.toLowerCase()));
}

const HOLI_IMAGE_KEYWORDS = [
  'holi', 'होली', 'rang', 'रंग', 'gulal', 'gulaal',
  'colors', 'colours', 'festival', 'mubarak',
];

function isHoliMedia(msg) {
  if (!msg.hasMedia) return false;
  if (msg.type === 'sticker') return false; // ignore stickers
  const isImageOrGif = [
    'image/jpeg', 'image/png', 'image/gif',
    'image/webp', 'video/mp4',
  ].includes(msg.type) || msg.isGif || msg.type === 'image';
  if (!isImageOrGif) return false;
  if (msg.body && isHoliText(msg.body)) return true;
  const filename = (msg.mediaKey || '').toLowerCase();
  if (HOLI_IMAGE_KEYWORDS.some(k => filename.includes(k))) return true;
  if (msg.isGif) return true; // flag all GIFs for review
  return false;
}

function detectType(msg) {
  if (msg.hasMedia && msg.isGif) return 'GIF';
  if (msg.hasMedia && msg.type === 'sticker') return 'Sticker';
  if (msg.hasMedia && msg.type === 'image') return 'Image';
  if (msg.hasMedia) return 'Media';
  return 'Text';
}

// ─────────────────────────────────────────────
//  REPLY POOL
// ─────────────────────────────────────────────
const FIXED_REPLY = `होली की शुभकामनाओं हेतु आपका हार्दिक धन्यवाद।
रंगों का यह पावन पर्व आपके जीवन में सुख, शांति, समृद्धि एवं उत्तम स्वास्थ्य लेकर आए — यही कामना है।
सादर धन्यवाद सहित,
${YOUR_NAME}`;

// ─────────────────────────────────────────────
//  MESSAGE STORE
// ─────────────────────────────────────────────
const messages = new Map(); // id -> entry
let nextId = 1;
let repliedIds = new Set();
let botStatus = 'connecting'; // connecting | qr | ready | disconnected
let sseClients = [];

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  sseClients = sseClients.filter(res => {
    try { res.write(payload); return true; } catch { return false; }
  });
}

// ─────────────────────────────────────────────
//  ENQUEUE (replaces readline-based approval)
// ─────────────────────────────────────────────
async function enqueue(msg, isOld = false) {
  if (msg.fromMe) return;
  if (msg.isStatus) return;
  if (msg.from.endsWith('@g.us')) return; // ignore groups

  const chatId = msg.from;
  if (repliedIds.has(chatId)) return;

  const isText = isHoliText(msg.body);
  const isMedia = isHoliMedia(msg);
  if (!isText && !isMedia) return;

  const detectedAs = detectType(msg);

  // Download media for GIFs/images so we can show them in dashboard
  let mediaData = null;
  if (msg.hasMedia) {
    try {
      const media = await msg.downloadMedia();
      if (media) mediaData = `data:${media.mimetype};base64,${media.data}`;
    } catch (_) {}
  }

  const subMsg = {
    body: msg.body || `[${detectedAs}]`,
    detectedAs,
    timestamp: msg.timestamp,
    mediaData,
    isOld,
  };

  // If this contact already has a pending entry, nest the message
  for (const [, entry] of messages) {
    if (entry.chatId === chatId && entry.status === 'pending') {
      entry.subMessages.push(subMsg);
      // Keep the latest msg reference for replying
      entry.msg = msg;
      console.log(`${isOld ? '📂' : '🔔'} Holi ${detectedAs} from ${entry.senderName} — nested (#${entry.id}, ${entry.subMessages.length} msgs)`);
      broadcast('update', serialize(entry));
      return;
    }
  }

  let senderName = chatId;
  try {
    const contact = await msg.getContact();
    senderName = contact.pushname || contact.name || contact.number || chatId;
  } catch (_) {}

  const id = nextId++;

  const entry = {
    id,
    msg,         // keep reference for .reply()
    chatId,
    senderName,
    subMessages: [subMsg],
    timestamp: msg.timestamp,
    suggestedReply: FIXED_REPLY,
    status: 'pending',
    replyText: null,
    repliedAt: null,
    isOld,
  };

  messages.set(id, entry);
  console.log(`${isOld ? '📂' : '🔔'} Holi ${detectedAs} from ${senderName} — queued (#${id})`);
  broadcast('new-message', serialize(entry));
}

function serialize(entry) {
  return {
    id: entry.id,
    chatId: entry.chatId,
    senderName: entry.senderName,
    subMessages: entry.subMessages,
    timestamp: entry.timestamp,
    suggestedReply: entry.suggestedReply,
    status: entry.status,
    replyText: entry.replyText,
    repliedAt: entry.repliedAt,
    isOld: entry.isOld,
  };
}

// ─────────────────────────────────────────────
//  SCAN OLD MESSAGES
// ─────────────────────────────────────────────
async function scanOldMessages() {
  console.log(`\n🔍 Scanning last ${SCAN_HOURS_BACK}h of messages...\n`);
  const cutoff = Math.floor(Date.now() / 1000) - SCAN_HOURS_BACK * 3600;
  let found = 0;

  try {
    const chats = await client.getChats();
    for (const chat of chats) {
      if (chat.isChannel) continue;
      if (chat.id._serialized.endsWith('@g.us')) continue; // skip groups
      let msgs;
      try { msgs = await chat.fetchMessages({ limit: 50 }); } catch (_) { continue; }

      // Check if WE already sent a Holi message to this chat (manual or bot)
      const alreadySentHoli = msgs.some(msg =>
        msg.fromMe && msg.timestamp >= cutoff &&
        (isHoliText(msg.body) || isHoliMedia(msg))
      );
      if (alreadySentHoli) {
        repliedIds.add(chat.id._serialized);
        continue;
      }

      for (const msg of msgs) {
        if (msg.timestamp < cutoff) continue;
        if (msg.fromMe) continue;
        if (!isHoliText(msg.body) && !isHoliMedia(msg)) continue;
        if (repliedIds.has(msg.from)) continue;
        await enqueue(msg, true);
        found++;
      }
    }
  } catch (err) {
    console.error('❌ Scan error:', err.message);
  }

  if (found === 0) console.log('✅ No unreplied old Holi messages found.\n');
  console.log(`👂 Listening for new messages... (${repliedIds.size} contacts already handled)\n`);
}

// ─────────────────────────────────────────────
//  WHATSAPP CLIENT
// ─────────────────────────────────────────────
const client = new Client({
  authStrategy: new LocalAuth({ clientId: 'holi-bot' }),
  puppeteer: {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  },
});

client.on('qr', (qr) => {
  botStatus = 'qr';
  console.log('\n📱 Scan this QR with your WhatsApp:');
  qrcode.generate(qr, { small: true });
  broadcast('status', { status: botStatus });
});

client.on('authenticated', () => {
  console.log('✅ Authenticated!');
});

client.on('auth_failure', (m) => {
  botStatus = 'auth_failure';
  console.error('❌ Auth failed:', m);
  broadcast('status', { status: botStatus });
});

client.on('ready', async () => {
  botStatus = 'ready';
  initCSV();
  repliedIds = loadRepliedIds();
  console.log(`🚀 Holi Bot ready! (${repliedIds.size} contacts already in CSV)\n`);
  broadcast('status', { status: botStatus });
  await scanOldMessages();
});

client.on('message', async (msg) => {
  await enqueue(msg, false);
});

client.on('disconnected', (r) => {
  botStatus = 'disconnected';
  console.warn('⚠️  Disconnected:', r);
  broadcast('status', { status: botStatus });
});

// ─────────────────────────────────────────────
//  EXPRESS SERVER + API
// ─────────────────────────────────────────────
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// SSE endpoint for real-time updates
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Send current status immediately
  res.write(`event: status\ndata: ${JSON.stringify({ status: botStatus })}\n\n`);

  sseClients.push(res);
  req.on('close', () => {
    sseClients = sseClients.filter(c => c !== res);
  });
});

// Get all messages
app.get('/api/messages', (req, res) => {
  const list = Array.from(messages.values()).map(serialize);
  res.json(list);
});

// Send reply
app.post('/api/reply/:id', async (req, res) => {
  const entry = messages.get(parseInt(req.params.id));
  if (!entry) return res.status(404).json({ error: 'Message not found' });
  if (entry.status !== 'pending') return res.status(400).json({ error: 'Already processed' });

  const replyText = FIXED_REPLY;

  try {
    await entry.msg.reply(replyText);
    entry.status = 'replied';
    entry.replyText = replyText;
    entry.repliedAt = new Date().toISOString();
    repliedIds.add(entry.chatId);

    logReply({
      chatId: entry.chatId,
      senderName: entry.senderName,
      messageBody: entry.subMessages[0].body,
      detectedAs: entry.subMessages[0].detectedAs,
      replyText,
    });

    console.log(`✅ Replied to ${entry.senderName} (#${entry.id})`);
    broadcast('update', serialize(entry));
    res.json({ success: true });
  } catch (err) {
    console.error(`❌ Reply failed (#${entry.id}):`, err.message);
    res.status(500).json({ error: err.message });
  }
});

// Skip message
app.post('/api/skip/:id', (req, res) => {
  const entry = messages.get(parseInt(req.params.id));
  if (!entry) return res.status(404).json({ error: 'Message not found' });
  if (entry.status !== 'pending') return res.status(400).json({ error: 'Already processed' });

  entry.status = 'skipped';
  console.log(`⏭️  Skipped ${entry.senderName} (#${entry.id})`);
  broadcast('update', serialize(entry));
  res.json({ success: true });
});

// Logout WhatsApp session
app.post('/api/logout', async (req, res) => {
  try {
    await client.logout();
    botStatus = 'disconnected';
    broadcast('status', { status: botStatus });
    console.log('👋 Logged out from WhatsApp');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─────────────────────────────────────────────
//  START
// ─────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🌐 Dashboard → http://localhost:${PORT}\n`);
});

client.initialize();
