/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { decodeJwt, checkJwtForGlobalAdmin } from '../utils/token';
import { Perf } from '../utils/Perf';
import { guidSchema } from '../models/schemas/shared';
import { GraphAuthProvider, ARMAuthProvider, AppAuthProviderFactory } from './Auth';
import { AccountDirectory, AccountEntry, accountEntryKey } from './Auth/AccountDirectory';
import { clearPendingCreatedContainers } from './StorageExplorer/pendingCreatedContainers';

/**
 * Authentication state change events
 */
export interface AuthStateChangeEvent {
    isSignedIn: boolean;
    account?: AuthenticatedAccount;
}

/**
 * Authenticated account information
 */
export interface AuthenticatedAccount {
    id: string;
    username: string;
    name?: string;
    tenantId: string;
    domain: string;
    /** True when the signed-in user has the Global Administrator directory role
     *  (derived from the `wids` claim on the Graph access token). Used to gate
     *  M365 admin center deep-links for direct-to-customer billing setup. */
    isGlobalAdmin?: boolean;
}

/**
 * Authentication state change listener
 */
export interface AuthStateChangeListener {
    onBeforeSignIn?(): void;
    onSignIn?(account: AuthenticatedAccount, signal?: AbortSignal): void | Promise<void>;
    onSignInFailed?(): void;
    onSignOut?(): void;
}

/**
 * Centralized authentication state manager using GraphAuthProvider
 */
export class AuthenticationState {
    private static readonly _MICROSOFT_CONSUMER_TENANT_ID = '9188040d-6c67-4c5b-b112-36a304b66dad';

    private static _instance: AuthenticationState;
    private static readonly _listeners: AuthStateChangeListener[] = [];
    private static _currentAccount: AuthenticatedAccount | undefined;
    private static _isSigningIn: boolean = false;
    private static _signInAbortController: AbortController | undefined;
    private static readonly _SIGN_IN_TIMEOUT_MS = 60_000;

    private constructor() {}

    /**
     * Get the singleton instance
     */
    public static getInstance(): AuthenticationState {
        if (!AuthenticationState._instance) {
            AuthenticationState._instance = new AuthenticationState();
        }
        return AuthenticationState._instance;
    }

    /**
     * Check if user is currently signed in by validating GraphAuthProvider session
     */
    public static async isSignedIn(): Promise<boolean> {
        try {
            const graphAuth = GraphAuthProvider.getInstance();
            const currentSession = graphAuth.getCurrentSession();
            
            if (currentSession) {
                return true;
            }
            
            // If no current session, try to get one silently (existing session)
            try {
                await graphAuth.getToken([], false);
                return true;
            } catch {
                // No existing session available
                return false;
            }
        } catch {
            return false;
        }
    }

    /**
     * Get current authenticated account information (synchronous)
     * Returns cached account if available, undefined otherwise
     * Use getCurrentAccount() for async version that will fetch if needed
     */
    public static getCurrentAccountSync(): AuthenticatedAccount | undefined {
        return AuthenticationState._currentAccount;
    }

    /**
     * Get current authenticated account information
     */
    public static async getCurrentAccount(): Promise<AuthenticatedAccount | undefined> {
        if (AuthenticationState._currentAccount) {
            return AuthenticationState._currentAccount;
        }

        try {
            const graphAuth = GraphAuthProvider.getInstance();
            const session = graphAuth.getCurrentSession();
            
            if (!session) {
                return undefined;
            }

            // Get additional account info from token
            const decodedToken = decodeJwt(session.accessToken);

            if (decodedToken.tid?.toLowerCase() === AuthenticationState._MICROSOFT_CONSUMER_TENANT_ID) {
                await graphAuth.signOut();
                throw new Error('SharePoint Embedded requires a Microsoft 365 work or school account.');
            }

            const account: AuthenticatedAccount = {
                id: session.account.id,
                username: session.account.label,
                name: decodedToken.name,
                tenantId: decodedToken.tid || 'unknown',
                domain: AuthenticationState._extractDomain(session.account.label),
                isGlobalAdmin: checkJwtForGlobalAdmin(decodedToken)
            };

            AuthenticationState._currentAccount = account;
            return account;
        } catch (error) {
            console.error('Failed to get current account:', error);
            return undefined;
        }
    }

    /**
     * Returns true when the signed-in user has the Global Administrator
     * directory role. Reads the cached account; if no account is cached yet,
     * fetches one. Returns false on any error or when the user isn't signed in.
     */
    public static async isCurrentUserGlobalAdmin(): Promise<boolean> {
        const account = await AuthenticationState.getCurrentAccount();
        return account?.isGlobalAdmin === true;
    }

    /**
     * Sign in with the GraphAuthProvider.
     * The sign-in can be cancelled via `cancelSignIn()` and will auto-timeout
     * after `_SIGN_IN_TIMEOUT_MS` milliseconds.
     */
    public static signIn(): Promise<AuthenticatedAccount | undefined> {
        return AuthenticationState._signIn(false);
    }

    public static switchAccount(target?: AccountEntry): Promise<AuthenticatedAccount | undefined> {
        const current = AuthenticationState._currentAccount;
        if (target && current && accountEntryKey(current.id, current.tenantId) === accountEntryKey(target.id, target.tenantId)) {
            return Promise.resolve(current);
        }
        return AuthenticationState._signIn(true, target);
    }

    private static async _signIn(switching: boolean, target?: AccountEntry): Promise<AuthenticatedAccount | undefined> {
        if (AuthenticationState._isSigningIn) { return undefined; }

        const controller = new AbortController();
        let sessionPublished = false;
        try {
            AuthenticationState._isSigningIn = true;
            AuthenticationState._signInAbortController = controller;
            Perf.beginSession('interactive sign-in');
            AuthenticationState._notifyBeforeSignIn();

            if (switching) {
                await AuthenticationState._signOut(controller.signal);
                if (controller.signal.aborted) { return undefined; }
            }
            // Keep a targeted session out of the shared provider until sign-in
            // confirms the requested identity. A cancelled request may still complete in VS Code.
            const graphAuth = target ? new GraphAuthProvider(target.tenantId) : GraphAuthProvider.getInstance();
            const hint = target && { id: target.id, label: target.username };
            const session = await AuthenticationState._raceWithAbort(
                graphAuth.signIn(undefined, hint),
                controller.signal,
                AuthenticationState._SIGN_IN_TIMEOUT_MS
            );
            if (controller.signal.aborted) { return undefined; }

            const decodedToken = decodeJwt(session.accessToken);
            if (target) {
                const tenant = guidSchema.safeParse(decodedToken.tid);
                if (!tenant.success) {
                    throw new Error(vscode.l10n.t('Microsoft sign-in did not identify a tenant. Try switching again.'));
                }
                if (tenant.data.toLowerCase() === AuthenticationState._MICROSOFT_CONSUMER_TENANT_ID) {
                    throw new Error(vscode.l10n.t('SharePoint Embedded requires a Microsoft 365 work or school account.'));
                }
                GraphAuthProvider.useSignedInProvider(graphAuth, tenant.data);
                ARMAuthProvider.getInstance(tenant.data);
            }

            const account: AuthenticatedAccount = {
                id: session.account.id,
                username: session.account.label,
                name: decodedToken.name,
                tenantId: decodedToken.tid || 'unknown',
                domain: AuthenticationState._extractDomain(session.account.label),
                isGlobalAdmin: checkJwtForGlobalAdmin(decodedToken)
            };

            AuthenticationState._currentAccount = account;
            sessionPublished = true;

            // Wait for the tree listener to set spe:isLoggedIn before clearing
            // isLoggingIn so the welcome view does not flash.
            await AuthenticationState._notifySignIn(account, controller.signal);
            if (controller.signal.aborted) { return undefined; }
            vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', false);

            return account;
        } catch (error) {
            // Cancellation already cleared the session and UI. A new switch may
            // have started, so the old attempt must not perform failure cleanup.
            if (controller.signal.aborted) { return undefined; }
            console.error('Sign in failed:', error);
            if (switching) {
                AuthenticationState._resetProviders();
                AuthenticationState._currentAccount = undefined;
                if (sessionPublished) { AuthenticationState._notifySignOut(); }
                vscode.commands.executeCommand('setContext', 'spe:isLoggedIn', false);
                vscode.commands.executeCommand('setContext', 'spe:isAdmin', false);
            }
            AuthenticationState._notifySignInFailed();
            vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', false);
            throw error;
        } finally {
            if (AuthenticationState._signInAbortController === controller) {
                AuthenticationState._isSigningIn = false;
                AuthenticationState._signInAbortController = undefined;
                // The dev tree keeps fetching as it becomes visible.
                Perf.endSessionWhenIdle();
            }
        }
    }

    /**
     * Cancel an in-flight sign-in operation.
     * Clears the published session and prevents unfinished work from updating the UI.
     */
    public static cancelSignIn(): void {
        if (!AuthenticationState._abortSignIn()) { return; }
        AuthenticationState._resetProviders();
        AuthenticationState._currentAccount = undefined;
        AuthenticationState._notifySignInFailed();
        vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', false);
        vscode.commands.executeCommand('setContext', 'spe:isLoggedIn', false);
        // Compat: clear spe:isAdmin for stale cached package.json from <= 1.0.2
        vscode.commands.executeCommand('setContext', 'spe:isAdmin', false);
    }

    private static _abortSignIn(): boolean {
        const controller = AuthenticationState._signInAbortController;
        if (!controller) { return false; }
        // Release the lock without waiting for the old authentication or tree load.
        AuthenticationState._signInAbortController = undefined;
        AuthenticationState._isSigningIn = false;
        controller.abort();
        Perf.endSessionWhenIdle();
        return true;
    }

    /**
     * Race a promise against an AbortSignal and an optional timeout.
     * Rejects with an appropriate error if cancelled or timed out.
     */
    private static _raceWithAbort<T>(
        promise: Promise<T>,
        signal: AbortSignal,
        timeoutMs?: number
    ): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            // Already aborted
            if (signal.aborted) {
                reject(new Error('Sign-in was cancelled'));
                return;
            }

            let timeoutId: ReturnType<typeof setTimeout> | undefined;

            const onAbort = () => {
                if (timeoutId) { clearTimeout(timeoutId); }
                reject(new Error('Sign-in was cancelled'));
            };
            signal.addEventListener('abort', onAbort, { once: true });

            if (timeoutMs) {
                timeoutId = setTimeout(() => {
                    signal.removeEventListener('abort', onAbort);
                    AuthenticationState.cancelSignIn();
                    vscode.window.showErrorMessage('Sign-in timed out. Please try again.');
                    reject(new Error('Sign-in timed out'));
                }, timeoutMs);
            }

            promise.then(
                (value) => {
                    if (timeoutId) { clearTimeout(timeoutId); }
                    signal.removeEventListener('abort', onAbort);
                    resolve(value);
                },
                (err) => {
                    if (timeoutId) { clearTimeout(timeoutId); }
                    signal.removeEventListener('abort', onAbort);
                    reject(err);
                }
            );
        });
    }

    /**
     * Sign in targeting a specific tenant.
     * Resets the auth provider to force tenant-scoped authentication,
     * then performs a normal sign-in flow.
     */
    public static async signInToTenant(tenantId: string): Promise<AuthenticatedAccount | undefined> {
        // Reset every auth singleton so none keeps a session/config pinned to the
        // previous tenant. Without this, ARM and per-app (FileStorageContainer)
        // calls could continue against the old tenant after a deep-link switch.
        if (AuthenticationState._isSigningIn) { return undefined; }
        AuthenticationState._resetProviders();
        GraphAuthProvider.getInstance(tenantId);
        ARMAuthProvider.getInstance(tenantId);
        return await AuthenticationState.signIn();
    }

    private static _resetProviders(): void {
        GraphAuthProvider.resetInstance(); // also resets GraphProvider
        ARMAuthProvider.resetInstance();
        AppAuthProviderFactory.clearAll();
        clearPendingCreatedContainers();
    }

    /**
     * Sign out
     */
    public static async signOut(): Promise<void> {
        // Unlike the sign-out step inside a switch, an explicit sign-out
        // must prevent the pending authentication or tree load from publishing.
        const aborted = AuthenticationState._abortSignIn();
        await Promise.all([
            AuthenticationState._signOut(),
            aborted ? vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', false) : undefined,
        ]);
    }

    private static async _signOut(signal?: AbortSignal): Promise<void> {
        try {
            const graphAuth = GraphAuthProvider.getInstance();
            await graphAuth.signOut();
            if (signal?.aborted) { return; }

            AuthenticationState._resetProviders();

            AuthenticationState._currentAccount = undefined;

            // Notify listeners so they can empty the tree.
            AuthenticationState._notifySignOut();

            // Compat: clear spe:isAdmin for stale cached package.json from <= 1.0.2
            vscode.commands.executeCommand('setContext', 'spe:isAdmin', false);
            // Leave isLoggingIn set during a switch to suppress the welcome view.
            await vscode.commands.executeCommand('setContext', 'spe:isLoggedIn', false);
            if (signal?.aborted) { return; }
            // Signed out — the welcome view should offer sign-in (not "Loading...").
            AuthenticationState._setSignInReady(true);

        } catch (error) {
            console.error('Sign out failed:', error);
            throw error;
        }
    }

    /**
     * Check if currently signing in
     */
    public static isSigningIn(): boolean {
        return AuthenticationState._isSigningIn;
    }

    /**
     * Subscribe to authentication state changes
     */
    public static subscribe(listener: AuthStateChangeListener): void {
        AuthenticationState._listeners.push(listener);
    }

    /**
     * Unsubscribe from authentication state changes
     */
    public static unsubscribe(listener: AuthStateChangeListener): void {
        const index = AuthenticationState._listeners.indexOf(listener);
        if (index > -1) {
            AuthenticationState._listeners.splice(index, 1);
        }
    }

    /**
     * Initialize authentication state (check if already signed in)
     */
    public static async initialize(): Promise<void> {
        // Mark sign-in as in progress so a manual `signIn()` triggered during
        // startup (e.g. an errant click) no-ops instead of running a second,
        // conflicting sign-in flow. Reset in the finally below.
        AuthenticationState._isSigningIn = true;
        Perf.beginSession('startup session restore');
        try {
            const isSignedIn = await AuthenticationState.isSignedIn();
            if (isSignedIn) {
                const account = await AuthenticationState.getCurrentAccount();
                if (account) {
                    AuthenticationState._currentAccount = account;
                    // Notify listeners so the extension.ts subscriber loads
                    // tree data, sets isLoggedIn, and calls showReady() on the
                    // account node. Without this, M365AccountNode stays on the
                    // spinner because initialize() bypasses signIn().
                    AuthenticationState._notifyBeforeSignIn();
                    await AuthenticationState._notifySignIn(account);
                    vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', false);
                    // Signed in — the dev tree takes over; keep the sign-in prompt hidden.
                    AuthenticationState._setSignInReady(false);
                    return;
                }
            }
            // Concluded there is no usable account — now (and only now) reveal
            // the sign-in prompt. Doing this only on a definitive "no account"
            // result is what prevents the prompt from flashing during restore.
            AuthenticationState._setSignInReady(true);
        } catch (error) {
            console.error('Failed to initialize authentication state:', error);
            vscode.commands.executeCommand('setContext', 'spe:isLoggedIn', false);
            vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', false);
            // Compat: clear spe:isAdmin for stale cached package.json from <= 1.0.2
            vscode.commands.executeCommand('setContext', 'spe:isAdmin', false);
            // Auth check failed — let the user sign in manually.
            AuthenticationState._setSignInReady(true);
        } finally {
            AuthenticationState._isSigningIn = false;
            // Tree loading continues past this point — close on an idle window so the
            // summary covers the whole restore-to-populated-tree path.
            Perf.endSessionWhenIdle();
        }
    }

    /**
     * Force refresh current account information
     */
    public static async refreshAccount(): Promise<AuthenticatedAccount | undefined> {
        AuthenticationState._currentAccount = undefined;
        return await AuthenticationState.getCurrentAccount();
    }

    /**
     * Extract tenant domain from username email (e.g., user@contoso.onmicrosoft.com -> contoso)
     */
    private static _extractDomain(username: string): string {
        const atIndex = username.indexOf('@');
        if (atIndex === -1) return '';
        const fullDomain = username.substring(atIndex + 1);
        const dotIndex = fullDomain.indexOf('.');
        if (dotIndex !== -1) {
            return fullDomain.substring(0, dotIndex);
        }
        return fullDomain;
    }

    // Notification methods
    private static _setSignInReady(ready: boolean): void {
        // Reveal (true) or hide (false) the welcome sign-in prompt. Set true
        // ONLY once we've concluded there is no signed-in account, so it never
        // flashes while a session is still being restored at startup.
        vscode.commands.executeCommand('setContext', 'spe:signInReady', ready);
    }

    private static _notifyBeforeSignIn(): void {
        // Notify listeners BEFORE setting isLoggingIn — listeners lock the
        // dev tree to return [] so stale items never flash when it becomes visible.
        [...AuthenticationState._listeners].forEach(listener => {
            if (listener.onBeforeSignIn) {
                listener.onBeforeSignIn();
            }
        });
        // A sign-in is starting — hide the sign-in prompt.
        AuthenticationState._setSignInReady(false);
        vscode.commands.executeCommand('setContext', 'spe:isLoggingIn', true);
    }

    private static async _notifySignIn(account: AuthenticatedAccount, signal?: AbortSignal): Promise<void> {
        try {
            await AccountDirectory.getInstance().remember(account);
        } catch {
            if (signal?.aborted) { return; }
            void vscode.window.showWarningMessage(vscode.l10n.t('Could not save this account to the switcher. Try signing in again to save it.'));
        }
        const promises: (void | Promise<void>)[] = [];
        for (const listener of [...AuthenticationState._listeners]) {
            if (signal?.aborted) { break; }
            if (listener.onSignIn) {
                promises.push(listener.onSignIn(account, signal));
            }
        }
        await Promise.all(promises);
    }

    private static _notifySignInFailed(): void {
        [...AuthenticationState._listeners].forEach(listener => {
            if (listener.onSignInFailed) {
                listener.onSignInFailed();
            }
        });
        // Sign-in didn't complete — show the sign-in prompt.
        AuthenticationState._setSignInReady(true);
    }

    private static _notifySignOut(): void {
        [...AuthenticationState._listeners].forEach(listener => {
            if (listener.onSignOut) {
                listener.onSignOut();
            }
        });
    }
}