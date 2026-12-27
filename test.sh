#!/bin/bash

# Haiku API - Test Scripts
# Usage: source test.sh && test_health

API_URL="http://localhost:3000"

# ============================================
# COLOR CODES
# ============================================

GREEN='\033[0;32m'
RED='\033[0;31m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# ============================================
# LOGGING
# ============================================

log_test() {
  echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
  echo -e "${BLUE}🧪 TEST: $1${NC}"
  echo -e "${BLUE}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
}

log_success() {
  echo -e "${GREEN}✅ $1${NC}"
}

log_error() {
  echo -e "${RED}❌ $1${NC}"
}

log_info() {
  echo -e "${YELLOW}ℹ️  $1${NC}"
}

# ============================================
# TESTS
# ============================================

test_health() {
  log_test "Health Check"
  
  response=$(curl -s -w "\n%{http_code}" "$API_URL/health")
  http_code=$(echo "$response" | tail -n 1)
  body=$(echo "$response" | head -n -1)
  
  if [ "$http_code" -eq 200 ]; then
    log_success "Server läuft"
    echo "$body" | jq .
  else
    log_error "Server antwortet nicht ($http_code)"
  fi
}

test_info() {
  log_test "API Info"
  
  response=$(curl -s "$API_URL/api/info")
  echo "$response" | jq .
}

test_analyze_base64() {
  log_test "Analyse via Base64 (Lohnabrechnung)"
  
  if [ ! -f "sample.jpg" ]; then
    log_error "sample.jpg nicht gefunden. Stelle zuerst ein Testbild bereit."
    return
  fi
  
  log_info "Konvertiere Bild zu Base64..."
  base64_image=$(base64 -w 0 sample.jpg)
  
  log_info "Sende Analyse-Request..."
  response=$(curl -s -X POST "$API_URL/api/analyze" \
    -H "Content-Type: application/json" \
    -d "{
      \"image\": \"$base64_image\",
      \"type\": \"payslip\"
    }")
  
  echo "$response" | jq .
  
  # Extract request_id
  request_id=$(echo "$response" | jq -r '.request_id')
  log_success "Request ID: $request_id"
}

test_analyze_upload() {
  log_test "Analyse via File Upload"
  
  if [ ! -f "sample.jpg" ]; then
    log_error "sample.jpg nicht gefunden."
    return
  fi
  
  log_info "Uploade Datei..."
  response=$(curl -s -X POST "$API_URL/api/analyze/upload" \
    -F "file=@sample.jpg" \
    -F "type=payslip")
  
  echo "$response" | jq .
}

test_batch() {
  log_test "Batch Analyse"
  
  if [ ! -f "sample.jpg" ]; then
    log_error "sample.jpg nicht gefunden."
    return
  fi
  
  log_info "Konvertiere Bilder zu Base64..."
  base64_image=$(base64 -w 0 sample.jpg)
  
  log_info "Sende Batch-Request..."
  response=$(curl -s -X POST "$API_URL/api/analyze/batch" \
    -H "Content-Type: application/json" \
    -d "{
      \"documents\": [
        {\"image\": \"$base64_image\", \"type\": \"payslip\"},
        {\"image\": \"$base64_image\", \"type\": \"payslip\"}
      ]
    }")
  
  echo "$response" | jq .
}

test_webhook() {
  log_test "Analyse mit Webhook"
  
  if [ ! -f "sample.jpg" ]; then
    log_error "sample.jpg nicht gefunden."
    return
  fi
  
  log_info "Starte lokalen Webhook-Server auf Port 8080..."
  
  # Starte einfachen Webhook-Server
  node -e "
    const http = require('http');
    const server = http.createServer((req, res) => {
      if (req.method === 'POST') {
        let data = '';
        req.on('data', chunk => data += chunk);
        req.on('end', () => {
          console.log('Webhook erhalten:', JSON.parse(data));
          res.writeHead(200);
          res.end(JSON.stringify({received: true}));
        });
      }
    });
    server.listen(8080, () => console.log('Webhook Server läuft auf Port 8080'));
  " &
  
  WEBHOOK_PID=$!
  sleep 2
  
  base64_image=$(base64 -w 0 sample.jpg)
  
  log_info "Sende Request mit Webhook..."
  response=$(curl -s -X POST "$API_URL/api/analyze" \
    -H "Content-Type: application/json" \
    -d "{
      \"image\": \"$base64_image\",
      \"type\": \"payslip\",
      \"webhook_url\": \"http://localhost:8080/webhook\"
    }")
  
  echo "$response" | jq .
  
  log_info "Warte auf Webhook-Callback..."
  sleep 5
  
  log_info "Beende Webhook-Server..."
  kill $WEBHOOK_PID 2>/dev/null || true
}

test_error_no_image() {
  log_test "Error Handling: Missing Image"
  
  response=$(curl -s -X POST "$API_URL/api/analyze" \
    -H "Content-Type: application/json" \
    -d "{\"type\": \"payslip\"}")
  
  echo "$response" | jq .
  
  http_code=$(echo "$response" | jq -r '.error' | grep -q "erforderlich" && echo "✓" || echo "✗")
  [ "$http_code" = "✓" ] && log_success "Error korrekt behandelt" || log_error "Unexpected error"
}

test_performance() {
  log_test "Performance Test (10 Requests)"
  
  if [ ! -f "sample.jpg" ]; then
    log_error "sample.jpg nicht gefunden."
    return
  fi
  
  base64_image=$(base64 -w 0 sample.jpg)
  
  total_time=0
  
  for i in {1..10}; do
    start=$(date +%s%N)
    
    curl -s -X POST "$API_URL/api/analyze" \
      -H "Content-Type: application/json" \
      -d "{\"image\": \"$base64_image\", \"type\": \"payslip\"}" > /dev/null
    
    end=$(date +%s%N)
    duration=$(( (end - start) / 1000000 ))
    total_time=$(( total_time + duration ))
    
    echo -e "Request $i: ${GREEN}${duration}ms${NC}"
  done
  
  avg=$(( total_time / 10 ))
  echo ""
  log_success "Durchschnittliche Antwortzeit: ${avg}ms"
}

test_rate_limit() {
  log_test "Rate Limiting Test"
  
  log_info "Sende 101 schnelle Requests..."
  
  for i in {1..101}; do
    http_code=$(curl -s -o /dev/null -w "%{http_code}" "$API_URL/health")
    
    if [ "$http_code" -eq 429 ]; then
      log_success "Rate Limit nach Request $i aktiviert ✓"
      return
    fi
  done
  
  log_error "Rate Limit nicht aktiviert (erwartet nach 100 Requests)"
}

# ============================================
# MAIN TEST SUITE
# ============================================

run_all_tests() {
  echo ""
  echo -e "${BLUE}╔═══════════════════════════════════════════╗${NC}"
  echo -e "${BLUE}║    HAIKU API - FULL TEST SUITE            ║${NC}"
  echo -e "${BLUE}╚═══════════════════════════════════════════╝${NC}"
  echo ""
  
  test_health
  echo ""
  
  test_info
  echo ""
  
  test_error_no_image
  echo ""
  
  if [ -f "sample.jpg" ]; then
    test_analyze_upload
    echo ""
    
    test_analyze_base64
    echo ""
  else
    log_error "sample.jpg nicht vorhanden - überspringe Upload Tests"
    echo ""
  fi
  
  echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
  echo -e "${GREEN}✅ ALLE TESTS ABGESCHLOSSEN${NC}"
  echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
}

# ============================================
# HELP
# ============================================

show_help() {
  echo "Haiku API - Test Suite"
  echo ""
  echo "Verfügbare Tests:"
  echo "  test_health           - Health Check"
  echo "  test_info             - API Info"
  echo "  test_analyze_base64   - Base64 Upload Test"
  echo "  test_analyze_upload   - File Upload Test"
  echo "  test_batch            - Batch Analyse Test"
  echo "  test_webhook          - Webhook Test"
  echo "  test_error_no_image   - Error Handling Test"
  echo "  test_performance      - Performance Test (10 Requests)"
  echo "  test_rate_limit       - Rate Limiting Test"
  echo "  run_all_tests         - Alle Tests"
  echo ""
  echo "Beispiel:"
  echo "  source test.sh && test_health"
  echo "  source test.sh && run_all_tests"
}

# Wenn Script direkt ausgeführt wird
if [ "${BASH_SOURCE[0]}" = "${0}" ]; then
  if [ -z "$1" ]; then
    show_help
  else
    "$@"
  fi
fi
