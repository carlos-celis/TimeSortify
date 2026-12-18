<script lang="ts">
	import Discoteca from '$lib/components/Discoteca.svelte';
	import { createDemoLibrary } from '$lib/demo/library';

	const demo = createDemoLibrary();
</script>

<Discoteca {demo} />
