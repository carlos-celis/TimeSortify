import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveLocale } from '../src/lib/locale.ts';

test('a supported saved choice overrides browser language priorities', () => {
	assert.equal(resolveLocale('es', 'en-US,en;q=0.8'), 'es');
	assert.equal(resolveLocale('en', 'es-MX,es;q=0.8'), 'en');
});

test('browser language negotiation honors regional tags and quality weights', () => {
	assert.equal(resolveLocale(undefined, 'en-GB,es;q=0.8'), 'en');
	assert.equal(resolveLocale('fr', 'fr-CA,en;q=0.5,es-419;q=0.9'), 'es');
	assert.equal(resolveLocale(undefined, 'es;q=0,en;q=0.5'), 'en');
	assert.equal(resolveLocale(undefined, 'fr-CA,fr;q=0.8'), 'es');
	assert.equal(resolveLocale(undefined, null), 'es');
});
