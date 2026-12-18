<script lang="ts">
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import { completeSpotifyAuthorization, spotifyErrorMessage } from '$lib/auth/spotify';
	import type { LocalizedText } from '$lib/locale';
	import { useLocale } from '$lib/locale-context';
	import { localized, messages } from '$lib/messages';
	import LanguageSelect from '$lib/components/LanguageSelect.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const locale = useLocale();
	const t = $derived(messages[$locale]);

	let error = $state<LocalizedText | null>(null);

	onMount(async () => {
		const params = new URLSearchParams(window.location.search);
		try {
			window.history.replaceState(window.history.state, '', window.location.pathname);
			if (!data.spotify.config) return;
			await completeSpotifyAuthorization(params, data.spotify.config);
			window.location.replace(`${base}/`);
		} catch (cause) {
			error = spotifyErrorMessage(cause, localized('callbackError'));
		}
	});
</script>

<svelte:head>
	<title>{t.callbackTitle}</title>
</svelte:head>

<main class="callback">
	<header><span class="discoteca-brand">TimeSortify</span><LanguageSelect /></header>
	{#if data.spotify.error || error}
		<h1>{t.callbackFailed}</h1>
		<p role="alert">{data.spotify.error ? t[data.spotify.error] : error?.[$locale]}</p>
		<a class="discoteca-action" href={`${base}/`}>{t.backHome}</a>
	{:else}
		<h1>{t.callbackConnection}</h1>
		<p role="status">{t.callbackOpening}</p>
	{/if}
</main>

<style>
	.callback {
		width: min(100%, 85rem);
		margin-inline: auto;
		padding: clamp(1.5rem, 6vw, 5rem);
	}
	header {
		display: flex;
		justify-content: space-between;
		gap: 0.75rem;
	}

	h1 {
		max-width: 15ch;
		margin-top: 1.75rem;
		font-size: clamp(2.45rem, 7vw, 6rem);
		font-weight: 700;
		letter-spacing: -0.055em;
		line-height: 0.97;
	}
	p {
		margin-top: 1rem;
		border-left: 2px solid var(--discoteca-accent);
		padding-left: 0.75rem;
		color: var(--discoteca-muted);
	}
	a {
		display: inline-flex;
		align-items: center;
		margin-top: 1rem;
	}
</style>
