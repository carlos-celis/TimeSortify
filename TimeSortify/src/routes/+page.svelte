<script lang="ts">
	import Discoteca from '$lib/components/Discoteca.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<Discoteca spotify={data.spotify} />
