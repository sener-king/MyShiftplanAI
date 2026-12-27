# 🚀 QUICK START - Haiku API

Starte in 5 Minuten eine production-ready OCR-API!

---

## ⚡ Option 1: Lokal (Development)

### Schritt 1: Dependencies installieren
```bash
npm install
```

### Schritt 2: API Key setzen
```bash
# Kopiere .env.example zu .env
cp .env.example .env

# Bearbeite .env und setze deine Anthropic API Key:
# ANTHROPIC_API_KEY=sk-ant-...
```

### Schritt 3: Server starten
```bash
npm start
```

**Server läuft unter:** `http://localhost:3000`

### Schritt 4: Teste die API
```bash
# Health Check
curl http://localhost:3000/health

# API Info
curl http://localhost:3000/api/info
```

---

## 🐳 Option 2: Docker (Empfohlen für Production)

### Schritt 1: Docker Image bauen
```bash
docker build -t haiku-api .
```

### Schritt 2: Container starten
```bash
docker run -d \
  -e ANTHROPIC_API_KEY=sk-ant-... \
  -p 3000:3000 \
  --name haiku-api \
  haiku-api
```

### Schritt 3: Logs anschauen
```bash
docker logs -f haiku-api
```

---

## 🐳 Option 3: Docker Compose (Schnellster Weg)

```bash
# Kopiere .env.example zu .env und setze API Key
cp .env.example .env
# Bearbeite .env

# Starte Services
docker-compose up -d

# Logs
docker-compose logs -f haiku-api
```

---

## 📊 Erste Analyse

### Via cURL (Base64)

```bash
# 1. Bild zu Base64 konvertieren
base64 -w 0 lohnabrechnung.jpg > image.b64

# 2. API aufrufen
curl -X POST http://localhost:3000/api/analyze \
  -H "Content-Type: application/json" \
  -d '{
    "image": "'$(cat image.b64)'",
    "type": "payslip"
  }' | jq .
```

### Via cURL (File Upload)

```bash
curl -X POST http://localhost:3000/api/analyze/upload \
  -F "file=@lohnabrechnung.jpg" \
  -F "type=payslip" | jq .
```

### Via JavaScript

```javascript
const fs = require('fs');
import { API_ENDPOINTS } from '../lib/apiConfig';

async function analyzePayslip() {
  const base64 = fs.readFileSync('lohnabrechnung.jpg', 'base64');
  
  const res = await fetch(API_ENDPOINTS.analyzeSalary, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: base64,
      type: 'payslip'
    })
  });
  
  const result = await res.json();
  console.log(result.result);
}

analyzePayslip();
```

---

## 🧪 Tests ausführen

```bash
# Alle Tests
bash test.sh run_all_tests

# Einzelne Tests
bash test.sh test_health
bash test.sh test_analyze_upload
bash test.sh test_performance
```

---

## 📚 API Übersicht

| Endpoint | Method | Beschreibung |
|----------|--------|-------------|
| `/health` | GET | Health Check |
| `/api/info` | GET | API Dokumentation |
| `/api/analyze` | POST | Analyse via Base64 |
| `/api/analyze/upload` | POST | Analyse via File Upload |
| `/api/analyze/batch` | POST | Batch Analyse (Async) |

---

## 🔧 Konfiguration

### Environment Variables (.env)

```env
# API Key (REQUIRED!)
ANTHROPIC_API_KEY=sk-ant-...

# Port (optional)
PORT=3000

# Environment
NODE_ENV=production

# Max File Size
MAX_FILE_SIZE_MB=10
```

---

## 📊 Response Format

```json
{
  "request_id": "a1b2c3d4",
  "status": "success",
  "analysis_type": "payslip",
  "processing_time_ms": 2345,
  "timestamp": "2025-05-05T10:00:00.000Z",
  "result": {
    "zeitraum": "Februar 2026",
    "bruttolohn": "3534.00 EUR",
    "nettolohn": "2757.81 EUR",
    "steuern": {...},
    "sozialversicherung": {...},
    "kontingente": {...}
  },
  "tokens_used": 450
}
```

---

## 🎯 Unterstützte Analyse-Typen

- **payslip** - Deutsche Lohnabrechnungen
- **invoice** - Deutsche Rechnungen
- **custom** - Beliebige andere Dokumente

---

## 🚀 Deployment

### Heroku
```bash
heroku create haiku-api
heroku config:set ANTHROPIC_API_KEY=sk-ant-...
git push heroku main
```

### Railway
```bash
# GitHub Repo connecten
# Auto-Deploy bei Push
```

### AWS EC2
```bash
docker pull haiku-api
docker run -d -p 80:3000 -e ANTHROPIC_API_KEY=... haiku-api
```

---

## ⚠️ Häufige Probleme

### "API Key ist ungültig"
→ Überprüfe deine ANTHROPIC_API_KEY in .env

### "Port 3000 bereits in Benutzung"
→ `PORT=3001 npm start`

### "Dateiupload schlägt fehl"
→ Max 10MB, nur JPEG/PNG/WebP

### "Rate Limit erreicht"
→ Max 100 Requests pro 15 Minuten

---

## 📞 Support

- 📖 Dokumentation: `GET /api/info`
- 🏥 Health: `GET /health`
- 📋 Tests: `bash test.sh`
- 🐛 Logs: `docker-compose logs haiku-api`

---

## ✨ Next Steps

1. ✅ API lokal testen
2. ✅ Mit eigenen Dokumenten testen
3. ✅ In Docker deployen
4. ✅ Webhooks implementieren
5. ✅ Custom Prompts erstellen
6. ✅ Mit deiner App integrieren

---

**Ready to go! 🚀**

```bash
npm install && npm start
```
