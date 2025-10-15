/**
 * server.js
 * Node.js + Express backend
 * Features:
 * - Auth (JWT), password hash (bcrypt)
 * - Config CRUD (jump links, toggle, OpenAI key, proxy)
 * - Stock suggest (search US tickers)
 * - Analyze via OpenAI API (with optional proxy)
 * - Click logging + 24h reroute policy
 */

const express = require('express');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const bodyParser = require('body-parser');
const cors = require('cors');
const fetch = require('node-fetch'); // Node 18+ has global fetch; keep for compatibility
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change-this-secret';
const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const STOCKS_PATH = path.join(DATA_DIR, 'stocks-us.json');
const CLICKS_DB = path.join(DATA_DIR, 'clicks.db.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// Initialize config.json if missing
if (!fs.existsSync(CONFIG_PATH)) {
  const defaultConfig = {
    admin: {
      username: "admin",
      // password: admin123 (hashed)
      passwordHash: bcrypt.hashSync("admin123", 10)
    },
    links: {
      platform: "whatsapp", // whatsapp | line | kakao (仅存储标识，不影响逻辑)
      oldLink: "",
      newLink: ""
    },
    rotation: {
      enabled: false
    },
    openai: {
      apiKey: "",    // 存后端，不暴露前端
      baseURL: "https://api.openai.com/v1", // 可改为兼容OpenAI接口的供应商
      model: "gpt-4o-mini"
    },
    network: {
      // 代理示例： http://user:pass@host:port 或 socks5://host:port
      httpProxy: "", // 若不能直连OpenAI，这里填代理
      timeoutMs: 30000
    }
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaultConfig, null, 2));
}

// Initialize clicks db
if (!fs.existsSync(CLICKS_DB)) {
  fs.writeFileSync(CLICKS_DB, JSON.stringify({ clicks: [] }, null, 2));
}

app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

// Helpers
function loadConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}
function loadClicks() {
  return JSON.parse(fs.readFileSync(CLICKS_DB, 'utf-8'));
}
function saveClicks(db) {
  fs.writeFileSync(CLICKS_DB, JSON.stringify(db, null, 2));
}
function clientIdFromReq(req) {
  // Use a cookie-like fingerprint: IP + UA hash
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '0.0.0.0';
  const ua = req.headers['user-agent'] || '';
  return crypto.createHash('sha256').update(`${ip}|${ua}`).digest('hex');
}
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const data = jwt.verify(token, JWT_SECRET);
    req.user = data;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

// Routes

// Auth: login
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  const cfg = loadConfig();
  if (username !== cfg.admin.username) return res.status(400).json({ error: 'Invalid credentials' });
  if (!bcrypt.compareSync(password, cfg.admin.passwordHash)) return res.status(400).json({ error: 'Invalid credentials' });
  const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token });
});

// Admin: change password
app.post('/api/admin/change-password', authMiddleware, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const cfg = loadConfig();
  if (!bcrypt.compareSync(oldPassword, cfg.admin.passwordHash)) return res.status(400).json({ error: 'Old password incorrect' });
  cfg.admin.passwordHash = bcrypt.hashSync(newPassword, 10);
  saveConfig(cfg);
  res.json({ ok: true });
});

// Admin: get config (safe)
app.get('/api/admin/config', authMiddleware, (req, res) => {
  const cfg = loadConfig();
  // hide secrets
  const safeCfg = {
    links: cfg.links,
    rotation: cfg.rotation,
    openai: { baseURL: cfg.openai.baseURL, model: cfg.openai.model, apiKeyMasked: cfg.openai.apiKey ? '********' : '' },
    network: { httpProxy: cfg.network.httpProxy ? '********' : '', timeoutMs: cfg.network.timeoutMs }
  };
  res.json(safeCfg);
});

// Admin: update links and rotation
app.post('/api/admin/links', authMiddleware, (req, res) => {
  const { platform, oldLink, newLink, enabled } = req.body || {};
  const cfg = loadConfig();
  if (platform) cfg.links.platform = platform; // 'whatsapp' | 'line' | 'kakao'
  if (typeof oldLink === 'string') cfg.links.oldLink = oldLink;
  if (typeof newLink === 'string') cfg.links.newLink = newLink;
  if (typeof enabled === 'boolean') cfg.rotation.enabled = enabled;
  saveConfig(cfg);
  res.json({ ok: true });
});

// Admin: update OpenAI and proxy
app.post('/api/admin/openai', authMiddleware, (req, res) => {
  const { apiKey, baseURL, model, httpProxy, timeoutMs } = req.body || {};
  const cfg = loadConfig();
  if (typeof apiKey === 'string') cfg.openai.apiKey = apiKey;
  if (typeof baseURL === 'string') cfg.openai.baseURL = baseURL;
  if (typeof model === 'string') cfg.openai.model = model;
  if (typeof httpProxy === 'string') cfg.network.httpProxy = httpProxy;
  if (typeof timeoutMs === 'number') cfg.network.timeoutMs = timeoutMs;
  saveConfig(cfg);
  res.json({ ok: true });
});

// Stocks suggest: query param q
app.get('/api/suggest', async (req, res) => {
  const q = (req.query.q || '').toString().trim().toLowerCase();
  if (!q || q.length < 1) return res.json([]);
  try {
    const raw = fs.readFileSync(STOCKS_PATH, 'utf-8');
    const items = JSON.parse(raw);
    // search by ticker or name contains, prioritize prefix
    const max = 15;
    const prefixHits = [];
    const containsHits = [];
    for (const it of items) {
      const t = it.symbol.toLowerCase();
      const n = it.name.toLowerCase();
      if (t.startsWith(q) || n.startsWith(q)) {
        prefixHits.push(it);
      } else if (t.includes(q) || n.includes(q)) {
        containsHits.push(it);
      }
      if (prefixHits.length >= max) break;
    }
    const result = [...prefixHits, ...containsHits].slice(0, max);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: 'Suggest failed' });
  }
});

// Click decision + record
// returns { redirectUrl } according to 24h policy
app.post('/api/click', (req, res) => {
  const cfg = loadConfig();
  const clientId = clientIdFromReq(req);
  const now = Date.now();
  const db = loadClicks();

  // find last click of this client
  const last = [...db.clicks].reverse().find(c => c.clientId === clientId);

  let redirectUrl = cfg.links.oldLink || '';
  const within24h = last ? (now - last.ts) < 24 * 60 * 60 * 1000 : false;

  if (!within24h) {
    if (cfg.rotation.enabled) {
      // 24h后重复点击，开启时跳新链接
      redirectUrl = cfg.links.newLink || cfg.links.oldLink || '';
    } else {
      // 24h后，关闭时不再跳转
      redirectUrl = '';
    }
  } else {
    // 24h内，一律跳旧链接
    redirectUrl = cfg.links.oldLink || '';
  }

  db.clicks.push({ clientId, ts: now, redirect: redirectUrl ? true : false });
  // keep db small
  if (db.clicks.length > 50000) db.clicks.splice(0, db.clicks.length - 40000);
  saveClicks(db);

  res.json({ redirectUrl });
});

// Analyze
app.post('/api/analyze', async (req, res) => {
  const { symbol, name } = req.body || {};
  const cfg = loadConfig();
  const apiKey = cfg.openai.apiKey || process.env.OPENAI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'OpenAI API key not set' });

  const baseURL = cfg.openai.baseURL || 'https://api.openai.com/v1';
  const model = cfg.openai.model || 'gpt-4o-mini';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), cfg.network.timeoutMs || 30000);

  // Optional proxy via global-agent style or fetch proxy
  // For simplicity we rely on environment variables:
  // HTTP_PROXY / HTTPS_PROXY / ALL_PROXY
  // Additionally, we allow node-fetch to use a tunnel agent if needed. Here we just inform users to set env.
  try {
    const prompt = `
You are an equity analyst. Provide a concise diagnostic and investment analysis for the US-listed stock below. Use bullet points. Include:
- Business overview
- Recent performance (qualitative if no real-time data)
- Key financial metrics to check
- Competitive landscape
- Catalysts and risks
- Valuation angle (relative/qualitative)
- Actionable checklist for investors (not financial advice)

Stock:
Symbol: ${symbol || 'N/A'}
Name: ${name || 'N/A'}

Keep it under 300-400 words, professional tone, clear structure. If ticker unknown, give a general checklist for due diligence.
    `.trim();

    const r = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: 'You are a professional equity research assistant.' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.4
      }),
      signal: controller.signal
    });

    clearTimeout(timeout);

    if (!r.ok) {
      const text = await r.text().catch(() => '');
      return res.status(500).json({ error: 'OpenAI request failed', detail: text });
    }
    const data = await r.json();
    const content = data.choices?.[0]?.message?.content || 'No content';
    res.json({ content });
  } catch (e) {
    clearTimeout(timeout);
    res.status(500).json({ error: 'Analyze failed', detail: e.message || String(e) });
  }
});

// Serve SPA files (optional). Static already serves index/admin directly.

// Start
app.listen(PORT, () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});