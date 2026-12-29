/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as Graph from '@microsoft/microsoft-graph-client';
import { GraphAuthProvider } from '../Auth';
import { ApplicationService } from './ApplicationService';
import { ContainerTypeService } from './ContainerTypeService';
import { ContainerTypeRegistrationService } from './ContainerTypeRegistrationService';
import { ContainerTypeAppPermissionGrantService } from './ContainerTypeAppPermissionGrantService';
import { ContainerService } from './ContainerService';
import { UserService } from './UserService';
import { GraphPerfMiddleware } from './GraphPerfMiddleware';
import { createGraphMiddlewareChain } from './graphMiddleware';

/**
 * Singleton provider for Microsoft Graph API operations
 * Handles applications, container types, registrations, and app permission grants
 */
export class GraphProvider {
    private static _instance: GraphProvider | undefined;

    private _client: Graph.Client;
    private _applicationService: ApplicationService;
    private _containerTypeService: ContainerTypeService;
    private _registrationService: ContainerTypeRegistrationService;
    private _appPermissionGrantService: ContainerTypeAppPermissionGrantService;
    private _containerService: ContainerService;
    private _userService: UserService;

    private constructor(private _authProvider: GraphAuthProvider) {
        this._client = Graph.Client.initWithMiddleware({
            middleware: GraphProvider._buildMiddlewareChain(_authProvider)
        });

        // Initialize services
        this._applicationService = new ApplicationService(this._client);
        this._containerTypeService = new ContainerTypeService(this._client);
        this._registrationService = new ContainerTypeRegistrationService(this._client);
        this._appPermissionGrantService = new ContainerTypeAppPermissionGrantService(this._client);
        this._containerService = new ContainerService(this._client);
        this._userService = new UserService(this._client);
    }

    /**
     * The shared chain (auth → retry → redirect → telemetry → installation ID → http) with a
     * timing middleware in front, so `Perf` sees the full wall time of every request
     * including retries. Built explicitly because `Client.init({ authProvider })`
     * rejects a client that supplies both an auth provider and a custom chain.
     */
    private static _buildMiddlewareChain(authProvider: GraphAuthProvider): Graph.Middleware[] {
        const sdkAuthProvider = new Graph.CustomAuthenticationProvider(authProvider.getAuthHandler());
        return [new GraphPerfMiddleware(), ...createGraphMiddlewareChain(sdkAuthProvider)];
    }

    /**
     * Get or create the singleton instance of GraphProvider
     * Uses the GraphAuthProvider singleton to ensure consistent authentication
     */
    public static getInstance(): GraphProvider {
        if (!GraphProvider._instance) {
            // Always use the GraphAuthProvider singleton to ensure session consistency
            const authProvider = GraphAuthProvider.getInstance();
            GraphProvider._instance = new GraphProvider(authProvider);
        }
        return GraphProvider._instance;
    }

    /**
     * Reset the singleton instance (useful for testing)
     */
    public static resetInstance(): void {
        GraphProvider._instance = undefined;
    }

    /**
     * Application operations
     */
    public get applications(): ApplicationService {
        return this._applicationService;
    }

    /**
     * Container Type operations
     */
    public get containerTypes(): ContainerTypeService {
        return this._containerTypeService;
    }

    /**
     * Container Type Registration operations
     */
    public get registrations(): ContainerTypeRegistrationService {
        return this._registrationService;
    }

    /**
     * App Permission Grant operations
     */
    public get appPermissionGrants(): ContainerTypeAppPermissionGrantService {
        return this._appPermissionGrantService;
    }

    /**
     * Container operations
     */
    public get containers(): ContainerService {
        return this._containerService;
    }

    /**
     * Tenant user lookups (v1.0 /users)
     */
    public get users(): UserService {
        return this._userService;
    }

    /**
     * Get the underlying Graph client for advanced operations
     */
    public get client(): Graph.Client {
        return this._client;
    }
}