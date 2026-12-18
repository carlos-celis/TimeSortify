<script lang="ts">
	import { base } from '$app/paths';
	import Discoteca from '$lib/components/Discoteca.svelte';
	import { createDemoLibrary } from '$lib/demo/library';

	const demo = createDemoLibrary(base);
</script>

<Discoteca {demo} />
