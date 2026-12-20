# SharePoint Embedded for Visual Studio Code

The SharePoint Embedded Visual Studio Code extension helps developers create, configure, and manage SharePoint Embedded resources from Visual Studio Code, including container types that use trial, standard, or direct-to-customer billing.

> [!IMPORTANT]
> To start building with SharePoint Embedded you will need a Microsoft 365 tenant.
> If you do not already have a tenant, you can get your own tenant with the [Microsoft 365 Developer Program](https://developer.microsoft.com/microsoft-365/dev-program), [Microsoft Customer Digital Experience](https://cdx.transform.microsoft.com/), or create a free trial of an [Microsoft 365 E3 license](https://www.microsoft.com/microsoft-365/enterprise/microsoft365-plans-and-pricing).

## Install SharePoint Embedded for Visual Studio Code

1. Open a new window in [Visual Studio Code](https://code.visualstudio.com/) and navigate to "**Extensions**" on the activity bar.
1. Search "SharePoint Embedded" in the Extensions view. You can also view the extension in [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=SharepointEmbedded.ms-sharepoint-embedded-vscode-extension).
1. Select **"Install"** and the SharePoint Embedded icon will appear on the activity bar.
1. Select the icon to open the SharePoint Embedded view and create a container type with the billing method you need.

### Install or update SharePoint Embedded MCP

In VS Code 1.101 or later, the extension registers **SharePoint Embedded** with GitHub Copilot Chat. You can use the bundled server without installing npm, or install the latest npm release without waiting for an extension update:

1. Select **Install / Update SPE MCP** in the SharePoint Embedded welcome view, or run **SharePoint Embedded: Install / Update SPE MCP** from the Command Palette.
2. Review the current version and the version npm marks as `latest`. Select the offered version to install it, or press **Escape** to keep your current setup. Installation requires `npm` and a compatible `node` executable on the VS Code extension host's `PATH` (on the remote host for remote workspaces). The installer checks the Node.js version SPE MCP will launch with, which may differ from the version npm uses.
3. After installation, use **MCP: List Servers** to start or restart **SharePoint Embedded** and review any VS Code trust prompt. The install action doesn't start the server, sign you in, or grant permissions. Sign in to the Azure CLI with `az login --allow-no-subscriptions` before using bootstrap-mode provisioning tools.

The action uses npm on the extension host for both the lookup and download, honoring its user/global configuration and environment, including proxies and certificates. For `@microsoft/spe-mcp`, npm's `@microsoft:registry` takes precedence over `registry`. To use a different registry for SPE MCP and as the default registry for its dependencies, set `sharepointEmbedded.speMcp.registry` in VS Code's user settings (remote settings if applicable). Dependencies with an npm scope-specific registry still use that registry. Leave the extension setting blank to follow npm for the entire install. Use a registry you trust; specify an HTTP(S) registry URL without credentials and configure registry authentication in npm, not in VS Code settings. Workspace `.npmrc` files aren't used for this extension-wide installation. The downloaded package must match the SHA-512 integrity value advertised by the registry for the offered release. Registries that publish only a SHA-1 `shasum` (as some Azure Artifacts upstream proxies do) are verified against that value instead, as npm does.

No configuration migration is required for the bundled server. The action installs the selected version in the extension's storage and reuses the same VS Code server entry. VS Code's MCP install link would create a separate entry rather than update this extension-provided one. The action doesn't edit user or workspace MCP configuration or touch separately configured servers. If you already configured another SPE MCP server manually, use **MCP: List Servers** to manage that entry separately. Cancelling or a failed install leaves the previous selection in place. An installed version stays selected across extension updates, and npm is checked only when you invoke the action. If another VS Code window still shows the previous version, reload that window before using the new one.

### Sign in

To use the extension, you must sign into a Microsoft 365 tenant.

If you don't already have a tenant, you can get a tenant through the [Microsoft 365 Developer Program](https://developer.microsoft.com/microsoft-365/dev-program), [Microsoft Customer Digital Experience](https://cdx.transform.microsoft.com/), or create a free trial of an [Microsoft 365 E3 license](https://www.microsoft.com/en-us/microsoft-365/enterprise/microsoft365-plans-and-pricing).

![Install](./readme-images/n2vsx-signin.png)

In **SharePoint Embedded > Account**, select an account row to switch to it. An account
with no known tenant shows only its admin UPN until you sign in to it. Right-click a row
and choose **Edit Label...** to give it a name, or clear the label to remove it. Use
**Sort Accounts...** in the Account pane's **...** menu to order the other accounts by
admin or by label; the signed-in account stays at the top. The extension remembers labels
and signed-in account/tenant pairs across restarts.

## Open a container from another application

With VS Code and this extension installed, an **Open in VS Code** button can link to:

```text
vscode://sharepointembedded.ms-sharepoint-embedded-vscode-extension/{tenantId}/{containerTypeId}?action=open&view=storage&containerId={urlEncodedContainerId}
```

Use the target tenant's Microsoft Entra tenant GUID, the container type GUID (not the owning
application/client ID), and `encodeURIComponent(containerId)` for the individual container ID.
The extension signs in or prompts to switch tenants, then opens Storage Explorer at that
container's root. An already-open panel navigates to the requested container. Registration,
billing, and extension-app permissions still apply; the link does not grant access or create
resources. Missing or inaccessible containers show an error with a retry action.

`containerId` is optional. Omit it to open Storage Explorer at the container type's list of containers:

```text
vscode://sharepointembedded.ms-sharepoint-embedded-vscode-extension/{tenantId}/{containerTypeId}?action=open&view=storage
```

Links without `view` retain the existing tree-only behavior:

```text
vscode://sharepointembedded.ms-sharepoint-embedded-vscode-extension/{tenantId}/{containerTypeId}?action=open
```

## Create a standard billed container type

Once signed in, you are prompted to create a [container type](https://learn.microsoft.com/en-us/sharepoint/dev/embedded/concepts/app-concepts/containertypes). A container type lets you start calling SharePoint Embedded APIs and building applications using SharePoint Embedded. For production and line-of-business development, create a **standard** billed container type so usage is billed to the organization that owns the app.

![home screen](./readme-images/n4vsx-home-screen.png)

- Select **Create Container Type**
- Select **standard** as the billing method. The extension will attach Azure billing by using a subscription and resource group that your account can access.

![select billing type](./readme-images/n5-billing-type.png)

- Follow the prompts to name your container type. You can change your container type name later on.

![create container type](./readme-images/n5a-name-ct.png)

## Create a Microsoft Entra ID App

Every container type is owned by a Microsoft Entra ID application. When creating a container type, you can create a new Microsoft Entra ID application or pick one of your existing applications as the owning application. Learn more about SharePoint Embedded [app architecture](https://learn.microsoft.com/en-us/sharepoint/dev/embedded/concepts/app-concepts/app-architecture).

- Follow the prompts to name your new Entra application or select an existing application ID

![Create App](./readme-images/n6aname-app.png)

> [!NOTE]
> If you choose an existing application, the extension will update that app's configuration settings for it to work with both SharePoint Embedded and this extension. Doing this is NOT recommended on production applications.

After your container type is created and your application is configured, you'll be able to view your Local tenant registration as a tree in the left nav-bar.

## Configure standard billing

Standard container types require an Azure billing account. After the container type is created, the extension walks you through the Azure setup:

- Pick an Azure subscription that your account can access. You need Owner or Contributor permissions on the subscription.
- Pick a resource group where the Microsoft Syntex billing account will be created.
- The extension registers the **Microsoft.Syntex** provider and provisions the billing account for the container type.

![select subscription](./readme-images/n5b-standard-subscription.png)

![select resource group](./readme-images/n5c-standard-resource-group.png)

![standard billing attached](./readme-images/n5d-standard-billing-attached.png)

If you skip billing setup or do not have the required Azure permissions, the container type remains visible in the tree with **Billing not set up**. Right-click the container type and select **Attach billing** when you are ready to finish setup.

![attach billing](./readme-images/n5f-attach-billing.png)

## Other billing methods

The extension also supports **trial** container types for evaluation and **directToCustomer** container types for user-org billing. Trial container types do not require billing setup and expire after 30 days. Direct-to-customer container types do not use the Azure subscription flow in the owning organization; billing is configured by a Global Administrator in the consuming tenant. The extension prompts you to open the Microsoft 365 admin center pay-as-you-go billing setup.

![direct-to-customer billing setup](./readme-images/n5e-direct-to-customer-billing.png)

## Register your container type

After creating your container type, you'll need to register that container type on your local tenant. Learn more about container type [registration](https://learn.microsoft.com/en-us/sharepoint/dev/embedded/concepts/app-concepts/register-api-documentation).

- Follow the prompts and select **'Register on local tenant'** on the lower right corner of the VS Code window
- If you don't see the prompt, you can right-click on your `<container-type-name>` and select **Register** from the menu

![register](./readme-images/n7aregister-ct.png)

## Create your first container

With your container type registered, you can now create your first container. Only five containers of container type can be created to upload and manage content.

- Right-click on the **Containers** drop-down from the tree in the left nav-bar and select **Create container**
- Enter a name for the container you would like to create

![create container](./readme-images/n10acreate-container.png)
![name container](./readme-images/n11aname-first-cont.png)

## Recycling Containers

You can also recycle and recover containers within the extension.

![recycle containers](./readme-images/n12arecycle-cont.png)

![final home page](./readme-images/n13a-final-home-page.png)

## Load Sample App

With your container type created and billing configured, you can use the extension to load one of the SharePoint Embedded sample apps and automatically populate the runtime configuration file with the details of your Microsoft Entra ID app and container type.

![Load Sample App](./readme-images/n15vsxsa-c.png)

## Export Postman or Bruno Environment

The [SharePoint Embedded API client collections](https://github.com/microsoft/SharePoint-Embedded-Samples/tree/main/Tools/api-clients) for Postman and Bruno allow you to explore and call the SharePoint Embedded APIs. The collections require an environment file with variables used for authentication and various identifiers. This extension automates the generation of this populated environment file so you can import it and immediately call the SharePoint Embedded APIs.

The exported environment sets `GraphUrl` to `https://graph.microsoft.com` because each request adds `/v1.0` or `/beta` itself. It also sets `CallbackUrl` to `https://oauth.pstmn.io/v1/callback`, a Web redirect URI the extension offers to add to your app registration; the collections' OAuth settings use this variable. In Bruno, download the collection file and import it with **Import Collection** > **File**. Importing the raw GitHub URL can fail with "Unknown collection format".

For **trial** container types, exporting or copying the environment also offers **Grant consent**. It adds the delegated permissions the collections request (`FileStorageContainer.Selected`, `FileStorageContainerType.Manage.All`, `FileStorageContainerTypeReg.Manage.All`, `Files.Read.All` for search, and `offline_access`) to the app registration, then opens a tenant-wide admin consent page for exactly those permissions. After an administrator accepts, the collections' folders no longer show a consent page. Some tenants block admin consent by policy; the export continues either way.

![Export Postman Environment](./readme-images/n14postman-c.png)
