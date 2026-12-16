/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { satisfies } from 'semver';
import { z } from 'zod';

const exec = promisify(execFile);
const scopedRegistryKey = '@microsoft:registry';
const packageName = '@microsoft/spe-mcp';
const versionSchema = z.string().max(128)
    .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/)
    .refine(version => version === version.trim());
const metadataSchema = z.object({ name: z.literal(packageName), version: versionSchema });
// SRI string the download is verified against. Registries that omit `integrity` (for example, some
// Azure Artifacts upstream proxies) still publish the SHA-1 `shasum`, which npm itself falls back to.
const sha512Integrity = z.string().length(95).regex(/^sha512-[A-Za-z0-9+/]{86}==$/);
const integritySchema = z.union([sha512Integrity, z.string().length(33).regex(/^sha1-[A-Za-z0-9+/]{27}=$/)]);
const shasumSchema = z.string().regex(/^[0-9a-f]{40}$/i)
    .transform(hex => `sha1-${Buffer.from(hex, 'hex').toString('base64')}`);
const registrySchema = z.string().trim().url()
    .refine(value => !value.includes('?') && !value.includes('#'))
    .transform(value => new URL(value))
    .refine(url => (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password)
    .transform(url => {
        if (!url.pathname.endsWith('/')) {
            url.pathname += '/';
        }
        return url.href;
    });
const registryMetadataSchema = metadataSchema.extend({
    dist: z.union([
        z.object({ integrity: sha512Integrity }).transform(({ integrity }) => integrity),
        z.object({ shasum: shasumSchema }).transform(({ shasum }) => shasum)
    ])
});
const offerSchema = z.object({
    version: versionSchema, registry: registrySchema, integrity: integritySchema,
    overrideDefaultRegistry: z.boolean().optional()
});
const installedPackageSchema = metadataSchema.extend({
    bin: z.union([z.string().min(1), z.object({ 'spe-mcp': z.string().min(1) })]),
    engines: z.object({ node: z.string().optional() }).optional()
});
const selectionSchema = z.object({
    folder: z.string().regex(/^install-[a-zA-Z0-9]{6}$/).refine(folder => folder === folder.trim()),
    version: versionSchema,
    node: z.string().refine(path.isAbsolute)
});

export interface SpeMcpRelease {
    source: 'bundled' | 'npm';
    version: string;
    entrypoint: string;
    node: string;
}

export type SpeMcpOffer = z.infer<typeof offerSchema>;

export class SpeMcpRegistryLookupError extends Error {
    constructor(public readonly registry: string) {
        super('Could not resolve SPE MCP latest from the npm registry.');
    }
}

async function readOptionalJson(file: string): Promise<unknown> {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            return undefined;
        }
        throw error;
    }
}

async function requireFile(file: string): Promise<void> {
    if (!(await stat(file)).isFile()) {
        throw new Error('Expected an MCP runtime file.');
    }
}

async function runNpm(
    args: string[], cwd: string, registries: { registry?: string; [scopedRegistryKey]?: string } = {}
): Promise<string> {
    const env = { ...process.env };
    for (const [setting, url] of Object.entries(registries)) {
        const key = `npm_config_${setting}`;
        for (const existing of Object.keys(env)) {
            if (existing.toLowerCase() === key) {
                delete env[existing];
            }
        }
        env[key] = url;
    }
    // Use the private npm project as the local root. --prefix would also change npm's global config path.
    const npmArgs = ['--workspaces=false', '--global=false', '--no-update-notifier', '--logs-max=0',
        '--fetch-timeout=30000', '--fetch-retries=1', ...args];
    const options = { cwd, env, windowsHide: true, timeout: 180_000, encoding: 'utf8' as const };
    const { stdout } = process.platform === 'win32'
        // npm is a .cmd shim. Only fixed arguments and a validated version reach cmd.exe; registry URLs stay in env.
        ? await exec(['npm', ...npmArgs].join(' '), [], { ...options, shell: true })
        : await exec('npm', npmArgs, options);
    return stdout;
}

async function installWithNpm({ version, registry, integrity, overrideDefaultRegistry }: SpeMcpOffer, cwd: string): Promise<string> {
    await writeFile(path.join(cwd, 'package.json'), '{"private":true}', { flag: 'wx' });
    // Pin the registry for the scoped package; the default also lets npm map upstream tarball URLs.
    await runNpm(['pack', `${packageName}@${version}`, '--ignore-scripts', '--dry-run=false', '--pack-destination=.'],
        cwd, { registry, [scopedRegistryKey]: registry });
    const archive = `microsoft-spe-mcp-${version}.tgz`;
    const algorithm = integrity.startsWith('sha512-') ? 'sha512' : 'sha1';
    const hash = createHash(algorithm);
    for await (const chunk of createReadStream(path.join(cwd, archive))) {
        hash.update(chunk);
    }
    if (`${algorithm}-${hash.digest('base64')}` !== integrity) {
        throw new Error('Downloaded SPE MCP did not match the offered package integrity.');
    }
    // Only an explicit override replaces the dependency default registry. npm's scope mappings still apply.
    await runNpm(['install', '--no-save', '--ignore-scripts', '--dry-run=false', '--no-audit', '--no-fund',
        '--engine-strict', `./${archive}`], cwd, overrideDefaultRegistry ? { registry } : undefined);
    await rm(path.join(cwd, archive));
    // Pin the executable too: don't search the workspace or PATH when the server starts.
    const { stdout } = await exec('node', ['-p', 'process.execPath'], {
        cwd, windowsHide: true, timeout: 10_000, encoding: 'utf8'
    });
    return stdout.trim();
}

export class SpeMcpInstaller {
    constructor(
        private readonly _bundledPath: string,
        private readonly _storagePath: string,
        private readonly _download = installWithNpm
    ) { }

    public async latest(registryOverride = ''): Promise<SpeMcpOffer> {
        const cwd = await mkdtemp(path.join(tmpdir(), 'spe-mcp-lookup-'));
        try {
            await writeFile(path.join(cwd, 'package.json'), '{"private":true}', { flag: 'wx' });
            let configured = registryOverride.trim();
            const overrideDefaultRegistry = configured !== '';
            if (!overrideDefaultRegistry) {
                configured = (await runNpm(['config', 'get', scopedRegistryKey], cwd)).trim();
                if (!configured || configured === 'undefined' || configured === 'null') {
                    configured = (await runNpm(['config', 'get', 'registry'], cwd)).trim();
                }
            }
            const registry = registrySchema.parse(configured);
            try {
                const output = await runNpm(['view', `${packageName}@latest`, 'name', 'version', 'dist', '--json',
                    '--offline=false', '--prefer-offline=false', '--prefer-online', '--fetch-timeout=10000', '--fetch-retries=0'],
                    cwd, { registry, [scopedRegistryKey]: registry });
                const { version, dist: integrity } = registryMetadataSchema.parse(JSON.parse(output));
                return { version, registry, integrity, overrideDefaultRegistry };
            } catch {
                // Do not surface raw npm output: it can include sensitive configuration.
                throw new SpeMcpRegistryLookupError(registry);
            }
        } finally {
            await rm(cwd, { recursive: true, force: true });
        }
    }

    public async current(): Promise<SpeMcpRelease | undefined> {
        const selected = await readOptionalJson(path.join(this._storagePath, 'current.json'));
        if (selected !== undefined) {
            const { folder, version, node } = selectionSchema.parse(selected);
            const { release } = await this.readInstalled(path.join(this._storagePath, folder), version, node);
            return release;
        }

        const bundled = await readOptionalJson(path.join(this._bundledPath, 'package.json'));
        if (bundled === undefined) {
            return undefined;
        }
        const entrypoint = path.join(this._bundledPath, 'launcher.cjs');
        await requireFile(entrypoint);
        return { source: 'bundled', version: metadataSchema.parse(bundled).version, entrypoint, node: process.execPath };
    }

    public async install(offer: SpeMcpOffer): Promise<void> {
        const verifiedOffer = offerSchema.parse(offer);
        const { version } = verifiedOffer;
        await mkdir(this._storagePath, { recursive: true });
        const staging = await mkdtemp(path.join(this._storagePath, 'install-'));
        try {
            const node = await this._download(verifiedOffer, staging);
            const selection = selectionSchema.parse({ folder: path.basename(staging), version, node });
            const { nodeRange } = await this.readInstalled(staging, version, node);
            // npm's shim can use a different Node executable from the one selected for launch.
            if (nodeRange !== undefined) {
                const { stdout } = await exec(node, ['--version'], {
                    cwd: staging, windowsHide: true, timeout: 10_000, encoding: 'utf8'
                });
                if (!satisfies(stdout.trim(), nodeRange, { includePrerelease: true })) {
                    throw new Error('The selected Node.js executable does not satisfy the SPE MCP engine requirement.');
                }
            }
            const pending = path.join(staging, 'selection.json');
            await writeFile(pending, JSON.stringify(selection), { flag: 'wx' });
            // Commit only a verified install. Keep the prior directory for windows still running it.
            await rename(pending, path.join(this._storagePath, 'current.json'));
        } catch (error) {
            await rm(staging, { recursive: true, force: true });
            throw error;
        }
    }

    private async readInstalled(staging: string, version: string, node: string): Promise<{
        release: SpeMcpRelease;
        nodeRange?: string;
    }> {
        const root = await realpath(path.join(staging, 'node_modules', packageName));
        const manifest = installedPackageSchema.parse(await readOptionalJson(path.join(root, 'package.json')));
        if (manifest.version !== version) {
            throw new Error('Installed SPE MCP did not match the offered version.');
        }
        const bin = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin['spe-mcp'];
        const entrypoint = await realpath(path.resolve(root, bin));
        const relative = path.relative(root, entrypoint);
        if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
            throw new Error('SPE MCP entry point is outside its package.');
        }
        await requireFile(entrypoint);
        await requireFile(node);
        return { release: { source: 'npm', version, entrypoint, node }, nodeRange: manifest.engines?.node };
    }
}
