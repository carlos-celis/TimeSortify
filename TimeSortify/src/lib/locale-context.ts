import { getContext, setContext } from 'svelte';
import { writable, type Writable } from 'svelte/store';
import type { Locale } from './locale';

const key = Symbol('interface language');

export function provideLocale(initial: Locale): Writable<Locale> {
	return setContext(key, writable(initial));
}

export function useLocale(): Writable<Locale> {
	return getContext(key);
}
