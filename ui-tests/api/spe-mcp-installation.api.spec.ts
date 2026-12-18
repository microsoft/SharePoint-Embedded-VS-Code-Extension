import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { gzipSync } from 'node:zlib';
import { SpeMcpInstaller, SpeMcpOffer, SpeMcpRegistryLookupError } from '../../src/services/SpeMcpInstaller';

const name = '@microsoft/spe-mcp';
const bundledVersion = '0.2.0-alpha.2';
const testOffer = (version: string): SpeMcpOffer => ({
    version, registry: 'https://npm.example.test/', integrity: `sha512-${'A'.repeat(86)}==`
});
let scratch: string;
let bundled: string;
let storage: string;

test.beforeEach(async () => {
    scratch = await mkdtemp(path.join(os.tmpdir(), 'spe-mcp-test-'));
    bundled = path.join(scratch, 'bundle');
    storage = path.join(scratch, 'storage');
    await mkdir(bundled);
    await writeFile(path.join(bundled, 'package.json'), JSON.stringify({ name, version: bundledVersion }));
    await writeFile(path.join(bundled, 'launcher.cjs'), '');
});

test.afterEach(async () => {
    await rm(scratch, { recursive: true, force: true });
});

async function mockDownload({ version }: SpeMcpOffer, staging: string): Promise<string> {
    const root = path.join(staging, 'node_modules', name);
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ name, version, bin: { 'spe-mcp': 'cli.js' } }));
    await writeFile(path.join(root, 'cli.js'), '');
    return process.execPath;
}

// A minimal npm tarball lets the tests exercise the real npm client without external packages or services.
function packageArchive(manifest: {
    name: string; version: string; bin?: Record<string, string>; dependencies?: Record<string, string>;
}): Buffer {
    const entries: Record<string, string> = { 'package/package.json': JSON.stringify(manifest) };
    if (manifest.bin) {
        entries['package/cli.js'] = '#!/usr/bin/env node\n';
    }
    const blocks: Buffer[] = [];
    for (const [filename, body] of Object.entries(entries)) {
        const contents = Buffer.from(body);
        const header = Buffer.alloc(512);
        header.write(filename);
        header.write('0000644\0', 100);
        header.write('0000000\0', 108);
        header.write('0000000\0', 116);
        header.write(`${contents.length.toString(8).padStart(11, '0')}\0`, 124);
        header.write('00000000000\0', 136);
        header.write('        ', 148);
        header.write('0', 156);
        header.write('ustar\x0000', 257);
        const checksum = header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0');
        header.write(`${checksum}\0 `, 148);
        blocks.push(header, contents, Buffer.alloc((512 - (contents.length % 512)) % 512));
    }
    return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

async function withNpmMirror(
    mirror: Server, exercise: (base: string, npmConfig: string) => Promise<void>, prefix?: string
): Promise<void> {
    const npmConfig = path.join(scratch, 'synthetic-npm-config');
    const env: NodeJS.ProcessEnv = {
        'npm_config_@microsoft:registry': undefined,
        npm_config_registry: undefined,
        npm_config_userconfig: npmConfig,
        npm_config_prefix: prefix,
        npm_config_globalconfig: prefix === undefined ? path.join(scratch, 'empty-global-config') : undefined,
        npm_config_cache: path.join(scratch, 'npm-cache'),
        npm_config_proxy: undefined,
        npm_config_https_proxy: undefined,
        npm_config_noproxy: '127.0.0.1',
        npm_config_offline: 'false'
    };
    const previousEnv: NodeJS.ProcessEnv = {};
    const testOverrides = new Set(Object.keys(env));
    for (const key of Object.keys(process.env)) {
        if (testOverrides.has(key.toLowerCase())) {
            previousEnv[key] = process.env[key];
            delete process.env[key];
        }
    }
    for (const [key, value] of Object.entries(env)) {
        if (value !== undefined) {
            process.env[key] = value;
        }
    }
    try {
        mirror.listen(0, '127.0.0.1');
        await once(mirror, 'listening');
        const address = mirror.address();
        if (!address || typeof address === 'string') {
            throw new Error('Expected a TCP address for the npm mirror fixture.');
        }
        await exercise(`http://127.0.0.1:${address.port}`, npmConfig);
    } finally {
        for (const key of Object.keys(env)) {
            delete process.env[key];
        }
        Object.assign(process.env, previousEnv);
        if (mirror.listening) {
            await new Promise<void>(resolve => mirror.close(() => resolve()));
        }
    }
}

test('uses npm mirror precedence and installs the approved version and integrity even after npm latest changes', async () => {
    const firstVersion = '0.3.0-beta.1';
    const secondVersion = '0.4.0';
    const releases = [firstVersion, secondVersion].map(version => {
        const archive = packageArchive({ name, version, bin: { 'spe-mcp': 'cli.js' } });
        return { version, archive, integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}` };
    });
    const requests: string[] = [];
    let latest = firstVersion;
    let base: string;
    const mirror = createServer((request, response) => {
        const url = decodeURIComponent(request.url ?? '');
        requests.push(url);
        const prefix = /^\/(default|scoped|override|invalid|shasum)\//.exec(url)?.[0];
        const file = prefix && url.slice(prefix.length);
        if (prefix && file === name) {
            response.setHeader('content-type', 'application/json');
            response.setHeader('cache-control', 'max-age=3600');
            response.end(JSON.stringify({
                name, 'dist-tags': { latest },
                versions: Object.fromEntries(releases.map(({ version, integrity, archive }) => [version, {
                    name, version,
                    dist: prefix === '/shasum/'
                        // Azure Artifacts upstream proxies publish only the SHA-1 shasum.
                        ? { shasum: createHash('sha1').update(archive).digest('hex'), tarball: `${base}${prefix}spe-mcp-${version}.tgz` }
                        : { integrity: prefix === '/invalid/' ? undefined : integrity, tarball: `${base}${prefix}spe-mcp-${version}.tgz` }
                }]))
            }));
            return;
        }
        const release = releases.find(({ version }) => file === `spe-mcp-${version}.tgz`);
        if (release) {
            response.end(release.archive);
        } else {
            response.writeHead(404).end();
        }
    });
    await withNpmMirror(mirror, async (url, npmConfig) => {
        base = url;
        await writeFile(npmConfig, `registry=${base}/default/\n@microsoft:registry=${base}/scoped/\n`);

        const installer = new SpeMcpInstaller(bundled, storage);
        expect(await installer.current()).toMatchObject({ version: bundledVersion, source: 'bundled' });
        expect(requests).toEqual([]);
        const first = await installer.latest();
        expect(first).toMatchObject({ version: firstVersion, registry: `${base}/scoped/` });
        latest = secondVersion;
        expect(await installer.latest()).toMatchObject({ version: secondVersion, registry: `${base}/scoped/` });
        const override = await installer.latest(`${base}/override`);
        expect(override).toMatchObject({ version: secondVersion, registry: `${base}/override/` });
        await writeFile(npmConfig, `registry=${base}/default/\n`);
        expect(await installer.latest()).toMatchObject({ version: secondVersion, registry: `${base}/default/` });
        expect(requests).toEqual(['/scoped/', '/scoped/', '/override/', '/default/'].map(prefix => `${prefix}${name}`));

        await installer.install(first);
        expect(requests).toContain(`/scoped/spe-mcp-${firstVersion}.tgz`);
        const selected = await installer.current();
        expect(selected).toMatchObject({ source: 'npm', version: firstVersion });

        // npm accepts the archive from the mirror, but it does not match the digest the user approved.
        await expect(installer.install({ ...override, integrity: first.integrity })).rejects.toThrow('did not match the offered package integrity');
        expect(requests).toContain(`/override/spe-mcp-${secondVersion}.tgz`);
        expect(await installer.current()).toEqual(selected);
        await installer.install(override);
        expect(await installer.current()).toMatchObject({ source: 'npm', version: secondVersion });

        for (const prefix of ['/missing/', '/invalid/']) {
            const unavailable = installer.latest(`${base}${prefix}`);
            await expect(unavailable).rejects.toBeInstanceOf(SpeMcpRegistryLookupError);
            await expect(unavailable).rejects.toMatchObject({ registry: `${base}${prefix}` });
        }
        expect(await installer.current()).toMatchObject({ source: 'npm', version: secondVersion });

        // A registry without SHA-512 metadata is verified against its SHA-1 shasum instead.
        const sha1Offer = await installer.latest(`${base}/shasum`);
        const firstArchive = releases[0].archive;
        latest = firstVersion;
        const sha1First = await installer.latest(`${base}/shasum`);
        expect(sha1Offer).toMatchObject({ version: secondVersion, registry: `${base}/shasum/` });
        expect(sha1First.integrity).toBe(`sha1-${createHash('sha1').update(firstArchive).digest('base64')}`);
        await expect(installer.install({ ...sha1First, version: secondVersion })).rejects.toThrow('did not match the offered package integrity');
        expect(await installer.current()).toMatchObject({ source: 'npm', version: secondVersion });
        await installer.install(sha1First);
        expect(requests).toContain(`/shasum/spe-mcp-${firstVersion}.tgz`);
        expect(await installer.current()).toMatchObject({ source: 'npm', version: firstVersion });
    });
});

async function verifyMirrorInstall(registrySource: 'override' | 'global'): Promise<void> {
    const version = '0.5.0';
    const dependency = 'spe-mcp-mirror-fixture-dependency';
    const dependencyVersion = '1.2.3';
    const releases = [
        { name, version, bin: { 'spe-mcp': 'cli.js' }, dependencies: { [dependency]: dependencyVersion } },
        { name: dependency, version: dependencyVersion }
    ].map(manifest => {
        const archive = packageArchive(manifest);
        return {
            manifest, archive,
            tarball: `/mirror/tarballs/${manifest.name}-${manifest.version}.tgz`,
            integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`
        };
    });
    const requests: string[] = [];
    let base: string;
    const mirror = createServer((request, response) => {
        const url = decodeURIComponent(request.url ?? '');
        requests.push(url);
        if (url.startsWith('/blocked/')) {
            request.socket.destroy();
            return;
        }
        const release = releases.find(({ manifest }) => url === `/mirror/${manifest.name}`);
        if (release) {
            const { manifest, integrity, tarball } = release;
            response.setHeader('content-type', 'application/json');
            response.end(JSON.stringify({
                name: manifest.name,
                'dist-tags': { latest: manifest.version },
                versions: { [manifest.version]: { ...manifest, dist: { integrity, tarball: `${base}${tarball}` } } }
            }));
            return;
        }
        const download = releases.find(({ tarball }) => url === tarball);
        if (download) {
            response.end(download.archive);
        } else {
            response.writeHead(404).end();
        }
    });
    const prefix = registrySource === 'global' ? path.join(scratch, 'npm-prefix') : undefined;
    await withNpmMirror(mirror, async (url, npmConfig) => {
        base = url;
        const registry = `${base}/mirror/`;
        if (prefix !== undefined) {
            const etc = path.join(prefix, 'etc');
            await mkdir(etc, { recursive: true });
            await writeFile(path.join(etc, 'npmrc'), `registry=${registry}\n`);
            // Refuse non-loopback npm requests even if the global configuration is missed.
            await writeFile(npmConfig, `proxy=${base}\nhttps-proxy=${base}\n`);
        } else {
            await writeFile(npmConfig, `registry=${base}/blocked/\n`);
        }

        const installer = new SpeMcpInstaller(bundled, storage);
        const offer = await installer.latest(registrySource === 'override' ? registry : undefined);
        expect(offer).toMatchObject({ version, registry });
        expect(requests).toContain(`/mirror/${name}`);
        await installer.install(offer);

        expect(requests).toContain(`/mirror/tarballs/${name}-${version}.tgz`);
        expect(requests).toContain(`/mirror/${dependency}`);
        expect(requests).toContain(`/mirror/tarballs/${dependency}-${dependencyVersion}.tgz`);
        expect(requests.filter(request => request.startsWith('/blocked/'))).toEqual([]);
        const selected = await installer.current();
        if (!selected) {
            throw new Error('Expected an installed SPE MCP release.');
        }
        expect(selected).toMatchObject({ source: 'npm', version });
        const manifest = createRequire(selected.entrypoint).resolve(`${dependency}/package.json`);
        expect(JSON.parse(await readFile(manifest, 'utf8'))).toMatchObject({ name: dependency, version: dependencyVersion });
    }, prefix);
}

test('an explicit mirror override installs uncached dependencies when the default registry is unreachable', async () => {
    await verifyMirrorInstall('override');
});

test('uses the default npm global config for lookup, download, and uncached dependencies', async () => {
    await verifyMirrorInstall('global');
});

test('rejects invalid registry URLs and unsafe versions before downloading anything', async () => {
    const installer = new SpeMcpInstaller(bundled, storage, async () => {
        throw new Error('npm must not run');
    });
    await expect(installer.latest('file:///not-an-npm-registry/')).rejects.not.toBeInstanceOf(SpeMcpRegistryLookupError);
    await expect(installer.install(testOffer('0.3.0 & echo unsafe'))).rejects.not.toThrow('npm must not run');
    await expect(readdir(storage)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('selects the exact installed release persistently instead of the bundled version', async () => {
    const downloadRequests: string[] = [];
    const first = new SpeMcpInstaller(bundled, storage, (offer, staging) => {
        downloadRequests.push(offer.version);
        return mockDownload(offer, staging);
    });
    await first.install(testOffer('0.3.0'));
    const upgraded = new SpeMcpInstaller(path.join(scratch, 'different-bundle'), storage);
    expect(await upgraded.current()).toMatchObject({ version: '0.3.0', source: 'npm', node: process.execPath });
    await first.install(testOffer('0.4.0'));
    expect(await upgraded.current()).toMatchObject({ version: '0.4.0', source: 'npm' });
    expect(downloadRequests).toEqual(['0.3.0', '0.4.0']);
});

test('a failed download or mismatched package leaves the previous server usable', async () => {
    const first = new SpeMcpInstaller(bundled, storage, mockDownload);
    await first.install(testOffer('0.3.0'));
    const original = await first.current();
    const failed = new SpeMcpInstaller(bundled, storage, async () => { throw new Error('Download failed'); });
    await expect(failed.install(testOffer('0.4.0'))).rejects.toThrow('Download failed');
    expect(await first.current()).toEqual(original);

    const mismatch = new SpeMcpInstaller(bundled, storage, (_offer, staging) => mockDownload(testOffer('0.5.0'), staging));
    await expect(mismatch.install(testOffer('0.4.0'))).rejects.toThrow('did not match the offered version');
    expect(await first.current()).toEqual(original);
});
