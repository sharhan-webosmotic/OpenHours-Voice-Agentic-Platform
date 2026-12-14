/**
 * The path the console is served under, without a trailing slash: "" at the root of a host,
 * "/admin" when the build sets ADMIN_BASE_PATH. Vite's BASE_URL always ends in "/", which is
 * right for asset URLs but would put "/admin/" in the address bar.
 */
export const toBasePath = (baseUrl: string): string => baseUrl.replace(/\/+$/, '');

export const BASE_PATH = toBasePath(import.meta.env.BASE_URL);

/** The console's home address: "/" or "/admin". */
export const HOME_PATH = BASE_PATH === '' ? '/' : BASE_PATH;
