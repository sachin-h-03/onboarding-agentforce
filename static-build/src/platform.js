/**
 * Stand-ins for the only Salesforce platform modules the portal uses, so the unchanged
 * force-app components run as a plain static page.
 *   lightning/platformResourceLoader      → loadStyle / loadScript add <link> / <script> to <head>
 *   @salesforce/resourceUrl/onboardingAssets → ./assets (copied from the static resource at build time)
 */
export const ASSET_BASE = './assets';

const loaded = new Map();
function inject(tag, url, attrs) {
    if (loaded.has(url)) return loaded.get(url);
    const p = new Promise((resolve, reject) => {
        const el = document.createElement(tag);
        Object.keys(attrs).forEach((k) => { el[k] = attrs[k]; });
        el.onload = () => resolve();
        el.onerror = () => reject(new Error('Could not load ' + url));
        document.head.appendChild(el);
    });
    loaded.set(url, p);
    return p;
}
const abs = (u) => new URL(u, document.baseURI).href;
export function loadStyle(_cmp, url) {
    // index.html links the portal CSS up front (no flash of unstyled content) - reuse it instead of adding it twice
    const have = [...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href === abs(url));
    return have ? Promise.resolve() : inject('link', url, { rel: 'stylesheet', href: url });
}
export function loadScript(_cmp, url) { return inject('script', url, { src: url }); }
