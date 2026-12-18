<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { base } from '$app/paths';
	import {
		clearLegacySpotifyStorage,
		createSpotifyAuthorizationUrl,
		hasSpotifySession,
		isSessionExpired,
		spotifyErrorMessage
	} from '$lib/auth/spotify';
	import type { SpotifyConfigResult } from '$lib/auth/spotify-config';
	import type { DemoLibrary } from '$lib/demo/library';
	import type { LocalizedText } from '$lib/locale';
	import type { LibraryPlaylist, LibraryProfile, PlaylistEntry } from '$lib/music-library';
	import { useLocale } from '$lib/locale-context';
	import { localized, messages } from '$lib/messages';
	import LanguageSelect from '$lib/components/LanguageSelect.svelte';
	import PlaylistCard from '$lib/components/PlaylistCard.svelte';
	import TrackList from '$lib/components/TrackList.svelte';
	import DemoSources from '$lib/components/DemoSources.svelte';
	import nightCover from '$lib/assets/discoteca-night.jpg';
	import tapeCover from '$lib/assets/discoteca-tape.jpg';
	import { spotifyLibrary } from '$lib/spotify-api';
	import {
		prepareTransfer,
		sendPreparedTracks,
		type DuplicateStrategy,
		type Order
	} from '$lib/transfer';
	export let spotify: SpotifyConfigResult | undefined = undefined;
	export let demo: DemoLibrary | undefined = undefined;

	const library = demo ?? spotifyLibrary;
	const scope = new AbortController();
	const locale = useLocale();
	$: t = messages[$locale];

	type Transfer = ReturnType<typeof prepareTransfer> & {
		strict: boolean;
		confirmed: number;
		pending: ReturnType<typeof prepareTransfer>['tracks'];
	};

	let isProcessing = false;
	let progress = 0;
	let progressText: LocalizedText | null = null;
	let etaSeconds = 0;
	let transferResult: Transfer | null = null;
	let transferError: LocalizedText | null = null;
	let restoringSession = true;
	let retrySession = false;
	let loginPending = false;
	let connectionError: LocalizedText | null = null;
	let playlistStatus: 'loading' | 'ready' | 'error' = 'loading';
	let playlistError: LocalizedText | null = null;
	let needsLogin = false;
	let drawer: HTMLDialogElement;
	let drawerOpen = false;
	let sendButton: HTMLButtonElement;
	let playlistList: HTMLUListElement;

	let demoLiked: PlaylistEntry[] = [];
	let demoPreviewOpen = false;
	let demoReset = false;
	let forceStrictOrder = false;
	let profile: LibraryProfile | null = null;
	let userPlaylists: LibraryPlaylist[] = [];
	let selectedPlaylists = new Set<string>();
	let orderBy: Order = 'asc';
	let duplicateStrategy: DuplicateStrategy = 'recent';

	$: selectedSources = userPlaylists.filter((playlist) => selectedPlaylists.has(playlist.id));
	$: sourceTrackCount =
		selectedSources.length && selectedSources.every((playlist) => playlist.trackCount !== undefined)
			? selectedSources.reduce((total, playlist) => total + (playlist.trackCount ?? 0), 0)
			: null;

	$: pendingCount = transferResult?.pending.length ?? 0;
	$: shelfStatus = isProcessing
		? t.inProgress
		: transferError || pendingCount
			? t.incomplete
			: transferResult
				? transferResult.tracks.length
					? t.completed
					: t.noSongs
				: '';

	function openDrawer() {
		drawer.showModal();
		drawerOpen = true;
	}

	async function prepareAnotherTransfer() {
		transferResult = null;
		transferError = null;
		await tick();
		if (sendButton.disabled) drawer.querySelector<HTMLButtonElement>('.close')?.focus();
		else sendButton.focus();
	}

	function clearSelection() {
		selectedPlaylists = new Set();
		playlistList.querySelector('button')?.focus();
	}

	function togglePlaylist(id: string) {
		if (isProcessing) return;
		const next = new Set(selectedPlaylists);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		selectedPlaylists = next;
	}

	async function loadPlaylists() {
		if (!profile || scope.signal.aborted) return;
		playlistStatus = 'loading';
		playlistError = null;
		try {
			const playlists = await library.getAllUserPlaylists();
			const seen = new Set<string>();
			userPlaylists = playlists.filter(({ id, ownerId }) => {
				if (ownerId !== profile?.id || seen.has(id)) return false;
				seen.add(id);
				return true;
			});
			playlistStatus = 'ready';
		} catch (error) {
			needsLogin = isSessionExpired(error);
			playlistError = spotifyErrorMessage(error, localized('playlistError'));
			playlistStatus = 'error';
		}
	}

	async function restoreSession() {
		restoringSession = true;
		connectionError = null;
		retrySession = false;
		try {
			clearLegacySpotifyStorage();
			const config = spotify?.config;
			if (!config || !hasSpotifySession(config.clientId)) return;
			retrySession = true;
			await loadCatalog();
		} catch (error) {
			retrySession = retrySession && !isSessionExpired(error);
			connectionError = spotifyErrorMessage(error, localized('sessionError'));
		} finally {
			restoringSession = false;
		}
	}

	async function loadCatalog() {
		profile = await library.getUserProfile();
		await loadPlaylists();
	}

	onMount(() => {
		if (demo) void loadCatalog();
		else void restoreSession();
		return () => scope.abort();
	});

	function resetDemo() {
		if (!demo || isProcessing) return;
		demo.reset();
		demoLiked = demo.getLikedTracks();
		demoPreviewOpen = false;
		selectedPlaylists = new Set();
		orderBy = 'asc';
		duplicateStrategy = 'recent';
		forceStrictOrder = false;
		transferResult = null;
		transferError = null;
		demoReset = true;
	}

	async function login() {
		const config = spotify?.config;
		if (loginPending || !config) return;
		loginPending = true;
		connectionError = null;
		try {
			const authorization = await createSpotifyAuthorizationUrl(config, window.location.origin);
			window.location.assign(authorization.href);
		} catch (error) {
			connectionError = spotifyErrorMessage(error, localized('loginError'));
			loginPending = false;
		}
	}

	async function transfer(retry = false) {
		if (isProcessing || needsLogin || (!retry && pendingCount)) return;
		const previous = retry ? transferResult : null;
		const playlistIds = [...selectedPlaylists];
		if (retry ? !previous?.pending.length : !playlistIds.length) return;

		isProcessing = true;
		demoReset = false;
		progress = 0;
		etaSeconds = 0;
		progressText = localized('progressPreparing');
		transferError = null;
		transferResult = previous;

		try {
			let run = previous;
			if (!run) {
				const entries: PlaylistEntry[] = [];
				for (const id of playlistIds) {
					scope.signal.throwIfAborted();
					for (const entry of await library.getAllPlaylistTracks(id)) entries.push(entry);
				}
				const plan = prepareTransfer(entries, orderBy, duplicateStrategy);
				run = { ...plan, strict: forceStrictOrder, confirmed: 0, pending: plan.tracks };
			}

			progressText = localized(
				run.strict ? 'progressStrict' : demo ? 'demoProgress' : 'progressBatch'
			);
			const result = await sendPreparedTracks(
				run.pending,
				run.strict,
				(ids) => {
					scope.signal.throwIfAborted();
					return library.addTracksToLiked(ids);
				},
				({ attempted, total, eta }) => {
					progress = Math.round((attempted / total) * 100);
					etaSeconds = eta;
					if (run.strict)
						progressText = {
							es: messages.es.processed(attempted, total),
							en: messages.en.processed(attempted, total)
						};
				}
			);
			transferResult = {
				...run,
				confirmed: run.confirmed + result.confirmed,
				pending: result.pending
			};
			if (result.interruption) {
				needsLogin = isSessionExpired(result.interruption);
				transferError = spotifyErrorMessage(result.interruption, localized('interruption'));
			}
		} catch (error) {
			needsLogin = isSessionExpired(error);
			transferError = spotifyErrorMessage(error, localized('transferError'));
		} finally {
			if (demo) demoLiked = demo.getLikedTracks();
			isProcessing = false;
			await tick();
			if (
				drawerOpen &&
				document.activeElement === sendButton &&
				sendButton.getBoundingClientRect().bottom + 6 > drawer.getBoundingClientRect().bottom
			) {
				sendButton.scrollIntoView({ block: 'nearest' });
			}
		}
	}

	function formatETA(seconds: number) {
		const minutes = Math.floor(seconds / 60);
		return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
	}
</script>

<svelte:head>
	<title>{demo ? t.demoTitle : t.pageTitle}</title>
	<meta name="description" content={t.pageDescription} />
</svelte:head>

<main class="discoteca">
	<div class="catalog">
		<header class="imprint">
			<span class="discoteca-brand">TimeSortify</span>
			{#if profile}
				<span class="profile-name"
					>{profile.display_name ? t.collection(profile.display_name) : t.spotifyCollection}</span
				>
			{/if}
			<LanguageSelect />
		</header>

		{#if profile || demo}
			<div class="opening" class:demo-opening={demo}>
				<h1>{t.libraryTitle}</h1>
				<p>{demo ? t.demoIntro : t.libraryIntro}</p>
			</div>

			{#if demo}
				<section class="demo-session" aria-label={t.demoMode}>
					<div class="demo-bar">
						<span class="demo-label">{t.demoMode}</span>
						<div class="demo-actions">
							<button class="clear" type="button" disabled={isProcessing} on:click={resetDemo}
								>{t.demoReset}</button
							>
							{#if isProcessing}
								<button class="clear" type="button" disabled>{t.demoExit}</button>
							{:else}
								<a class="clear" href={`${base}/`}>{t.demoExit}</a>
							{/if}
						</div>
					</div>
					<span class="sr-only" role="status">{demoReset ? t.demoResetDone : ''}</span>
					<details class="demo-liked">
						<summary>{t.demoLiked(demoLiked.length)}</summary>
						{#if demoLiked.length}
							<TrackList tracks={demoLiked} ordered />
						{:else}
							<p>{t.demoEmptyLiked}</p>
						{/if}
					</details>
				</section>
			{/if}

			{#if connectionError}<p class="catalog-message" role="alert">
					{connectionError[$locale]}
				</p>{/if}
			{#if playlistStatus === 'loading'}
				<p class="catalog-message" role="status">{t.loadingPlaylists}</p>
			{:else if playlistStatus === 'error'}
				<div class="catalog-message">
					<p role="alert">{playlistError?.[$locale]}</p>
					<button
						class="discoteca-action"
						type="button"
						disabled={loginPending}
						on:click={needsLogin ? login : loadPlaylists}
						>{needsLogin ? t.connect : t.reloadPlaylists}</button
					>
				</div>
			{:else if !userPlaylists.length}
				<p class="catalog-message">{t.emptyCatalog}</p>
			{:else}
				<ul class="records" aria-label={t.playlists} bind:this={playlistList}>
					{#each userPlaylists as playlist (playlist.id)}
						<li>
							<PlaylistCard
								{playlist}
								selected={selectedPlaylists.has(playlist.id)}
								disabled={isProcessing}
								on:click={() => togglePlaylist(playlist.id)}
							/>
						</li>
					{/each}
				</ul>
			{/if}
		{:else}
			<div class="record-welcome">
				<div>
					<h1>{t.libraryTitle}</h1>
					<p>{t.guestIntro}</p>
					{#if spotify?.error}
						<p class="catalog-message" role="alert">{t[spotify.error]}</p>
					{:else if connectionError}<p class="catalog-message" role="alert">
							{connectionError[$locale]}
						</p>{/if}
					{#if restoringSession && !spotify?.error}
						<p class="catalog-message" role="status">{t.checkingSession}</p>
					{/if}
					<div class="welcome-actions">
						<button
							type="button"
							class="discoteca-action"
							disabled={loginPending || restoringSession || !spotify?.config}
							on:click={retrySession ? restoreSession : login}
							>{retrySession ? t.retrySession : t.connect}</button
						>
						<a
							class="discoteca-action demo-link"
							href={`${base}/demo${import.meta.env.VITE_PAGES_BUILD === 'true' ? '/' : ''}`}
							data-sveltekit-preload-data="off">{t.demoTry}</a
						>
					</div>
				</div>
				<div class="cover-fan" aria-hidden="true">
					<img src={nightCover} alt="" width="270" height="270" />
					<img src={tapeCover} alt="" width="270" height="270" />
				</div>
			</div>
		{/if}
	</div>

	{#if profile && playlistStatus === 'ready' && userPlaylists.length}
		<aside class="shelf" aria-label={t.selectionTray}>
			<div class="shelf-content">
				<div class="selection">
					<p aria-live="polite">
						<strong>{t.selectionCount(selectedPlaylists.size)}</strong>
						{#if shelfStatus && !drawerOpen}<span>{shelfStatus}</span>
						{:else if sourceTrackCount !== null}<span>{t.sourceCount(sourceTrackCount)}</span>{/if}
					</p>
					{#if selectedSources.length}
						<ul class="remove-records" aria-label={t.pickedPlaylists}>
							{#each selectedSources as playlist (playlist.id)}
								<li>
									<button
										class="remove"
										type="button"
										disabled={isProcessing}
										aria-label={t.remove(playlist.name)}
										title={t.remove(playlist.name)}
										on:click={() => togglePlaylist(playlist.id)}
									>
										{#if playlist.coverUrl}
											<img
												src={playlist.coverUrl}
												alt=""
												width="36"
												height="36"
												loading="lazy"
												referrerpolicy="no-referrer"
												on:error={(event) => event.currentTarget.setAttribute('hidden', '')}
											/>
										{/if}
										<span aria-hidden="true">×</span>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
				<div class="shelf-actions">
					{#if selectedPlaylists.size > 1}
						<button class="clear" type="button" on:click={clearSelection} disabled={isProcessing}
							>{t.clear}</button
						>
					{/if}
					<button
						class="discoteca-action"
						type="button"
						on:click={openDrawer}
						aria-haspopup="dialog"
						disabled={!selectedPlaylists.size && !transferResult && !transferError}
					>
						{isProcessing
							? t.viewProgress
							: transferResult || transferError
								? t.viewResult
								: t.prepare}
					</button>
				</div>
			</div>
		</aside>

		<dialog bind:this={drawer} aria-labelledby="drawer-title" on:close={() => (drawerOpen = false)}>
			<div class="drawer-body">
				<header class="drawer-head">
					<span class="discoteca-brand">TimeSortify</span>
					<form method="dialog">
						<button type="submit" class="close" aria-label={t.closePanel}>×</button>
					</form>
				</header>

				<h2 id="drawer-title">{t.panelTitle}</h2>
				<p class="drawer-destination">{demo ? t.demoDestination : t.destination}</p>

				{#if demo && selectedSources.length}
					<details class="demo-sources" bind:open={demoPreviewOpen}>
						<summary>{t.demoViewTracks}</summary>
						{#if demoPreviewOpen && drawerOpen}
							<DemoSources sources={selectedSources} {library} />
						{/if}
					</details>
				{/if}

				<fieldset class="jacket-options" disabled={isProcessing}>
					<fieldset>
						<legend>{t.dateOrder}</legend>
						<label><input type="radio" value="asc" bind:group={orderBy} /> {t.oldestFirst}</label>
						<label><input type="radio" value="desc" bind:group={orderBy} /> {t.newestFirst}</label>
					</fieldset>
					<fieldset>
						<legend>{t.duplicateChoice}</legend>
						<label
							><input type="radio" value="recent" bind:group={duplicateStrategy} />
							{t.newestDate}</label
						>
						<label
							><input type="radio" value="oldest" bind:group={duplicateStrategy} />
							{t.oldestDate}</label
						>
					</fieldset>
					<label class="strict-rule">
						<input type="checkbox" bind:checked={forceStrictOrder} aria-describedby="strict-help" />
						<strong>{t.strictOrder}</strong>
					</label>
					<p class="help" id="strict-help">{demo ? t.demoStrictHelp : t.strictHelp}</p>
				</fieldset>

				<div class="receipt">
					<p>
						{selectedPlaylists.size ? t.selectedCount(selectedPlaylists.size) : t.selectionPrompt}
					</p>
					{#if transferError && !isProcessing}
						<p class="send-error" role="alert"><strong>{transferError[$locale]}</strong></p>
					{/if}
					<button
						class="discoteca-action"
						type="button"
						bind:this={sendButton}
						on:click={() => transfer(pendingCount > 0)}
						aria-disabled={isProcessing}
						disabled={needsLogin || (!selectedPlaylists.size && !pendingCount)}
					>
						{isProcessing ? t.sending : pendingCount ? t.retryPending : demo ? t.demoSend : t.send}
					</button>

					{#if isProcessing || transferError || transferResult}
						<section class="transfer-status" aria-label={t.transferStatus}>
							{#if isProcessing}
								<p role="status"><strong>{progressText?.[$locale]}</strong></p>
								<progress max="100" value={progress || undefined} aria-label={t.transferProgress}
								></progress>
								{#if progress > 0}
									<p class="progress-label">
										<span>{progress}%</span>{#if etaSeconds > 0}<span
												>{formatETA(etaSeconds)} est.</span
											>{/if}
									</p>
								{/if}
							{:else}
								{#if transferResult}
									{@const pending = transferResult.pending.length}
									<p role="status">
										<strong
											>{pending
												? t.incomplete
												: transferResult.tracks.length
													? t.completed
													: t.noSendableSongs}</strong
										><br />
										{t.confirmed(transferResult.confirmed)} · {t.pending(pending)} · {t.duplicates(
											transferResult.duplicates
										)}
									</p>
								{/if}
								{#if needsLogin}
									<button
										class="discoteca-action"
										type="button"
										disabled={loginPending}
										on:click={login}>{t.connect}</button
									>
									{#if connectionError}<p class="send-error" role="alert">
											{connectionError[$locale]}
										</p>{/if}
								{:else if transferResult?.pending.length}
									<button class="clear" type="button" on:click={prepareAnotherTransfer}
										>{t.prepareAnother}</button
									>
								{/if}
							{/if}

							{#if transferResult?.unavailable}
								<p>
									{t.unavailable(transferResult.unavailable)}
								</p>
							{/if}
							{#if transferResult?.local.length}
								<details>
									<summary>{t.local(transferResult.local.length)}</summary>
									<TrackList tracks={transferResult.local} />
								</details>
							{/if}

							{#if transferResult?.tracks.length}
								<details>
									<summary>{t.viewOrder}</summary>
									<TrackList tracks={transferResult.tracks} ordered showDate />
								</details>
							{/if}
						</section>
					{/if}
				</div>
			</div>
		</dialog>
	{/if}
</main>

<style>
	.discoteca {
		display: flex;
		min-height: 100svh;
		flex-direction: column;
		justify-content: space-between;
	}

	.catalog,
	.shelf-content {
		width: min(100%, 85rem);
		margin-inline: auto;
		padding-inline: clamp(1rem, 5.2vw, 4rem);
	}

	.catalog {
		padding-bottom: clamp(2rem, 7vw, 5rem);
	}

	.imprint {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		min-height: 4.35rem;
		border-bottom: 1px solid var(--discoteca-line);
		font-size: 0.9rem;
		font-weight: 600;
	}

	.profile-name {
		margin-inline-start: auto;
		overflow-wrap: anywhere;
		text-align: right;
	}

	.opening {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		justify-content: space-between;
		gap: 0.55rem 1.6rem;
		padding: clamp(2rem, 8vw, 5.4rem) 0 clamp(1.8rem, 4.5vw, 3.8rem);
	}

	h1,
	h2 {
		font-weight: 700;
		letter-spacing: -0.05em;
	}

	h1 {
		font-size: clamp(3.15rem, 10.6vw, 10rem);
		line-height: 0.9;
		overflow-wrap: anywhere;
		min-width: 0;
	}

	.opening p,
	.record-welcome p {
		max-width: 38ch;
		font-size: clamp(1rem, 2vw, 1.25rem);
		line-height: 1.24;
	}

	.opening p {
		max-width: 30ch;
		padding-left: 0.75rem;
		border-left: 2px solid var(--discoteca-accent);
		color: var(--discoteca-muted);
	}

	@media (min-width: 39.01rem) {
		.demo-opening {
			padding-block: clamp(1.9rem, 5vw, 3.6rem) clamp(1.3rem, 2.5vw, 2.2rem);
		}
	}

	.records {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		align-items: start;
		gap: clamp(1.15rem, 3vw, 2.1rem) clamp(0.7rem, 1.55vw, 1.25rem);
	}

	.catalog-message {
		color: var(--discoteca-muted);
	}

	.catalog-message button {
		margin-top: 0.7rem;
	}

	.shelf {
		--discoteca-focus: var(--discoteca-selection);
		position: sticky;
		z-index: 2;
		bottom: 0;
		background: var(--discoteca-ink);
		color: var(--discoteca-paper);
		box-shadow: 0 -5px 0 var(--discoteca-selection);
	}

	.shelf-content,
	.selection,
	.shelf-actions {
		display: flex;
		align-items: center;
	}

	.shelf-content {
		justify-content: space-between;
		gap: 0.55rem 1rem;
		min-height: 6.2rem;
		padding-block: 0.75rem max(0.75rem, env(safe-area-inset-bottom));
	}

	.selection,
	.shelf-actions {
		gap: clamp(0.45rem, 2.25vw, 1.4rem);
	}

	.selection {
		min-width: 0;
	}

	.selection p {
		display: grid;
		line-height: 1.22;
		white-space: nowrap;
	}

	.selection strong {
		font-size: clamp(1.08rem, 2.4vw, 1.65rem);
		line-height: 1.15;
		letter-spacing: -0.035em;
	}

	.selection p span {
		margin-top: 0.15rem;
		font-size: 0.85rem;
		color: var(--discoteca-selection);
	}

	.remove-records {
		display: flex;
		gap: 0.4rem;
		max-width: min(36vw, 27rem);
		overflow-x: auto;
		padding: 0.4rem;
	}

	.remove {
		position: relative;
		display: grid;
		width: 2.5rem;
		height: 2.5rem;
		place-items: center;
		padding: 0.12rem;
		border: 1px solid #897eaa;
		background: radial-gradient(
			circle,
			var(--discoteca-ink) 0 8%,
			#897eaa 10% 28%,
			transparent 30%
		);
	}

	.remove:hover:enabled {
		border-color: var(--discoteca-selection);
	}

	.remove img {
		width: 2rem;
		height: 2rem;
		object-fit: cover;
	}

	.remove span {
		position: absolute;
		right: 0;
		bottom: 0;
		padding-inline: 0.12rem;
		background: var(--discoteca-selection);
		color: var(--discoteca-ink);
		font-weight: 700;
		line-height: 1;
	}

	.clear {
		min-height: 2.75rem;
		padding: 0.4rem 0.2rem;
		font-weight: 700;
		text-decoration: underline;
		text-underline-offset: 0.22rem;
	}

	.clear:disabled {
		opacity: 0.6;
	}

	.shelf .discoteca-action:enabled {
		border-color: var(--discoteca-selection);
	}

	dialog {
		position: fixed;
		inset: 0 0 0 auto;
		width: min(100%, 31rem);
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		overflow: auto;
		overscroll-behavior: contain;
		scroll-padding-block-start: 5rem;
		scroll-padding-block-end: 0.75rem;
		background: var(--discoteca-paper);
		color: var(--discoteca-ink);
	}

	dialog::backdrop {
		background: #211b3994;
	}

	@media (prefers-reduced-motion: no-preference) {
		dialog[open] {
			animation: reveal 200ms ease-out;
		}
	}

	@keyframes reveal {
		from {
			transform: translateX(1.35rem);
			opacity: 0.55;
		}
		to {
			transform: none;
			opacity: 1;
		}
	}

	.drawer-body {
		padding: 1rem clamp(1rem, 4vw, 2.1rem) 2.4rem;
	}

	.drawer-head {
		position: sticky;
		top: 0;
		z-index: 1;
		padding-top: 0.4rem;
		background: var(--discoteca-paper);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding-bottom: 0.6rem;
		border-bottom: 1px solid var(--discoteca-line);
	}

	.close {
		display: grid;
		width: 2.8rem;
		height: 2.8rem;
		place-items: center;
		border: 1px solid var(--discoteca-accent);
		font-size: 1.75rem;
		line-height: 1;
	}

	.close:hover {
		background: var(--discoteca-selection);
	}

	h2 {
		margin-top: 1.25rem;
		font-size: clamp(2.8rem, 8vw, 4.25rem);
		line-height: 0.98;
	}

	.drawer-destination,
	.help,
	.receipt > p {
		color: var(--discoteca-muted);
	}

	.drawer-destination {
		margin-top: 0.35rem;
	}

	.jacket-options,
	.receipt {
		margin-top: 1.1rem;
		border-top: 2px dashed var(--discoteca-line);
	}

	.jacket-options fieldset {
		margin-top: 0.75rem;
	}

	.jacket-options legend {
		margin-bottom: 0.24rem;
		font-weight: 700;
	}

	.jacket-options label {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		min-height: 2.75rem;
	}

	.jacket-options input {
		width: 1.06rem;
		height: 1.06rem;
		flex: none;
	}

	.strict-rule {
		margin-top: 0.85rem;
	}

	.help {
		margin-left: 1.6rem;
		font-size: 0.875rem;
	}

	.receipt {
		padding-top: 0.7rem;
	}

	.receipt > p {
		margin-bottom: 0.5rem;
	}

	.receipt .discoteca-action {
		width: 100%;
	}

	.transfer-status {
		margin-top: 0.85rem;
		padding-top: 0.85rem;
		border-top: 1px solid var(--discoteca-line);
		font-size: 0.94rem;
	}

	progress {
		appearance: none;
		display: block;
		width: 100%;
		height: 0.5rem;
		margin-block: 0.7rem 0.35rem;
		overflow: hidden;
		border: 0;
		border-radius: 999px;
		background: var(--discoteca-selection);
	}

	progress::-webkit-progress-bar {
		background: transparent;
	}

	progress::-webkit-progress-value {
		border-radius: inherit;
		background: var(--discoteca-accent);
	}

	progress::-moz-progress-bar {
		border-radius: inherit;
		background: var(--discoteca-accent);
	}

	progress:indeterminate {
		background: repeating-linear-gradient(
			135deg,
			var(--discoteca-selection) 0 0.4rem,
			var(--discoteca-line) 0.4rem 0.8rem
		);
	}

	progress:indeterminate::-webkit-progress-value {
		background: transparent;
	}

	progress:indeterminate::-moz-progress-bar {
		background: transparent;
	}

	.progress-label {
		display: flex;
		justify-content: space-between;
		color: var(--discoteca-muted);
		font-variant-numeric: tabular-nums;
	}

	.send-error strong {
		color: var(--discoteca-error);
	}

	details {
		margin-top: 0.45rem;
	}

	summary {
		padding-block: 0.25rem;
		font-weight: 650;
	}

	.demo-session {
		margin-bottom: 1.55rem;
		border-block: 1px solid var(--discoteca-line);
	}

	.demo-bar,
	.demo-actions,
	.welcome-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
	}

	.demo-bar {
		justify-content: space-between;
		gap: 0.2rem 1rem;
	}

	.demo-label {
		background: var(--discoteca-selection);
		color: var(--discoteca-accent-hover);
		padding: 0.13rem 0.48rem;
		font-size: 0.88rem;
		font-weight: 700;
	}

	.demo-actions {
		gap: 0 0.9rem;
	}

	.demo-actions a {
		display: inline-flex;
		align-items: center;
	}

	.demo-liked {
		margin-top: 0;
		padding-block: 0.38rem;
		border-top: 1px solid var(--discoteca-line);
	}

	.demo-liked summary,
	.demo-sources summary {
		display: list-item;
		min-height: 2.75rem;
		align-content: center;
	}

	.demo-liked p {
		color: var(--discoteca-muted);
		padding-block: 0.3rem 0.6rem;
	}

	.demo-sources {
		border-bottom: 1px solid var(--discoteca-line);
	}

	.welcome-actions {
		gap: 0.55rem 0.7rem;
	}

	.demo-link {
		display: inline-flex;
		align-items: center;
		background: transparent;
		color: var(--discoteca-accent);
	}

	.demo-link:hover {
		background: var(--discoteca-selection);
	}

	.record-welcome {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 31%);
		align-items: center;
		gap: 2.1rem;
		min-height: 29rem;
		padding-block: 2rem;
	}

	.record-welcome p {
		margin-block: 1rem;
	}

	.record-welcome h1 {
		font-size: clamp(2.9rem, 8.9vw, 8.2rem);
	}

	.cover-fan {
		display: grid;
		place-items: center;
		margin-inline: 1rem;
	}

	.cover-fan img {
		grid-area: 1 / 1;
		border: 3px solid var(--discoteca-ink);
		transform: rotate(-7deg) translateX(-0.75rem);
	}

	.cover-fan img + img {
		transform: rotate(8deg) translateX(0.75rem);
	}

	@media (max-width: 62rem) {
		.records {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}

	@media (max-width: 39rem) {
		.imprint {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			min-height: 3.55rem;
			padding-block: 0.4rem;
		}
		.profile-name {
			grid-column: 1 / -1;
			grid-row: 2;
			margin-inline-start: 0;
			text-align: start;
		}
		.records {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.opening {
			padding-block: 1.6rem 1.8rem;
		}
		.shelf-content {
			min-height: 4.8rem;
		}
		.shelf .discoteca-action {
			padding-inline: 0.6rem;
			font-size: 0.94rem;
		}
		.remove-records {
			display: none;
		}
		.record-welcome {
			grid-template-columns: minmax(0, 1fr);
			gap: 1.5rem;
		}
		.cover-fan {
			width: min(100% - 2rem, 13rem);
			justify-self: center;
		}
	}

	@media (max-width: 24rem) {
		.opening h1 {
			font-size: clamp(2.8rem, 13vw, 3.15rem);
		}
		.imprint {
			font-size: 0.76rem;
		}
		.shelf-content {
			flex-wrap: wrap;
		}
		.shelf-actions {
			margin-left: auto;
		}
	}
</style>
