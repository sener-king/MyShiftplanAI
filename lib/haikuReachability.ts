const DEFAULT_HEALTH_MS = 5000;

/**
 * Schneller GET /health vor einer langen Analyse — vermeidet langes Warten bei ausgeschaltetem Backend.
 */
export async function assertHaikuReachable(baseUrl: string, timeoutMs = DEFAULT_HEALTH_MS): Promise<void> {
  const root = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!root) {
    throw new Error('KI-Server-Adresse fehlt (HAIKU_API_BASE_URL / apiConfig).');
  }
  const url = root + '/health';
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    if (!res.ok) {
      throw new Error('HTTP ' + String(res.status));
    }
  } catch (e) {
    const aborted = e instanceof Error && (e.name === 'AbortError' || /aborted/i.test(e.message));
    if (aborted) {
      throw new Error(
        'KI-Server nicht erreichbar unter ' +
          root +
          '.\nAuf dem PC im Projektordner: npm run server\n(Dann /health prüfen, gleiches WLAN wie das Handy.)'
      );
    }
    throw new Error(
      'KI-Server nicht erreichbar unter ' +
        root +
        '.\nAuf dem PC: npm run server starten. Details: ' +
        (e instanceof Error ? e.message : String(e))
    );
  } finally {
    clearTimeout(timer);
  }
}
