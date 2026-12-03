import type { SceneQuality } from './universe';
export interface Preferences { effects: boolean; motion: boolean; contrast: boolean; quality: SceneQuality; audio: boolean; volume: number }
export const PREFERENCE_KEY = 'ugn.webplay.preferences.v1';
export function defaultPreferences(reducedMotion = false): Preferences { return { effects: true, motion: reducedMotion, contrast: false, quality: 'auto', audio: false, volume: 20 }; }
export function parsePreferences(value: unknown, reducedMotion = false): Preferences {
  const defaults = defaultPreferences(reducedMotion);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  const raw = value as Record<string, unknown>;
  return {
    effects: typeof raw.effects === 'boolean' ? raw.effects : defaults.effects,
    motion: reducedMotion || (typeof raw.motion === 'boolean' ? raw.motion : defaults.motion),
    contrast: typeof raw.contrast === 'boolean' ? raw.contrast : defaults.contrast,
    quality: ['auto', 'low', 'balanced', 'high'].includes(String(raw.quality)) ? raw.quality as SceneQuality : defaults.quality,
    // Audio always requires a fresh user gesture, even if enabled previously.
    audio: false,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.max(0, Math.min(100, raw.volume)) : defaults.volume,
  };
}
export function loadPreferences(storage: Pick<Storage, 'getItem'>, reducedMotion: boolean): Preferences {
  try { return parsePreferences(JSON.parse(storage.getItem(PREFERENCE_KEY) || 'null'), reducedMotion); } catch { return defaultPreferences(reducedMotion); }
}
export function savePreferences(storage: Pick<Storage, 'setItem'>, prefs: Preferences): boolean {
  try {
    // Explicit projection prevents unrelated data from entering browser preferences.
    storage.setItem(PREFERENCE_KEY, JSON.stringify({ effects: prefs.effects, motion: prefs.motion, contrast: prefs.contrast, quality: prefs.quality, volume: prefs.volume }));
    return true;
  } catch { return false; }
}
