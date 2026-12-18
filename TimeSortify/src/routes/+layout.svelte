<script lang="ts">
	import './layout.css';
	import { onMount, untrack } from 'svelte';
	import { provideLocale } from '$lib/locale-context';
	import { localeCookie, resolveLocale } from '$lib/locale';
	import favicon from '$lib/assets/favicon.svg';

	let { children, data } = $props();
	const locale = provideLocale(untrack(() => data.locale));

	onMount(() => {
		if (import.meta.env.VITE_PAGES_BUILD !== 'true') return;
		const preference = document.cookie
			.split('; ')
			.find((cookie) => cookie.startsWith(`${localeCookie}=`))
			?.slice(localeCookie.length + 1);
		const choice = resolveLocale(preference, navigator.languages.join(','));
		locale.set(choice);
		document.documentElement.lang = choice;
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{@render children()}
