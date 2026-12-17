export type Locale = 'es' | 'en';
export type LocalizedText = Record<Locale, string>;
export const localeCookie = 'timesortify_locale';

export function isLocale(value: string | undefined): value is Locale {
	return value === 'es' || value === 'en';
}

export function resolveLocale(
	preference: string | undefined,
	acceptLanguage: string | null
): Locale {
	if (isLocale(preference)) return preference;

	const candidates = (acceptLanguage ?? '').split(',').map((item) => {
		const [tag, ...parameters] = item.trim().toLowerCase().split(';');
		const quality = parameters
			.map((parameter) => parameter.trim())
			.find((parameter) => parameter.startsWith('q='));
		return { language: tag.split('-')[0], quality: quality ? Number(quality.slice(2)) : 1 };
	});
	candidates.sort((a, b) => b.quality - a.quality);
	for (const { language, quality } of candidates) {
		if (quality > 0 && quality <= 1 && isLocale(language)) return language;
	}
	return 'es';
}
