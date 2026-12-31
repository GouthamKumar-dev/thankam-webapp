export function toMediaUrl(url: string) {
  if (!url) return '';
  const trimmed = url.trim();
  const localAssetMatch =
    /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(\/(?:uploads|assets)\/[^?#\s]+(?:[?#].*)?)$/i.exec(
      trimmed,
    );
  const effectiveUrl = localAssetMatch ? localAssetMatch[1] : trimmed;

  if (
    effectiveUrl.startsWith('http') ||
    effectiveUrl.startsWith('blob:') ||
    effectiveUrl.startsWith('data:')
  ) {
    return effectiveUrl;
  }

  if (effectiveUrl.startsWith('/assets/')) {
    return effectiveUrl;
  }

  const apiBase = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api';
  const origin = apiBase.replace(/\/api\/?$/, '');
  return `${origin}${effectiveUrl.startsWith('/') ? effectiveUrl : `/${effectiveUrl}`}`;
}

