# WA Scheduler — WhatsApp Group Message Scheduler

A self-hosted WhatsApp message scheduler for your groups and communities.
Built with whatsapp-web.js + Express + Socket.IO.

---

## Features
- 📱 Connect via QR scan (no API key needed)
- 👥 See all your WhatsApp groups in sidebar
- ⏰ Schedule messages with date + time + timezone
- 🔁 Repeat: Daily / Weekdays / Weekly / Hourly
- 📋 View, edit, delete scheduled messages
- ✅ Auto-sends in background, 24/7

---

## Deploy on Railway (Recommended — Free)

1. **Push to GitHub:**
   ```bash
   git init
   git add .
   git commit -m "WA Scheduler"
   git remote add origin https://github.com/YOUR_USERNAME/wa-scheduler.git
   git push -u origin main
   ```

2. **Deploy to Railway:**
   - Go to https://railway.app
   - Click "New Project" → "Deploy from GitHub repo"
   - Select your repo
   - Railway auto-detects Dockerfile and deploys
   - Copy the public URL Railway gives you

3. **Open the app → Click "Connect WhatsApp" → Scan QR**

4. **Done! Schedule messages from your browser.**

---

## Deploy on Render (Alternative — Free)

1. Push to GitHub (same as above)
2. Go to https://render.com
3. New → Web Service → Connect GitHub repo
4. Settings:
   - Environment: Docker
   - Instance Type: Free
5. Deploy → Copy URL → Open → Scan QR

---

## Run Locally

```bash
npm install
npm start
# Open http://localhost:3000
```

---

## Notes

- Session is saved — you only scan QR once
- Runs checks every minute for due messages
- Data stored in `data/schedules.json`
- Works with regular WhatsApp (no Business API needed)
- Both groups AND community announcements supported
