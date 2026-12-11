/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/* eslint-disable @typescript-eslint/naming-convention */
import { CancelSignIn as _CancelSignIn } from './Accounts/CancelSignIn';
import { SwitchAccount as _SwitchAccount } from './Accounts/SwitchAccount';
import { EditAccountLabel as _EditAccountLabel } from './Accounts/EditAccountLabel';
import { SortAccountsByAdmin as _SortAccountsByAdmin, SortAccountsByLabel as _SortAccountsByLabel } from './Accounts/SortAccounts';
import { CopyContainerTypeId as _CopyContainerTypeId } from './ContainerType/CopyContainerTypeId';
import { CopyOwningTenantId as _CopyOwningTenantId} from './ContainerType/CopyOwningTenantId';
import { CopyPostmanConfig as _CopyPostmanConfig } from './App/Postman/CopyPostmanConfig';
import { CopySubscriptionId as _CopySubscriptionId } from './ContainerType/CopySubscriptionId';
import { CreateContainer as _CreateContainer } from './Containers/CreateContainer';
import { CreatePostmanConfig as _CreatePostmanConfig } from './App/Postman/CreatePostmanConfig';
import { CreateContainerType as _CreateContainerType } from './ContainerTypes/CreateContainerType';
import { CreateTrialContainerType as _CreateTrialContainerType } from './ContainerTypes/CreateTrialContainerType';
import { CreatePaidContainerType as _CreatePaidContainerType } from './ContainerTypes/CreateStandardContainerType';
import { DeleteContainerType as _DeleteContainerType } from './ContainerType/DeleteContainerType';
import { AttachBilling as _AttachBilling } from './ContainerType/AttachBilling';
import { LearnMoreDiscoverability as _LearnMoreDiscoverability } from './ContainerType/Configuration/LearnMoreDiscoverability';
import { EnableContainerTypeDiscoverability as _EnableContainerTypeDiscoverability } from './ContainerType/Configuration/EnableContainerTypeDiscoverability';
import { DisableContainerTypeDiscoverability as _DisableContainerTypeDiscoverability } from './ContainerType/Configuration/DisableContainerTypeDiscoverability';
import { ExportPostmanConfig as _ExportPostmanConfig } from './App/Postman/ExportPostmanConfig';
import { GetOrCreateApp as _GetOrCreateApp } from './Apps/GetOrCreateApp';
import { Refresh as _Refresh } from './Refresh';
import { RegisterOnLocalTenant as _RegisterOnLocalTenant } from './ContainerType/RegisterOnLocalTenant';
import { GrantExtensionAppPermissions as _GrantExtensionAppPermissions } from './ContainerType/GrantExtensionAppPermissions';
import { GetLocalAdminConsent as _GetLocalAdminConsent } from './App/GetLocalAdminConsent';
import { RenameContainerType as _RenameContainerType } from './ContainerType/RenameContainerType';
import { SignIn as _SignIn } from './Accounts/SignIn';
import { SignOut as _SignOut } from './Accounts/SignOut';
import { ViewInAzure as _ViewInAzure } from './App/ViewInAzure';
import { ViewContainerTypeProperties as _ViewContainerTypeProperties } from './ContainerType/ViewContainerTypeProperties';
import { BrowseGraphExplorer as _BrowseGraphExplorer } from './ContainerType/BrowseGraphExplorer';
import { OpenStorageExplorer as _OpenStorageExplorer } from './ContainerType/OpenStorageExplorer';
import { RenameContainer as _RenameContainer } from './Container/RenameContainer';
import { EditContainerDescription as _EditContainerDescription } from './Container/EditContainerDescription';
import { RecycleContainer as _RecycleContainer } from './Container/RecycleContainer';
import { CopyContainerId as _CopyContainerId } from './Container/CopyContainerId';
import { ViewContainerProperties as _ViewContainerProperties } from './Container/ViewContainerProperties';
import { DeleteContainer as _DeleteContainer } from './RecycledContainer/DeleteContainer';
import { RenameApp as _RenameApp } from './App/RenameApp';
import { CloneDotNetSampleApp as _CloneDotNetSampleApp } from './App/Samples/CloneDotNetSampleApp';
import { CloneReactSampleApp as _CloneReactSampleApp } from './App/Samples/CloneReactSampleApp';
import { OpenPostmanDocumentation as _OpenPostmanDocumentation } from './App/Postman/OpenPostmanDocumentation';
import { CopyAppId as _CopyAppId } from './App/CopyAppId';
import { RestoreContainer as _RestoreContainer } from './RecycledContainer/RestoreContainer'; 
import { GetorCreateGuestApp as _GetOrCreateGuestApp } from './GuestApps/GetorCreateGuestApp';
import { AddGraphExplorerPermissions as _AddGraphExplorerPermissions } from './GuestApps/AddGraphExplorerPermissions';
import { AddConnectorPermissions as _AddConnectorPermissions } from './GuestApps/AddConnectorPermissions';
import { AddExtensionPermissions as _AddExtensionPermissions } from './GuestApps/AddExtensionPermissions';
import { CopyRecycledContainerId as _CopyRecycledContainerId } from './RecycledContainer/CopyContainerId';
import { EditGuestAppPermissions as _EditGuestAppPermissions } from './GuestApps/EditGuestAppPermissions';
import { RemoveGuestApp as _RemoveGuestApp } from './GuestApps/RemoveGuestApp';
import { OpenSharePointAdminCenter as _OpenSharePointAdminCenter, OpenSharePointSite as _OpenSharePointSite } from './Tenant/OpenSharePointLinks';

export namespace Commands {
  export const SignIn = _SignIn;
  export const SignOut = _SignOut;
  export const SwitchAccount = _SwitchAccount;
  export const EditAccountLabel = _EditAccountLabel;
  export const SortAccountsByAdmin = _SortAccountsByAdmin;
  export const SortAccountsByLabel = _SortAccountsByLabel;
  export const CancelSignIn = _CancelSignIn;
  export const CreateContainerType = _CreateContainerType;
  export const CreateTrialContainerType = _CreateTrialContainerType;
  export const CreatePaidContainerType = _CreatePaidContainerType;
  //export const RegisterContainerType = _RegisterContainerType;
  export const DeleteContainerType = _DeleteContainerType;
  export const CreateContainer = _CreateContainer;
  export const Refresh = _Refresh;

  // Container Type Commands
  export const CopyContainerTypeId = _CopyContainerTypeId;
  export const CopyOwningTenantId = _CopyOwningTenantId;
  export const CopySubscriptionId = _CopySubscriptionId;
  export const ViewContainerTypeProperties = _ViewContainerTypeProperties;
  export const BrowseGraphExplorer = _BrowseGraphExplorer;
  export const OpenSharePointAdminCenter = _OpenSharePointAdminCenter;
  export const OpenSharePointSite = _OpenSharePointSite;
  export const OpenStorageExplorer = _OpenStorageExplorer;
  export const RegisterOnLocalTenant = _RegisterOnLocalTenant;
  export const GrantExtensionAppPermissions = _GrantExtensionAppPermissions;
  export const RenameContainerType = _RenameContainerType;
  export const LearnMoreDiscoverability = _LearnMoreDiscoverability;
  export const EnableContainerTypeDiscoverability = _EnableContainerTypeDiscoverability;
  export const DisableContainerTypeDiscoverability = _DisableContainerTypeDiscoverability;
  export const AttachBilling = _AttachBilling;

  // Apps Commands
  export const GetOrCreateApp = _GetOrCreateApp;
export const GetOrCreateGuestApp = _GetOrCreateGuestApp;
  export const AddGraphExplorerPermissions = _AddGraphExplorerPermissions;
  export const AddConnectorPermissions = _AddConnectorPermissions;
  export const AddExtensionPermissions = _AddExtensionPermissions;

  // App Commands
  export const CreatePostmanConfig = _CreatePostmanConfig;
  export const CopyPostmanConfig = _CopyPostmanConfig;
  export const ExportPostmanConfig = _ExportPostmanConfig;
  export const GetLocalAdminConsent = _GetLocalAdminConsent;
  export const ViewInAzure = _ViewInAzure;
  export const RenameApp = _RenameApp;
  export const CloneDotNetSampleApp = _CloneDotNetSampleApp;
  export const CloneReactSampleApp = _CloneReactSampleApp;
  export const OpenPostmanDocumentation = _OpenPostmanDocumentation;
  export const CopyAppId = _CopyAppId;
  export const EditGuestAppPermissions = _EditGuestAppPermissions;
  export const RemoveGuestApp = _RemoveGuestApp;

  // Container Commands
  export const RenameContainer = _RenameContainer;
  export const EditContainerDescription = _EditContainerDescription;
  export const RecycleContainer = _RecycleContainer;
  export const CopyContainerId = _CopyContainerId;
  export const ViewContainerProperties = _ViewContainerProperties;

  // Recycled Container Commands
  export const CopyRecycledContainerId = _CopyRecycledContainerId;
  export const DeleteContainer = _DeleteContainer;
  export const RestoreContainer = _RestoreContainer;
}
