/**
 * Static build of the Customer Onboarding portal.
 * Compiles force-app/main/default/lwc (through the src/modules/c symlink - no copy of the source) with
 * LWC OSS into dist/: index.html + app.js + assets/ (the onboardingAssets static resource).
 *   npm run build        → dist/
 *   npm run serve        → http://localhost:8080
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import lwc from '@lwc/rollup-plugin';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const assetsSrc = path.join(here, '../force-app/main/default/staticresources/onboardingAssets');
const PLATFORM = path.join(here, 'src/platform.js');
const prod = process.env.NODE_ENV !== 'development';

/** Salesforce platform modules → local stand-ins */
function salesforcePlatform() {
    return {
        name: 'salesforce-platform',
        resolveId(id) {
            if (id === 'lightning/platformResourceLoader') return PLATFORM;
            if (id.startsWith('@salesforce/resourceUrl/')) return '\0resourceUrl:' + id.split('/').pop();
            if (id.startsWith('@salesforce/apex/')) return '\0apex:' + id.slice('@salesforce/apex/'.length);
            if (id.startsWith('lightning/') || id.startsWith('@salesforce/')) this.error('No static stand-in for "' + id + '" - add one in static-build/rollup.config.js');
            return null;
        },
        load(id) {
            if (id.startsWith('\0resourceUrl:')) return 'import { ASSET_BASE } from ' + JSON.stringify(PLATFORM) + '; export default ASSET_BASE;';
            // no Salesforce behind the static page: Apex calls fail, so the portal keeps its sample data in the browser
            if (id.startsWith('\0apex:')) return 'export default function () { return Promise.reject(new Error(' + JSON.stringify('Apex is not available in the static build: ' + id.slice(6)) + ')); }';
            return null;
        }
    };
}

/** process.env.NODE_ENV used by the LWC engine */
function nodeEnv() {
    const value = JSON.stringify(prod ? 'production' : 'development');
    return { name: 'node-env', transform(code) { return code.includes('process.env.NODE_ENV') ? { code: code.split('process.env.NODE_ENV').join(value), map: null } : null; } };
}

/** index.html + the static resource into dist/ */
function staticFiles() {
    return {
        name: 'static-files',
        buildStart() { this.addWatchFile(path.join(assetsSrc, 'css/portal.css')); },
        writeBundle() {
            fs.copyFileSync(path.join(here, 'src/index.html'), path.join(dist, 'index.html'));
            fs.rmSync(path.join(dist, 'assets'), { recursive: true, force: true });
            fs.cpSync(assetsSrc, path.join(dist, 'assets'), { recursive: true, filter: (f) => !/(^|[\/])\.[^\/]+$/.test(path.relative(assetsSrc, f)) });
        }
    };
}

export default {
    input: 'src/main.js',
    output: { file: 'dist/app.js', format: 'iife', sourcemap: !prod },
    plugins: [
        salesforcePlatform(),
        lwc({ rootDir: 'src', modules: [{ dir: 'modules' }], apiVersion: 62 }),
        nodeEnv(),
        staticFiles()
    ],
    onwarn(w, warn) { if (w.code === 'CIRCULAR_DEPENDENCY' && /node_modules|onbOwnershipNode/.test(w.message)) return; warn(w); } // recursive tree component
};
