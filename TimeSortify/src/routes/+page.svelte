<script lang="ts">
    import {CLIENT_ID, REDIRECT_URI, SCOPES, generateCodeVerifier, generateCodeChallenge, getAllUserPlaylist, getAllPlaylistTracks, addTracksToLiked} from '$lib/auth/spotify';
    import {onMount} from 'svelte';
    import {setAccessToken, getUserProfile} from '$lib/auth/spotify';
    import PlaylistCard from '$lib/components/PlaylistCard.svelte';
    import nightCover from '$lib/assets/discoteca-night.jpg';
    import tapeCover from '$lib/assets/discoteca-tape.jpg';

    let isProcessing = false;
    let progress = 0;
    let progressText = '';
    let transferResult: {
        tracks: {
            trackId: string;
            addedAt: string | null;
            track: { name: string; artists?: { name: string }[] };
        }[];
        duplicates: number;
    } | null = null;
    let transferError = false;
    let restoringSession = true;
    let playlistStatus: 'loading' | 'ready' | 'error' = 'loading';
    let drawer: HTMLDialogElement;

    const dateFormat: Intl.DateTimeFormatOptions = {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC'
    };
    let forceStrictOrder = false;
    let skippedLocalTracks: {
        name: string;
        artist: string;
    }[] = [];

    let etaSeconds = 0;
    let avgStepTime = 500; // avg batch ms



    let profile: any = null;
    let userPlaylists: any[] = [];
    let selectedPlaylists = new Set<string>();
    let orderBy: 'asc' | 'desc' = 'asc';
    let duplicateStrategy: 'recent' | 'oldest' = 'recent';

    $: selectedSources = userPlaylists.filter((playlist) => selectedPlaylists.has(playlist.id));
    $: sourceTrackCount = selectedSources.length && selectedSources.every((playlist) => Number.isInteger(playlist.tracks?.total))
        ? selectedSources.reduce((total, playlist) => total + playlist.tracks.total, 0)
        : null;

    function togglePlaylist(id: string) {
        if(selectedPlaylists.has(id)) {
            selectedPlaylists.delete(id);
        } else {
            selectedPlaylists.add(id);
        }
        
        selectedPlaylists = new Set(selectedPlaylists);
    }


    async function getUserPlaylists() {
        playlistStatus = 'loading';
        try{
            const allPlaylists = await getAllUserPlaylist();

            userPlaylists = allPlaylists.filter((
                playlist: any) => playlist.owner.id === profile.id);
            console.log("User Playlists: ", userPlaylists);
            playlistStatus = 'ready';
        } catch (e) {
            console.error("Error fetching user playlists", e)
            playlistStatus = 'error';
        }
    }

    async function fetchSelectedPlaylistsTracks() {
        const playlistsIds = Array.from(selectedPlaylists);

        const allTracksPerPlaylist = [];

        for (const id of playlistsIds) {
            const tracks = await getAllPlaylistTracks(id);

            allTracksPerPlaylist.push({playlistId: id, tracks});
        }
        return allTracksPerPlaylist;
    }


    function falltenTracks(playlistData: any[]) {
	return playlistData.flatMap(p =>
		p.tracks.flatMap((item: any) => {
			const track = item.track;

			if (!track || track.is_local || !track.id) {
				if (track) {
					skippedLocalTracks.push({
						name: track.name,
						artist: track.artists?.map((a: any) => a.name).join(', ') || 'Unknown'
					});
				}
				return [];
			}

			return [{
				trackId: track.id,
				addedAt: item.added_at,
				track
			}];
		})
	);
}


    function sortTracksByDate(tracks: any[], order: 'asc' | 'desc') {
        return [...tracks].sort((a, b) => {
            const dateA = new Date(a.addedAt).getTime();
            const dateB = new Date(b.addedAt).getTime();

            return order === 'asc' ? dateA - dateB : dateB - dateA;
        });
    }

    function deduplicateTracks(
        tracks: any[],
        strategy: 'keep-first' | 'keep-last'
    ) {
        const map = new Map<string, any>();

        for (const item of tracks) {
            const id = item.trackId;

            if (!map.has(id)) {
                map.set(id, item);
            } else if (strategy === 'keep-last') {
                map.set(id, item);
            }
        }

        return Array.from(map.values());
    }

    function chunkArray<T>(array: T[], size: number): T[][] {
        const chunks = [];
        for (let i = 0; i<array.length; i += size) {
            chunks.push(array.slice(i, i+size));
        }
        return chunks;
    }

    function sleep(ms: number) {
	    return new Promise(resolve => setTimeout(resolve, ms));
    }

    

    async function addTracksStrictly(trackIds: string[]) {
        for (let i = 0; i < trackIds.length; i++) {
            const stepStart = Date.now();
            try {
                await addTracksToLiked([trackIds[i]]);
            } catch (e) {
                console.warn(`Skipped track ${trackIds[i]}`, e);
                continue;
            }
                const stepTime = Date.now() - stepStart;
		        avgStepTime = Math.round((avgStepTime + stepTime) / 2);

		        const remaining = trackIds.length - (i + 1);
		        etaSeconds = Math.ceil((remaining * avgStepTime) / 1000);

                progress = Math.round(((i + 1) / trackIds.length) * 100);
                progressText = `Enviando canción ${i + 1} de ${trackIds.length}…`;
                await sleep(500);
            }
    }


    async function addTracksFast(trackIds: string[]) {
        const batches = chunkArray(trackIds, 50);

        for (let i = 0; i < batches.length; i++) {
            const batchStart = Date.now();

            try {
                await addTracksToLiked(batches[i]);
            } catch (e) {
                console.warn('Batch failed, skipping local tracks', e);
            }

            const batchTime = Date.now() - batchStart;
            avgStepTime = Math.round((avgStepTime + batchTime) / 2);

            const remaining = batches.length - (i + 1);
            etaSeconds = Math.ceil((remaining * avgStepTime) / 1000);

            progress = Math.round(((i + 1) / batches.length) * 100);

            await sleep(300);
        }
    }


    async function onFinish() {
        try {
            isProcessing = true;
            progress = 0;
            etaSeconds = 0;
            progressText = 'Preparando las canciones…';
            skippedLocalTracks = [];
            transferResult = null;
            transferError = false;


            const playlistData = await fetchSelectedPlaylistsTracks();
            const allTracks = falltenTracks(playlistData);
            skippedLocalTracks = [...skippedLocalTracks];
            const orderedTracks = sortTracksByDate(allTracks, orderBy);
            const dedupedTracks = deduplicateTracks(orderedTracks, duplicateStrategy === 'recent' ? 'keep-last' : 'keep-first');
            console.log(dedupedTracks)
            const trackIds = dedupedTracks.map(t => t.trackId);

            progressText = forceStrictOrder
                ? 'Enviando las canciones una a una…'
                : 'Enviando a Canciones que te gustan…';

            if (forceStrictOrder) {
                await addTracksStrictly(trackIds);
            } else {
                await addTracksFast(trackIds);
            }




            console.log("Tracks added to Liked Songs:", trackIds.length);
            transferResult = {
                tracks: dedupedTracks,
                duplicates: allTracks.length - dedupedTracks.length
            };
        } catch (error) {
            console.error("Error finishing process", error);
		    transferError = true;
        } finally {
            isProcessing = false;
        }
    }

    function formatETA(seconds: number) {
        if (seconds < 60) return `${seconds}s`;
        const min = Math.floor(seconds / 60);
        const sec = seconds % 60;
        return `${min}m ${sec}s`;
    }

    

    onMount(async () => {
        const savedToken = localStorage.getItem("spotify_token");

        if (savedToken) {
            setAccessToken(savedToken);

            try {
                profile = await getUserProfile();
                console.log(profile);
            } catch (e) {
                console.error("Invalid or Expired Token", e);
                localStorage.removeItem("spotify_token");
            }
        }
        restoringSession = false;
        if (profile) {
            getUserPlaylists();
        }
    });

    

    async function login() {
        // Spotify OAuth redirect

        const verifier = await generateCodeVerifier();
        const challenge = await generateCodeChallenge(verifier);

        localStorage.setItem("verifier", verifier);

        const url = new URL("https://accounts.spotify.com/authorize");
        url.searchParams.set("client_id", CLIENT_ID);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("redirect_uri", REDIRECT_URI);
        url.searchParams.set("scope", SCOPES);
        url.searchParams.set("code_challenge_method", "S256");
        url.searchParams.set("code_challenge", challenge);

        window.location.href = url.toString();

    }

</script>

<svelte:head>
	<title>TimeSortify | Tu discoteca de Spotify</title>
	<meta
		name="description"
		content="Reúne tus playlists de Spotify, ordena sus canciones y envía una sola copia de cada una a Canciones que te gustan."
	/>
</svelte:head>

<main class="discoteca">
	<div class="catalog">
		<header class="imprint">
			<span class="discoteca-brand">TimeSortify</span>
			{#if profile}
				<span
					>{profile.display_name
						? `Colección de ${profile.display_name}`
						: 'Tu colección de Spotify'}</span
				>
			{/if}
		</header>

		{#if profile}
			<div class="opening">
				<h1>Tu discoteca.</h1>
				<p>Elige las portadas que quieras reunir en Canciones que te gustan.</p>
			</div>

			{#if playlistStatus === 'loading'}
				<p class="catalog-message" role="status">Cargando tus playlists…</p>
			{:else if playlistStatus === 'error'}
				<div class="catalog-message">
					<p role="alert">No se pudieron cargar tus playlists.</p>
					<button class="discoteca-action" type="button" on:click={getUserPlaylists}
						>Volver a cargar</button
					>
				</div>
			{:else if !userPlaylists.length}
				<p class="catalog-message">Las playlists que crees en Spotify aparecerán aquí.</p>
			{:else}
				<ul class="records" aria-label="Tus playlists">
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
					<h1>Tu discoteca.</h1>
					<p>
						Ordena por fecha las canciones de tus playlists y envía una sola copia de cada una a
						Canciones que te gustan.
					</p>
					{#if restoringSession}
						<p class="catalog-message" role="status">Comprobando la sesión…</p>
					{:else}
						<button type="button" class="discoteca-action" on:click={login}
							>Conectar con Spotify</button
						>
					{/if}
				</div>
				<div class="cover-fan" aria-hidden="true">
					<img src={nightCover} alt="" width="270" height="270" />
					<img src={tapeCover} alt="" width="270" height="270" />
				</div>
			</div>
		{/if}
	</div>

	{#if profile && playlistStatus === 'ready' && userPlaylists.length}
		<aside class="shelf" aria-label="Bandeja de selección">
			<div class="shelf-content">
				<div class="selection">
					<p aria-live="polite">
						<strong
							>{selectedPlaylists.size}
							{selectedPlaylists.size === 1 ? 'playlist' : 'playlists'}</strong
						>
						{#if sourceTrackCount !== null}<span
								>{sourceTrackCount} {sourceTrackCount === 1 ? 'pista' : 'pistas'} en origen</span
							>{/if}
					</p>
					{#if selectedSources.length}
						<ul class="remove-records" aria-label="Playlists seleccionadas">
							{#each selectedSources as playlist (playlist.id)}
								<li>
									<button
										class="remove"
										type="button"
										disabled={isProcessing}
										aria-label={'Quitar ' + playlist.name}
										title={'Quitar ' + playlist.name}
										on:click={() => togglePlaylist(playlist.id)}
									>
										{#if playlist.images?.[0]?.url}
											<img
												src={playlist.images[0].url}
												alt=""
												width="36"
												height="36"
												loading="lazy"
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
						<button
							class="clear"
							type="button"
							on:click={() => (selectedPlaylists = new Set())}
							disabled={isProcessing}>Vaciar</button
						>
					{/if}
					<button
						class="discoteca-action"
						type="button"
						on:click={() => drawer.showModal()}
						disabled={!selectedPlaylists.size && !transferResult && !transferError}
					>
						{isProcessing
							? 'Ver progreso'
							: transferResult
								? 'Envío y resultado'
								: 'Preparar envío'}
					</button>
				</div>
			</div>
		</aside>

		<dialog bind:this={drawer} aria-labelledby="drawer-title">
			<div class="drawer-body">
				<header class="drawer-head">
					<span class="discoteca-brand">TimeSortify</span>
					<form method="dialog">
						<button type="submit" class="close" aria-label="Cerrar panel de envío">×</button>
					</form>
				</header>

				<h2 id="drawer-title">Prepara el envío.</h2>
				<p class="drawer-destination">Destino · Canciones que te gustan</p>

				<fieldset class="jacket-options" disabled={isProcessing}>
					<fieldset>
						<legend>Orden por fecha de incorporación</legend>
						<label
							><input type="radio" value="asc" bind:group={orderBy} /> Más antiguas primero</label
						>
						<label
							><input type="radio" value="desc" bind:group={orderBy} /> Más recientes primero</label
						>
					</fieldset>
					<fieldset>
						<legend>Si una canción se repite, conserva</legend>
						<label
							><input type="radio" value="recent" bind:group={duplicateStrategy} /> La fecha más reciente</label
						>
						<label
							><input type="radio" value="oldest" bind:group={duplicateStrategy} /> La fecha más antigua</label
						>
					</fieldset>
					<label class="strict-rule">
						<input type="checkbox" bind:checked={forceStrictOrder} aria-describedby="strict-help" />
						<strong>Orden estricto</strong>
					</label>
					<p class="help" id="strict-help">
						Envía una canción a la vez. Tarda más y Spotify aún puede alterar el orden.
					</p>
				</fieldset>

				<div class="receipt">
					<p>
						{selectedPlaylists.size === 1
							? '1 playlist seleccionada'
							: selectedPlaylists.size
								? `${selectedPlaylists.size} playlists seleccionadas`
								: 'Selecciona al menos una playlist en la discoteca.'}
					</p>
					<button
						class="discoteca-action"
						type="button"
						on:click={onFinish}
						disabled={isProcessing || !selectedPlaylists.size}
					>
						{isProcessing ? 'Enviando…' : 'Enviar a Canciones que te gustan'}
					</button>

					{#if isProcessing || transferError || transferResult}
						<section class="transfer-status" aria-label="Estado del envío">
							{#if isProcessing}
								<p role="status"><strong>{progressText}</strong></p>
								{#if progress > 0}
									<progress max="100" value={progress} aria-label="Progreso del envío"></progress>
									<p class="progress-label">
										<span>{progress}%</span>{#if etaSeconds > 0}<span
												>{formatETA(etaSeconds)} est.</span
											>{/if}
									</p>
								{/if}
							{:else if transferError}
								<p class="send-error" role="alert">
									<strong>El envío se interrumpió.</strong><br />Vuelve a pulsar «Enviar» para
									intentarlo de nuevo.
								</p>
							{:else if transferResult}
								<p role="status">
									<strong>Envío finalizado</strong><br />
									{transferResult.tracks.length}
									{transferResult.tracks.length === 1
										? 'canción preparada'
										: 'canciones preparadas'} · {transferResult.duplicates}
									{transferResult.duplicates === 1 ? 'repetición omitida' : 'repeticiones omitidas'}
								</p>
							{/if}

							{#if skippedLocalTracks.length}
								<details>
									<summary
										>{skippedLocalTracks.length}
										{skippedLocalTracks.length === 1
											? 'archivo local omitido'
											: 'archivos locales omitidos'}</summary
									>
									<ul class="result-list">
										{#each skippedLocalTracks as track}
											<li><strong>{track.name}</strong><span>{track.artist}</span></li>
										{/each}
									</ul>
								</details>
							{/if}

							{#if transferResult?.tracks.length}
								<details>
									<summary>Ver orden de envío</summary>
									<ol class="result-list">
										{#each transferResult.tracks as { track, trackId, addedAt } (trackId)}
											<li>
												<strong>{track.name}</strong>
												{#if track.artists?.length}<span
														>{track.artists.map((artist) => artist.name).join(', ')}</span
													>{/if}
												{#if addedAt}<time datetime={addedAt}
														>{new Date(addedAt).toLocaleDateString('es-MX', dateFormat)}</time
													>{/if}
											</li>
										{/each}
									</ol>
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

	.imprint > span:last-child:not(.discoteca-brand) {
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
		padding-block: 0.75rem;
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
		min-height: 2.15rem;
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
		display: block;
		width: 100%;
		height: 0.55rem;
		margin-block: 0.55rem 0.25rem;
		accent-color: var(--discoteca-accent);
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

	.result-list {
		max-height: 16rem;
		overflow: auto;
	}

	ol.result-list {
		padding-left: 1.4rem;
		list-style-type: decimal;
	}

	.result-list li {
		padding: 0.42rem 0.2rem 0.42rem 0;
		border-bottom: 1px solid var(--discoteca-line);
		overflow-wrap: anywhere;
	}

	.result-list span,
	.result-list time {
		display: block;
		color: var(--discoteca-muted);
		font-size: 0.875rem;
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
			min-height: 3.55rem;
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
