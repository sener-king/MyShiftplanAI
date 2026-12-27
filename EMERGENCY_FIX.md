# 🚨 NOTFALL: API startet nicht - SOFORT FIXEN!

## ⚡ SCHNELL-LÖSUNG (Kopier-Paste)

### Schritt 1: Terminal öffnen

```bash
# Gehe in dein Projekt-Verzeichnis
cd dein-haiku-api-projekt

# Oder wo du server.js hast
```

### Schritt 2: Alles neu installieren

```bash
# Lösche alte Installation
rm -rf node_modules package-lock.json

# Installiere NEU
npm install
```

### Schritt 3: .env RICHTIG erstellen

```bash
# Erstelle .env Datei
# Nutze deinen echten API Key von console.anthropic.com

cat > .env << 'EOF'
ANTHROPIC_API_KEY=sk-ant-v0-HIER_DEINEN_KEY_EINSETZEN
PORT=3000
NODE_ENV=development
LOG_LEVEL=debug
EOF
```

**⚠️ WICHTIG:** Ersetze `sk-ant-v0-HIER_DEINEN_KEY_EINSETZEN` mit deinem ECHTEN Key!

### Schritt 4: Server starten

```bash
npm start
```

---

## 🎯 JETZT SOLLTE ES SO AUSSEHEN:

```
npm start

> haiku-api@1.0.0 start
> node server.js

✓ Loading dependencies...
✓ 🚀 Haiku API läuft auf http://localhost:3000
✓ 📚 API Docs: http://localhost:3000/api/info
✓ 🏥 Health Check: http://localhost:3000/health
```

**Wenn das nicht kommt → scroll unten zu "Fehler beheben"**

---

## ❌ WENN DU EINEN FEHLER SIEHST:

### Fehler 1: "Cannot find module"

```
Error: Cannot find module 'express'
```

**FIX:**
```bash
npm install
npm start
```

---

### Fehler 2: "API_KEY ist nicht gesetzt"

```
Error: ANTHROPIC_API_KEY environment variable ist erforderlich
```

**FIX:**
```bash
# 1. Überprüfe .env
cat .env

# 2. Sollte zeigen:
# ANTHROPIC_API_KEY=sk-ant-v0-...

# 3. Falls NICHT → erstelle neu:
cat > .env << 'EOF'
ANTHROPIC_API_KEY=sk-ant-v0-[DEIN_ECHTER_KEY]
PORT=3000
NODE_ENV=development
EOF

# 4. Speichern & starten
npm start
```

---

### Fehler 3: "Port 3000 is already in use"

```
Error: listen EADDRINUSE: address already in use :::3000
```

**FIX:**
```bash
# Option A: Nutze anderen Port
PORT=3001 npm start

# Option B: Kill das andere Programm
# Windows:
taskkill /IM node.exe /F

# Mac/Linux:
killall node
npm start
```

---

### Fehler 4: "ENOENT: no such file or directory, open 'server.js'"

```
Error: ENOENT: no such file or directory
```

**FIX:**
```bash
# Prüfe ob du im richtigen Verzeichnis bist
ls -la server.js

# Falls nicht angezeigt → falsches Verzeichnis!
# Finde server.js:
find ~ -name "server.js" 2>/dev/null

# Gehe dahin:
cd /path/to/haiku-api
npm start
```

---

### Fehler 5: "dotenv is not installed"

```
Error: Cannot find module 'dotenv'
```

**FIX:**
```bash
npm install dotenv
npm start
```

---

## 🔧 KOMPLETTE NEUINSTALLATION

Falls alles kaputt ist, mach das:

```bash
# 1. Gehe in Projekt
cd dein-haiku-api-projekt

# 2. Lösche ALLES alte
rm -rf node_modules package-lock.json

# 3. Installiere frisch
npm install

# 4. Erstelle .env mit DEINEM Key
# (Bekomme von console.anthropic.com)
cat > .env << 'EOF'
ANTHROPIC_API_KEY=sk-ant-v0-[HIER_DEIN_KEY]
PORT=3000
NODE_ENV=development
LOG_LEVEL=debug
EOF

# 5. Starte
npm start

# ✅ Sollte jetzt funktionieren!
```

---

## 📋 WAS IST DEIN API KEY?

**Du brauchst einen echten Key von hier:**

https://console.anthropic.com/account/keys

1. Gehe dort hin
2. Klick "Create API Key"
3. KOPIERE den Key
4. Ersetze in .env: `sk-ant-v0-[HIER_DEIN_KEY]`

**Format:** `sk-ant-v0-abc123def456ghi789...`

---

## 🎬 LIVE TEST

Wenn API läuft:

**Neues Terminal öffnen:**

```bash
# Test 1: Health Check
curl http://localhost:3000/health

# Sollte anzeigen:
# {"status":"ok","timestamp":"...","environment":"development"}

# Test 2: API Info
curl http://localhost:3000/api/info

# Sollte anzeigen viele Infos

# Test 3: Mit Bild
curl -X POST http://localhost:3000/api/analyze/upload \
  -F "file=@lohnabrechnung.jpg" \
  -F "type=payslip"

# Sollte Analyse-Ergebnis mit tokens_used zeigen
```

---

## ✅ CHECKLIST: ALLES OK?

- [ ] npm install fertig (ohne Fehler)
- [ ] .env existiert mit API Key
- [ ] npm start zeigt "🚀 API läuft"
- [ ] curl http://localhost:3000/health zeigt {"status":"ok"}
- [ ] Browser http://localhost:3000/health zeigt JSON
- [ ] Keine Fehler im Terminal

**Wenn alles ✅ → API funktioniert!**

---

## 🆘 IMMERNOCH PROBLEME?

Schreib mir:

1. **Welcher Fehler kommt beim `npm start`?**
   ```
   (Kopiere den Error-Text)
   ```

2. **Was zeigt `cat .env`?**
   ```
   (Zeige die Zeilen)
   ```

3. **Welches System?**
   ```
   Windows / Mac / Linux?
   ```

Dann kann ich dir 100% helfen!

---

## 🚀 DANN GEHTS WEITER!

Wenn API läuft:

1. ✅ Lohnabrechnung hochladen
2. ✅ Haiku analysiert
3. ✅ Token-Stats sehen
4. ✅ In deine App integrieren!

---

**LOS GEHT'S! 💪**

```bash
npm install && npm start
```

Schreib mir wenn es nicht funktioniert!
