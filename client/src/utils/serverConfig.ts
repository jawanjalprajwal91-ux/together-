const SERVER_URL_KEY = 'together_server_url';
const NATIVE_TOKEN_KEY = 'together_native_token';
const BAKED_SERVER_URL = (import.meta.env.VITE_DEFAULT_SERVER_URL || '').trim().replace(/\/+$/, '');

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function getServerBaseUrl(): string {
  if (typeof window === 'undefined') return BAKED_SERVER_URL;
  const stored = (window.localStorage.getItem(SERVER_URL_KEY) || '').trim().replace(/\/+$/, '');
  const resolved = stored || BAKED_SERVER_URL;
  if (resolved && !isCapacitorNative() && window.location.origin === resolved) {
    return '';
  }
  return resolved;
}

export function setServerBaseUrl(url: string) {
  if (typeof window === 'undefined') return;
  const clean = url.trim().replace(/\/+$/, '');
  const prev = (window.localStorage.getItem(SERVER_URL_KEY) || '').trim().replace(/\/+$/, '');
  if (clean !== prev) {
    window.localStorage.removeItem(NATIVE_TOKEN_KEY);
  }
  if (clean) {
    window.localStorage.setItem(SERVER_URL_KEY, clean);
  } else {
    window.localStorage.removeItem(SERVER_URL_KEY);
  }
}

export function buildApiUrl(path: string): string {
  const base = getServerBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function shouldUseTokenAuth(): boolean {
  return isCapacitorNative() || Boolean(getServerBaseUrl());
}

export function getNativeToken(): string | null {
  if (!shouldUseTokenAuth() || typeof window === 'undefined') return null;
  return window.localStorage.getItem(NATIVE_TOKEN_KEY);
}

export function setNativeToken(token: string | null) {
  if (typeof window === 'undefined') return;
  if (token) {
    window.localStorage.setItem(NATIVE_TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(NATIVE_TOKEN_KEY);
  }
}
