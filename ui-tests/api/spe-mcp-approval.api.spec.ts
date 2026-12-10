import { expect, test } from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { QuickPickItem } from 'vscode';
import { SpeMcpInstaller, SpeMcpOffer, SpeMcpRegistryLookupError } from '../../src/services/SpeMcpInstaller';
import { installVscodeStub } from '../helpers/mock/vscodeStub';

const vscode = installVscodeStub();
const offeredVersion = '0.3.0';
const offer: SpeMcpOffer = {
    version: offeredVersion, registry: 'https://npm.example.test/mirror/', integrity: `sha512-${'A'.repeat(86)}==`
};
let run: () => Promise<void>;
let approved: boolean;
let offers: readonly QuickPickItem[];
let reports: { info: string[]; errors: string[] };
let reloads: number;
let registryOverride: string | undefined;

Object.assign(vscode, {
    ProgressLocation: { Notification: 15 },
    workspace: {
        getConfiguration: (section: string) => ({
            get: (key: string) => section === 'sharepointEmbedded' && key === 'speMcp.registry' ? registryOverride : undefined
        })
    }
});
Object.assign(vscode.commands, {
    registerCommand: (_id: string, callback: () => Promise<void>) => {
        run = callback;
        return { dispose() { /* no-op */ } };
    }
});
Object.assign(vscode.window, {
    withProgress: async (_options: object, callback: () => Promise<void>) => callback(),
    showQuickPick: async (items: readonly QuickPickItem[]) => {
        offers = items;
        return approved ? items[0] : undefined;
    },
    showInformationMessage: async (message: string) => { reports.info.push(message); },
    showErrorMessage: async (message: string) => { reports.errors.push(message); }
});
const { registerInstallSpeMcp } = require('../../src/commands/InstallSpeMcp') as typeof import('../../src/commands/InstallSpeMcp');

function register(install: SpeMcpInstaller['install'], latest: SpeMcpInstaller['latest'] = async () => offer): void {
    registerInstallSpeMcp({ subscriptions: [] }, {
        current: async () => ({ source: 'bundled', version: '0.2.0-alpha.2', entrypoint: '', node: '' }),
        latest,
        install
    }, () => reloads++);
}

test.beforeEach(() => {
    approved = true;
    offers = [];
    reports = { info: [], errors: [] };
    reloads = 0;
    registryOverride = undefined;
});

test('shows both versions and the registry without installing when the picker is cancelled', async () => {
    approved = false;
    let installs = 0;
    const lookups: (string | undefined)[] = [];
    register(async () => { installs++; }, async override => {
        lookups.push(override);
        return { ...offer, registry: override ?? offer.registry };
    });
    expect(lookups).toEqual([]);
    await run();
    expect(offers[0].label).toContain(offeredVersion);
    expect(offers[0].detail).toContain('0.2.0-alpha.2');
    expect(offers[0].description).toContain(offer.registry);
    registryOverride = 'https://other.example.test/';
    await run();
    expect(lookups).toEqual([undefined, registryOverride]);
    expect(offers[0].description).toContain(registryOverride);
    expect(installs).toBe(0);
    expect(reloads).toBe(0);
    expect(reports).toEqual({ info: [], errors: [] });
});

test('announces success and refreshes the same definition only after the approved release is installed', async () => {
    let start!: (approvedOffer: SpeMcpOffer) => void;
    const started = new Promise<SpeMcpOffer>(resolve => { start = resolve; });
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    register(approvedOffer => { start(approvedOffer); return pending; });

    const command = run();
    try {
        expect(await Promise.race([started, command.then(() => undefined)])).toEqual(offer);
        expect(reports.info).toEqual([]);
        expect(reloads).toBe(0);
    } finally {
        finish();
        await command;
    }
    expect(reloads).toBe(1);
    expect(reports.info).toEqual([expect.stringContaining(`Installed SPE MCP ${offeredVersion}`)]);
    expect(reports.errors).toEqual([]);
});

test('reports a rejected installation without refreshing or claiming success', async () => {
    register(async () => { throw new Error('npm failed'); });
    await run();
    expect(reports.errors).toEqual([expect.stringContaining(`Could not install SPE MCP ${offeredVersion}`)]);
    expect(reports.info).toEqual([]);
    expect(reloads).toBe(0);
});

test('keeps the active release and reports no success when npm installs a package that the selected Node cannot run', async () => {
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'spe-mcp-runtime-test-'));
    try {
        const installer = new SpeMcpInstaller(path.join(scratch, 'bundle'), path.join(scratch, 'storage'),
            async ({ version }, staging) => {
                // Model a successful npm install, then return the independently selected launch executable.
                const root = path.join(staging, 'node_modules', '@microsoft', 'spe-mcp');
                await mkdir(root, { recursive: true });
                await writeFile(path.join(root, 'package.json'), JSON.stringify({
                    name: '@microsoft/spe-mcp', version, bin: 'cli.js',
                    engines: { node: version === offeredVersion ? `>${process.versions.node}` : process.versions.node }
                }));
                await writeFile(path.join(root, 'cli.js'), '');
                return process.execPath;
            });
        await installer.install({ ...offer, version: '0.2.0' });
        const previous = await installer.current();
        expect(previous).toMatchObject({ source: 'npm', version: '0.2.0' });

        let update: Promise<void> | undefined;
        registerInstallSpeMcp({ subscriptions: [] }, {
            current: () => installer.current(),
            latest: async () => offer,
            install: approvedOffer => (update = installer.install(approvedOffer))
        }, () => reloads++);
        await run();

        await expect(update).rejects.toThrow('does not satisfy the SPE MCP engine requirement');
        expect(await installer.current()).toEqual(previous);
        expect(reports.errors).toEqual([expect.stringContaining(`Could not install SPE MCP ${offeredVersion}`)]);
        expect(reports.info).toEqual([]);
        expect(reloads).toBe(0);
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
});

test('names the failing registry and how to change it without offering an install', async () => {
    let installs = 0;
    register(async () => { installs++; }, async () => { throw new SpeMcpRegistryLookupError(offer.registry); });
    await run();
    expect(reports.errors).toHaveLength(1);
    expect(reports.errors[0]).toContain(offer.registry);
    expect(reports.errors[0]).toContain('Current version: 0.2.0-alpha.2');
    expect(reports.errors[0]).toContain('sharepointEmbedded.speMcp.registry');
    expect(reports.errors[0]).toContain('@microsoft:registry');
    expect(offers).toEqual([]);
    expect(installs).toBe(0);
    expect(reloads).toBe(0);
    expect(reports.info).toEqual([]);
});
