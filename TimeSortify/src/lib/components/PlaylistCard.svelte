<script lang="ts">
	import type { LibraryPlaylist } from '$lib/music-library';
	import { useLocale } from '$lib/locale-context';
	import { messages } from '$lib/messages';

	const locale = useLocale();

	export let playlist: LibraryPlaylist;
	export let selected = false;
	export let disabled = false;

	let failedCover: string | undefined;
	$: cover = playlist.coverUrl;
</script>

<button type="button" class="sleeve" aria-pressed={selected} {disabled} on:click>
	<span class="picture">
		{#if cover && cover !== failedCover}
			<img
				src={cover}
				alt=""
				width="440"
				height="440"
				loading="lazy"
				referrerpolicy="no-referrer"
				on:error={() => (failedCover = cover)}
			/>
		{:else}
			<span class="cover-fallback" aria-hidden="true"></span>
		{/if}
		<span class="sticker" aria-hidden="true">{selected ? '✓' : '+'}</span>
	</span>
	<strong>{playlist.name}</strong>
	{#if playlist.trackCount !== undefined}
		<span class="sleeve-tracks">{messages[$locale].trackCount(playlist.trackCount)}</span>
	{/if}
</button>

<style>
	.sleeve {
		display: block;
		width: 100%;
		text-align: left;
		scroll-margin-bottom: 8rem;
	}
	.picture {
		position: relative;
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		overflow: hidden;
		margin-bottom: 0.68rem;
		background: var(--discoteca-selection);
		box-shadow: 0 6px 0 var(--discoteca-selection);
		transition:
			transform 180ms ease,
			box-shadow 180ms ease;
	}
	.sleeve[aria-pressed='true'] .picture {
		box-shadow:
			0 0 0 3px var(--discoteca-accent),
			0 7px 0 3px var(--discoteca-accent);
		transform: translateY(-4px);
	}
	.sleeve:hover:enabled .picture {
		transform: translateY(-6px);
	}
	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.cover-fallback {
		width: 58%;
		aspect-ratio: 1;
		border: 2px solid #b9a9ee;
		border-radius: 50%;
		background: radial-gradient(
			circle,
			var(--discoteca-selection) 0 6%,
			#c4b4f1 7% 19%,
			transparent 20% 25%,
			#c4b4f1 26% 28%,
			transparent 29% 36%,
			#c4b4f1 37% 39%,
			transparent 40%
		);
	}
	.sticker {
		position: absolute;
		right: 0.35rem;
		bottom: 0.35rem;
		display: grid;
		place-items: center;
		width: 1.8rem;
		height: 1.8rem;
		border-radius: 50%;
		background: var(--discoteca-paper);
		color: var(--discoteca-accent);
		box-shadow: 0 1px 3px #211b3940;
		font-size: 1.25rem;
		font-weight: 700;
		line-height: 1;
	}
	.sleeve[aria-pressed='true'] .sticker {
		background: var(--discoteca-accent);
		color: var(--discoteca-paper);
	}
	strong {
		display: block;
		overflow-wrap: anywhere;
		font-size: clamp(0.98rem, 1.65vw, 1.22rem);
		line-height: 1.1;
		letter-spacing: -0.018em;
	}
	.sleeve-tracks {
		color: var(--discoteca-muted);
		font-size: 0.89rem;
	}
</style>
