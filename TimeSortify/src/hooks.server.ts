import type { Handle } from '@sveltejs/kit';
import { localeCookie, resolveLocale } from '$lib/locale';

export const handle: Handle = async ({ event, resolve }) => {
	const locale = resolveLocale(
		event.cookies.get(localeCookie),
		event.request.headers.get('accept-language')
	);
	event.locals.locale = locale;
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => html.replace('<html lang="es">', `<html lang="${locale}">`)
	});
	if (response.headers.get('content-type')?.includes('text/html')) {
		response.headers.append('vary', 'Accept-Language, Cookie');
	}
	return response;
};
