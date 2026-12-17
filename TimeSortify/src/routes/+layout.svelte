<script lang="ts">
	import './layout.css';
	import { untrack } from 'svelte';
	import { provideLocale } from '$lib/locale-context';
	import favicon from '$lib/assets/favicon.svg';

	let { children, data } = $props();
	provideLocale(untrack(() => data.locale));
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

{@render children()}
