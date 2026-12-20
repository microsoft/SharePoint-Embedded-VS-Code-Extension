/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { expect, test, Page } from '@playwright/test';
import { openStorageExplorer } from '../helpers/mock/harness';
import { seedState } from '../helpers/graphMock';

async function navigateFromHost(page: Page, containerId: string): Promise<void> {
    await page.evaluate(id => {
        window.dispatchEvent(new MessageEvent('message', {
            data: { command: 'navigateToContainer', containerId: id },
        }));
    }, containerId);
}

test('opens an initial linked container that is not on the first collection page', async ({ page }) => {
    const state = seedState({ containers: 1 });
    const target = state.addContainer('Linked container');
    state.addDriveItem(target.id, { name: 'Linked document.txt' });
    state.pageSize = 1;
    const { view, nextPageRequests } = await openStorageExplorer(page, state, {
        initialContainerId: target.id, waitForReady: false,
    });
    await expect(view.row('Linked document.txt')).toBeVisible();
    await expect(page.getByTestId('breadcrumb')).toContainText('Linked container');
    expect(nextPageRequests()).toEqual([]);
});

test('reuses an open panel, clears filters and selection, and handles repeated links', async ({ page }) => {
    const state = seedState();
    const target = state.addContainer('Linked container');
    state.addDriveItem(target.id, { name: 'Linked document.txt' });
    const { view } = await openStorageExplorer(page, state);
    await view.row('Seed Container').click();
    await view.tid('search-input').fill('does not match');
    await navigateFromHost(page, target.id);
    await expect(view.row('Linked document.txt')).toBeVisible();
    await expect(view.tid('search-input')).toHaveValue('');
    await navigateFromHost(page, state.containers[0].id);
    await expect(page.getByTestId('breadcrumb')).toContainText('Seed Container');
    await navigateFromHost(page, target.id);
    await expect(view.row('Linked document.txt')).toBeVisible();
    await navigateFromHost(page, target.id);
    await expect(view.row('Linked document.txt')).toBeVisible();
});

test('reports an unavailable linked container and retries the target rather than silently listing containers', async ({ page }) => {
    const state = seedState();
    const target = state.addContainer('Linked container');
    state.addDriveItem(target.id, { name: 'Linked document.txt' });
    const { view } = await openStorageExplorer(page, state);
    let unavailable = true;
    await page.route(url => url.pathname.endsWith(`/containers/${target.id}`), async route => {
        if (unavailable) {
            await route.fulfill({ status: 404, json: { error: { code: 'itemNotFound', message: 'Not found' } } });
        } else {
            await route.fallback();
        }
    });
    await navigateFromHost(page, target.id);
    await expect(view.tid('list-error')).toBeVisible();
    unavailable = false;
    await view.tid('list-error-retry').click();
    await expect(view.row('Linked document.txt')).toBeVisible();
});

test('rejects a container of another type without loading its drive', async ({ page }) => {
    const state = seedState();
    const target = state.addContainer('Other type');
    target.containerTypeId = 'another-container-type';
    const { view, requests } = await openStorageExplorer(page, state, {
        initialContainerId: target.id, waitForReady: false,
    });
    await expect(view.tid('list-error-message')).toContainText('not part of container type');
    expect(requests.some(r => r.pathname.startsWith(`/v1.0/drives/${target.id}`))).toBe(false);
});

test('shows a permission failure without reading container contents when the link has no grant', async ({ page }) => {
    const state = seedState();
    state.appPermissionGrants.clear();
    const { view, requests } = await openStorageExplorer(page, state, {
        initialContainerId: state.containers[0].id, readiness: 'missingPermissions', waitForReady: false,
    });
    await expect(view.tid('list-error-message')).toContainText('permission');
    expect(requests.some(r => r.pathname.includes('/drives/'))).toBe(false);
});

test('does not let a slow earlier link replace the latest container', async ({ page }) => {
    const state = seedState();
    const first = state.addContainer('Slow target');
    const latest = state.addContainer('Latest target');
    state.addDriveItem(latest.id, { name: 'Latest document.txt' });
    const { view } = await openStorageExplorer(page, state);
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requested = false;
    await page.route(url => url.pathname.endsWith(`/containers/${first.id}`), async route => {
        requested = true;
        await gate;
        await route.fallback();
    });
    await navigateFromHost(page, first.id);
    await expect.poll(() => requested).toBe(true);
    await navigateFromHost(page, latest.id);
    await expect(view.row('Latest document.txt')).toBeVisible();
    const completed = page.waitForResponse(response => response.url().includes(`/containers/${first.id}`));
    release();
    await completed;
    await expect(page.getByTestId('breadcrumb')).toContainText('Latest target');
    await expect(view.row('Latest document.txt')).toBeVisible();
});

for (const readiness of ['unregistered', 'billingBlocked'] as const) {
    test(`does not resolve or browse a linked container while ${readiness}`, async ({ page }) => {
        const state = seedState();
        const { requests } = await openStorageExplorer(page, state, {
            initialContainerId: state.containers[0].id, readiness, waitForReady: false,
        });
        await expect(page.getByTestId('list-loading')).toHaveCount(0);
        expect(requests).toEqual([]);
    });
}
