/**
 * Lädt Umgebungsvariablen aus .env und reicht den Gemini-Key an die App (extra).
 * @see https://docs.expo.dev/guides/environment-variables/
 */
require('dotenv/config');

const { expo } = require('./app.json');

module.exports = {
  expo: {
    ...expo,
    ios: {
      ...expo.ios,
      infoPlist: {
        ...(expo.ios && expo.ios.infoPlist ? expo.ios.infoPlist : {}),
        NSCameraUsageDescription: 'Zum Fotografieren des Lohnzettels.',
        NSPhotoLibraryUsageDescription: 'Zum Auswählen eines Lohnzettel-Fotos aus der Galerie.',
      },
    },
    extra: {
      ...(expo.extra || {}),
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      /** Volle Basis-URL für natives Handy, z. B. http://192.168.178.42:3000 — siehe .env.example */
      apiBaseUrl: (process.env.EXPO_PUBLIC_API_BASE_URL || '').trim(),
    },
  },
};
