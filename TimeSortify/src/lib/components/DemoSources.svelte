<script lang="ts">
	import { useLocale } from '$lib/locale-context';
	import { messages } from '$lib/messages';
	import type { LibraryPlaylist, MusicLibrary } from '$lib/music-library';
	import TrackList from './TrackList.svelte';

	let { sources, library }: { sources: LibraryPlaylist[]; library: MusicLibrary } = $props();

	const locale = useLocale();
	const playlists = $derived(
		Promise.all(
			sources.map(async ({ id, name }) => ({
				id,
				name,
				tracks: await library.getAllPlaylistTracks(id)
			}))
		)
	);
</script>

{#await playlists}
	<p role="status">{messages[$locale].demoLoadingTracks}</p>
{:then entries}
	{#each entries as { id, name, tracks } (id)}
		<section aria-label={name}>
			<h3>{name}</h3>
			{#if tracks.length}
				<TrackList {tracks} showDate />
			{:else}
				<p>{messages[$locale].demoEmptyPlaylist}</p>
			{/if}
		</section>
	{/each}
{:catch}
	<p role="alert">{messages[$locale].demoTracksError}</p>
{/await}

<style>
	section {
		margin-block: 0.45rem 0.9rem;
	}

	h3 {
		font-weight: 700;
	}

	p {
		color: var(--discoteca-muted);
		margin-block: 0.35rem 0.7rem;
	}
</style>
