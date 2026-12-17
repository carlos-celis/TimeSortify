<script lang="ts">
    import {onMount} from 'svelte';
    import { setAccessToken } from "$lib/auth/spotify";
    import {exchangeCodeForToken} from "$lib/auth/spotify";

    onMount(async () => {
        const urlParams = new URLSearchParams(window.location.search);
        const code = urlParams.get("code");
        const verifier = localStorage.getItem("verifier");

        if (!code || !verifier) {
            console.error("Missing code or verifier");
            return;
        }

        const token = await exchangeCodeForToken(code, verifier);

        setAccessToken(token.access_token);

        localStorage.setItem("spotify_token", token.access_token);

        window.location.replace("/");
    });
</script>

<svelte:head>
	<title>Conectando con Spotify | TimeSortify</title>
</svelte:head>

<main class="callback">
	<span class="discoteca-brand">TimeSortify</span>
	<h1>Conectando con Spotify.</h1>
	<p role="status">Abriendo tu discoteca.</p>
</main>

<style>
	.callback {
		width: min(100%, 85rem);
		margin-inline: auto;
		padding: clamp(1.5rem, 6vw, 5rem);
	}
	h1 {
		max-width: 15ch;
		margin-top: 1.75rem;
		font-size: clamp(2.45rem, 7vw, 6rem);
		font-weight: 700;
		letter-spacing: -0.055em;
		line-height: 0.97;
	}
	p {
		margin-top: 1rem;
		border-left: 2px solid var(--discoteca-accent);
		padding-left: 0.75rem;
		color: var(--discoteca-muted);
	}
</style>
