# 🛡️ Sentinel — AI Security Agent

An AI-powered security audit pipeline built on Claude. Scans code for vulnerabilities, auto-remediates them, pentests the patched code, and gives a final security grade.

---

## ⚡ Quick Start (3 steps)

### 1. Install dependencies
```bash
cd sentinel-local
npm install
```

### 2. Add your Anthropic API key
Open `.env` and replace `your-api-key-here`:
```
VITE_ANTHROPIC_API_KEY=sk-ant-api03-xxxxxxxxxxxxxxxx
```
Get a key at → https://console.anthropic.com/

### 3. Run the app
```bash
npm run dev
```
Open → http://localhost:3000

---

## 🔑 Getting an API Key

1. Go to https://console.anthropic.com/
2. Sign in or create a free account
3. Click **API Keys** → **Create Key**
4. Copy the key (starts with `sk-ant-...`)
5. Paste into your `.env` file

---

## 📁 Project Structure

```
sentinel-local/
├── src/
│   ├── main.jsx          # React entry point
│   ├── App.jsx           # Main UI (all components + pipeline)
│   ├── api.js            # Claude API calls + JSON parsing
│   └── files.js          # File reading + GitHub fetching + data cleaning
├── .env                  # ← PUT YOUR API KEY HERE
├── index.html
├── vite.config.js        # Dev server + API proxy (avoids CORS)
└── package.json
```

---

## 🔄 Pipeline

```
Upload files / folder / GitHub URL
         ↓
   1. SCAN (original code)
      → OWASP Top 10, SQLi, XSS, CSRF, SSRF, secrets, auth flaws
         ↓
   2. THREAT MAP
      → D3 knowledge graph: files → vulns → OWASP categories
         ↓
   3. REMEDIATE (original code)
      → Before/after code diffs for every vulnerability
         ↓
   4. PENTEST (patched code ← key difference)
      → Claude attacks the fixed code to verify fixes held
      → Catches regressions / new issues introduced by patches
         ↓
   5. SANITY CHECK
      → Cross-validates scan + fixes + pentest
      → Final security grade (A–F) + risk score reduction
```

---

## 💡 Tips

- **GitHub repos**: Paste any public repo URL like `facebook/react` or `owner/repo`
- **Folders**: Use the "📁 Select Folder" button to upload an entire project
- **Chat**: The chat panel is always available — ask about any finding, CVE, or OWASP category
- **Token usage**: Each full audit uses ~4 Claude API calls. Budget ~$0.05–0.20 per scan depending on codebase size
- **Rate limits**: If you hit rate limits, wait 60s and try again

---

## 🛠️ Troubleshooting

| Problem | Fix |
|---------|-----|
| "API key missing" error | Check `.env` has your key and restart `npm run dev` |
| GitHub fetch fails | Repo may be private — only public repos are supported |
| No fixes generated | Retry — Claude occasionally returns non-JSON; the app retries automatically |
| Port 3000 in use | Change `port: 3000` in `vite.config.js` to any free port |

---

## 🔒 Security Note

Your API key is only used locally in your browser via the Vite dev proxy. It is never sent anywhere except `api.anthropic.com`. The `.gitignore` prevents it from being committed to git.
