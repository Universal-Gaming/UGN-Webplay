import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPreferences, loadPreferences, parsePreferences, savePreferences, PREFERENCE_KEY } from '../../apps/web/src/preferences';

test('preferences recover from corrupt or unavailable storage and respect OS reduced motion', () => {
  assert.deepEqual(loadPreferences({ getItem: () => '{broken' }, true), defaultPreferences(true));
  assert.deepEqual(loadPreferences({ getItem: () => { throw new Error('denied'); } }, false), defaultPreferences());
  const result = parsePreferences({ effects: false, motion: false, quality: 'unexpected', volume: Infinity, audio: true }, true);
  assert.equal(result.motion, true); assert.equal(result.quality, 'auto'); assert.equal(result.volume, 20); assert.equal(result.effects, false); assert.equal(result.audio, false);
});
test('only approved nonsensitive preferences enter persistent browser storage', () => {
  const storage = new Map<string, string>();
  const prefs = Object.assign(defaultPreferences(), { accessToken: 'secret', profile: {name: 'private'}, volume: 35 });
  assert.equal(savePreferences({ setItem: (key, value) => storage.set(key, value) }, prefs), true);
  assert.deepEqual(JSON.parse(storage.get(PREFERENCE_KEY)!), { effects: true, motion: false, contrast: false, quality: 'auto', volume: 35 });
  assert.equal(savePreferences({ setItem: () => { throw new Error('full'); } }, prefs), false);
});
