import type { LayoutServerLoad } from './$types';

// The static host serves directory indexes for all three application routes.
export const prerender = import.meta.env.VITE_PAGES_BUILD === 'true';
export const trailingSlash = import.meta.env.VITE_PAGES_BUILD === 'true' ? 'always' : 'never';

export const load: LayoutServerLoad = ({ locals }) => ({ locale: locals.locale });
