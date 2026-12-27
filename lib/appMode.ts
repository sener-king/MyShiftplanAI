/**
 * Store-Release-Schalter:
 * - false (Standard lokal): lädt deinen persönlichen 2027-Schichtplan (3R6C 02) automatisch.
 * - true (für Play Store / Galaxy Store via EXPO_PUBLIC_STORE_MODE=true):
 *   startet ohne persönliche Daten und zeigt beim ersten Öffnen die Willkommens-Anleitung.
 */
export const IS_STORE_RELEASE = process.env.EXPO_PUBLIC_STORE_MODE === 'true';

export const STORAGE_ONBOARDING_SEEN = '@onboarding_seen_v1';
