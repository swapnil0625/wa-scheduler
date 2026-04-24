const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode');
const cron = require('node-cron');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs-extra');
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// ─── Data Storage ────────────────────────────────────────────────────────────
const DATA_FILE = path.join(__dirname, '../data/schedules.json');
fs.ensureFileSync(DATA_FILE);

function loadSchedules() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveSchedules(schedules) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(schedules, null, 2));
}

let schedules = loadSchedules();

// ─── WhatsApp Client ──────────────────────────────────────────────────────────
let waClient = null;
let waStatus = 'disconnected'; // disconnected | qr | connecting | ready
let cachedGroups = [];

function initWhatsApp() {
  waStatus = 'connecting';
  io.emit('wa_status', { status: waStatus });

  waClient = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(__dirname, '../.wwebjs_auth') }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu'
      ]
    }
  });

  waClient.on('qr', async (qr) => {
    waStatus = 'qr';
    const qrDataUrl = await qrcode.toDataURL(qr);
    io.emit('wa_status', { status: 'qr', qr: qrDataUrl });
    console.log('QR generated');
  });

  waClient.on('ready', async () => {
    waStatus = 'ready';
    io.emit('wa_status', { status: 'ready' });
    console.log('WhatsApp ready!');
    await refreshGroups();
    startCronEngine();
  });

  waClient.on('disconnected', () => {
    waStatus = 'disconnected';
    cachedGroups = [];
    io.emit('wa_status', { status: 'disconnected' });
    console.log('WhatsApp disconnected');
  });

  waClient.initialize().catch(err => {
    console.error('WA init error:', err.message);
    waStatus = 'disconnected';
    io.emit('wa_status', { status: 'error', message: err.message });
  });
}

async function refreshGroups() {
  if (!waClient || waStatus !== 'ready') return [];
  try {
    const chats = await waClient.getChats();
    cachedGroups = chats
      .filter(c => c.isGroup)
      .map(c => ({
        id: c.id._serialized,
        name: c.name,
        isGroup: true,
        participantCount: c.participants?.length || 0
      }));
    io.emit('groups_updated', cachedGroups);
    console.log(`Loaded ${cachedGroups.length} groups`);
    return cachedGroups;
  } catch (err) {
    console.error('Error fetching groups:', err.message);
    return [];
  }
}

// ─── Cron Engine ─────────────────────────────────────────────────────────────
let cronJobs = {};

function startCronEngine() {
  // Master tick every minute
  cron.schedule('* * * * *', () => processDueMessages());
  console.log('Cron engine started');
}

async function processDueMessages() {
  if (!waClient || waStatus !== 'ready') return;

  const now = new Date();
  const updated = [];

  for (const schedule of schedules) {
    if (schedule.status !== 'active') { updated.push(schedule); continue; }

    const scheduledTime = new Date(schedule.nextSendAt);
    if (scheduledTime <= now) {
      // Send the message
      try {
        await waClient.sendMessage(schedule.chatId, schedule.message);
        console.log(`✅ Sent to ${schedule.chatName}: ${schedule.message.substring(0, 40)}...`);

        schedule.lastSentAt = now.toISOString();

        // Handle repeat
        if (schedule.repeat && schedule.repeat !== 'none') {
          schedule.nextSendAt = getNextSendTime(scheduledTime, schedule.repeat).toISOString();
          schedule.sentCount = (schedule.sentCount || 0) + 1;
        } else {
          schedule.status = 'sent';
          schedule.sentCount = 1;
        }

        io.emit('schedule_updated', schedule);
      } catch (err) {
        console.error(`❌ Failed to send to ${schedule.chatName}:`, err.message);
        schedule.status = 'failed';
        schedule.error = err.message;
        io.emit('schedule_updated', schedule);
      }
    }
    updated.push(schedule);
  }

  schedules = updated;
  saveSchedules(schedules);
}

function getNextSendTime(from, repeat) {
  const next = new Date(from);
  switch (repeat) {
    case 'daily':   next.setDate(next.getDate() + 1); break;
    case 'weekly':  next.setDate(next.getDate() + 7); break;
    case 'weekdays':
      do { next.setDate(next.getDate() + 1); } while ([0, 6].includes(next.getDay()));
      break;
    case 'hourly':  next.setHours(next.getHours() + 1); break;
    default: break;
  }
  return next;
}

// ─── API Routes ───────────────────────────────────────────────────────────────

// WA Status
app.get('/api/status', (req, res) => {
  res.json({ status: waStatus });
});

// Connect WhatsApp
app.post('/api/connect', (req, res) => {
  if (waClient && waStatus === 'ready') return res.json({ ok: true, status: 'already_connected' });
  if (waStatus === 'connecting' || waStatus === 'qr') return res.json({ ok: true, status: waStatus });
  initWhatsApp();
  res.json({ ok: true, status: 'connecting' });
});

// Disconnect
app.post('/api/disconnect', async (req, res) => {
  if (waClient) {
    await waClient.destroy().catch(() => {});
    waClient = null;
  }
  waStatus = 'disconnected';
  io.emit('wa_status', { status: 'disconnected' });
  res.json({ ok: true });
});

// Get groups
app.get('/api/groups', async (req, res) => {
  if (waStatus !== 'ready') return res.json([]);
  if (cachedGroups.length > 0) return res.json(cachedGroups);
  const groups = await refreshGroups();
  res.json(groups);
});

// Refresh groups
app.post('/api/groups/refresh', async (req, res) => {
  const groups = await refreshGroups();
  res.json(groups);
});

// Get all schedules
app.get('/api/schedules', (req, res) => {
  res.json(schedules.sort((a, b) => new Date(a.nextSendAt) - new Date(b.nextSendAt)));
});

// Create schedule
app.post('/api/schedules', (req, res) => {
  const { chatId, chatName, message, scheduledAt, timezone, repeat } = req.body;
  if (!chatId || !message || !scheduledAt) {
    return res.status(400).json({ error: 'chatId, message, scheduledAt required' });
  }

  const schedule = {
    id: uuidv4(),
    chatId,
    chatName,
    message,
    timezone: timezone || 'Asia/Kolkata',
    scheduledAt,
    nextSendAt: scheduledAt,
    repeat: repeat || 'none',
    status: 'active',
    createdAt: new Date().toISOString(),
    sentCount: 0,
    lastSentAt: null,
    error: null
  };

  schedules.push(schedule);
  saveSchedules(schedules);
  io.emit('schedule_created', schedule);
  res.json(schedule);
});

// Update schedule
app.put('/api/schedules/:id', (req, res) => {
  const idx = schedules.findIndex(s => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Not found' });

  schedules[idx] = { ...schedules[idx], ...req.body, id: req.params.id };
  saveSchedules(schedules);
  io.emit('schedule_updated', schedules[idx]);
  res.json(schedules[idx]);
});

// Delete schedule
app.delete('/api/schedules/:id', (req, res) => {
  schedules = schedules.filter(s => s.id !== req.params.id);
  saveSchedules(schedules);
  io.emit('schedule_deleted', { id: req.params.id });
  res.json({ ok: true });
});

// ─── Socket.IO ────────────────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  socket.emit('wa_status', { status: waStatus });
  socket.emit('groups_updated', cachedGroups);
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🚀 WA Scheduler running at http://localhost:${PORT}\n`);
  // Auto-init if session exists
  const sessionPath = path.join(__dirname, '../.wwebjs_auth');
  if (fs.existsSync(sessionPath)) {
    console.log('Existing session found, reconnecting...');
    initWhatsApp();
  }
});
