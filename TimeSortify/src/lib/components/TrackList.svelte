<script lang="ts">
	import { useLocale } from '$lib/locale-context';
	import { messages } from '$lib/messages';
	import type { PlaylistEntry } from '$lib/music-library';

	let {
		tracks,
		ordered = false,
		showDate = false
	}: { tracks: PlaylistEntry[]; ordered?: boolean; showDate?: boolean } = $props();

	const locale = useLocale();
	const dateFormat = $derived(
		new Intl.DateTimeFormat($locale, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		})
	);

	function duration(milliseconds: number) {
		const seconds = Math.floor(milliseconds / 1000);
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	}
</script>

<svelte:element this={ordered ? 'ol' : 'ul'} class="track-list" class:ordered>
	{#each tracks as track}
		<li>
			<strong>{track.name || messages[$locale].unknownTrack}</strong>
			{#if track.artists.length}<span>{track.artists.join(', ')}</span>{/if}
			{#if track.album && track.durationMs !== undefined}
				<span>{track.album} · {duration(track.durationMs)}</span>
			{/if}
			{#if showDate && track.addedAt}
				<time datetime={track.addedAt}>{dateFormat.format(new Date(track.addedAt))}</time>
			{/if}
		</li>
	{/each}
</svelte:element>

<style>
	.track-list {
		max-height: 16rem;
		overflow: auto;
	}

	.ordered {
		padding-left: 1.4rem;
		list-style-type: decimal;
	}

	li {
		padding: 0.42rem 0.2rem 0.42rem 0;
		border-bottom: 1px solid var(--discoteca-line);
		overflow-wrap: anywhere;
	}

	span,
	time {
		display: block;
		color: var(--discoteca-muted);
		font-size: 0.875rem;
	}
</style>
