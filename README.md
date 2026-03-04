# WhatsApp Holi Bot

A WhatsApp bot with a web dashboard that detects incoming Holi messages and lets you reply with a single click.

Built with [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) + Express.

## Screenshots

**Dashboard** — view all Holi messages, click Reply or Skip.
Replied contacts are greyed out. Multiple messages from the same person are nested under one card.

## Features

- **Bilingual detection** — matches Holi keywords in English and Hindi
- **Media support** — GIFs are flagged and shown as inline previews
- **Groups ignored** — only personal DMs are processed
- **Stickers ignored** — too many false positives
- **Smart dedup** — if you already sent someone a Holi message manually, they're skipped
- **Nested messages** — multiple messages from one person are grouped into a single card
- **Fixed reply** — one consistent reply for everyone (configurable)
- **Real-time dashboard** — new messages appear instantly via SSE
- **CSV log** — all replies are logged to `replied_log.csv`
- **Logout** — disconnect WhatsApp from the dashboard

## Quick Start

```bash
git clone https://github.com/<your-username>/whatsapp-holi-bot.git
cd whatsapp-holi-bot
npm install
```

**Configure** — open `server.js` and edit the config section at the top:

```js
const YOUR_NAME = 'Your Name';  // ← change this
```

**Run:**

```bash
npm start
```

1. Scan the QR code that appears in your terminal with WhatsApp
2. Open **http://localhost:3000**
3. Bot scans last 48h of chats and queues Holi messages
4. Click **Reply** or **Skip** for each contact

## How Detection Works

### Text Messages
Matches any of these keywords (case-insensitive):

| English | Hindi |
|---------|-------|
| holi, happy holi, holi hai | होली, हैप्पी होली, होली है |
| holi mubarak, festival of colors | होली मुबारक, रंगों का त्योहार |
| bura na mano, rang de, rangpanchami | बुरा न मानो होली है |
| holi ki hardik shubhkamnaye | होली की हार्दिक शुभकामनाएं |

### Media
- Images — flagged if caption or filename contains Holi keywords
- GIFs — all GIFs are flagged for review (shown as inline preview)
- Stickers — ignored entirely

### Deduplication
1. Contacts already replied to (via bot CSV) are skipped
2. If you manually sent a Holi message to someone, they're auto-skipped
3. Multiple messages from one person are nested, reply is sent once

## Project Structure

```
whatsapp-holi-bot/
├── server.js          # Express server + WhatsApp bot
├── public/
│   └── index.html     # Dashboard UI
├── package.json
├── .gitignore
└── README.md
```

**Auto-generated at runtime (gitignored):**
- `replied_log.csv` — reply history
- `.wwebjs_auth/` — WhatsApp session
- `.wwebjs_cache/` — Puppeteer cache

## API

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/messages` | All detected messages |
| `GET` | `/api/events` | SSE stream for real-time updates |
| `POST` | `/api/reply/:id` | Send reply to a contact |
| `POST` | `/api/skip/:id` | Skip a contact |
| `POST` | `/api/logout` | Logout from WhatsApp |

## Tech Stack

- **whatsapp-web.js** — WhatsApp Web automation (Puppeteer)
- **Express** — web server + API
- **qrcode-terminal** — QR code in terminal for auth
- **SSE** — real-time dashboard updates (no Socket.IO needed)

## License

MIT
