<script lang="ts">
	import { isLocale, localeCookie } from '$lib/locale';
	import { useLocale } from '$lib/locale-context';
	import { messages } from '$lib/messages';
	import { base } from '$app/paths';

	const locale = useLocale();

	function changeLanguage(event: Event & { currentTarget: HTMLSelectElement }) {
		const choice = event.currentTarget.value;
		if (!isLocale(choice)) return;
		locale.set(choice);
		document.documentElement.lang = choice;
		const secure = window.location.protocol === 'https:' ? '; Secure' : '';
		document.cookie = `${localeCookie}=${choice}; Path=${base}/; Max-Age=31536000; SameSite=Lax${secure}`;
	}
</script>

<select aria-label={messages[$locale].language} value={$locale} onchange={changeLanguage}>
	<option value="es" lang="es">Español</option>
	<option value="en" lang="en">English</option>
</select>

<style>
	select {
		min-height: 2.75rem;
		padding-inline: 0.6rem;
		border: 1px solid var(--discoteca-line);
		border-radius: 0.3rem;
		background: var(--discoteca-paper);
		color: var(--discoteca-ink);
		font: inherit;
		font-size: 0.875rem;
		cursor: pointer;
	}
	select:hover {
		border-color: var(--discoteca-accent);
	}
</style>
