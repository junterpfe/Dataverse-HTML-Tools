# Dataverse HTML Tools Suite

`Dataverse HTML Tools Suite` is the combined installation option for all repository tools. It includes the `Admin Tools` model-driven app, nine HTML web resources, and dedicated User and Team forms.

## Included experience

- `Admin Tools` model-driven app.
- Default User and Team list views.
- `Admin Tools User` form, preserving standard tabs and adding `Effective Security Roles` and `User Record Access`.
- `Admin Tools Team` form, preserving standard tabs and adding `Team Role and People Manager`.
- Standalone navigation pages for Flow Dependency Viewer, Role Table Permission Copier, and Solution Service Inspector.
- Standalone navigation page for Business Unit Configuration.
- Standalone navigation page for Connection Health Audit.
- Standalone navigation page for Unmanaged Solution Cleanup.

Business Unit Configuration filters and sorts users, previews batch business-unit moves, calls the supported Dataverse `SetBusinessSystemUser` action, requires a record-reassignment principal, and can optionally clone destination-business-unit role matches and owner-team memberships from a source user. Access-team memberships and record-specific grants are not copied.

Connection Health Audit creates a Dataverse audit request, invokes the included Power Apps for Makers collector flow, and displays connection status and authentication errors without a file download/upload step. Configure the Suite's `Connection Health Audit - Dataverse` and `Connection Health Audit - Power Apps for Makers` connection references after import.

Unmanaged Solution Cleanup separates membership removal from environment deletion. Version 2 requires a complete direct/implicit impact plan, explicit approval for affected non-Default unmanaged solutions, and confirmation bound to the environment hostname. System-table selection only discovers custom candidates; it grants no deletion authority. Managed memberships, incomplete evidence, and unsafe dependency graphs block deletion. Browser-local journals preserve partial outcomes for explicit reconciliation and newly approved remaining-work plans. This is not a transaction, backup, central audit trail, or proof that runtime/external references are absent. See the [cleanup safety and recovery contract](../unmanaged-solution-cleanup/README.md).

The included User tool supports direct-role, owner-team, and optional record-specific access-team copying with `Add` and `Clone` modes. The User and Team tools identify group-backed Dataverse teams and link available Entra group IDs to the correct Commercial, GCC, GCC High, or DoD Entra admin center.

Team Role and People Manager can copy the open team's roles to multiple eligible teams in the same business unit. **Add roles** retains destination roles; **Replace roles** removes roles absent from the source after required additions succeed. Both modes require confirmation and report per-team results.

## Install

Import one archive from [`packages/dataverse-html-tools-suite`](../../packages/dataverse-html-tools-suite):

- `DataverseHTMLToolsSuite_managed.zip` for a managed deployment.
- `DataverseHTMLToolsSuite.zip` for development or customization.

After import, publish customizations if Dataverse prompts for it, then grant users access to the `Admin Tools` app and required Dataverse privileges. The tools execute using the signed-in user's permissions.

## Build

Run `npm ci` in `..\unmanaged-solution-cleanup` first, then build `solution/DataverseHTMLToolsSuite.cdsproj` in Release configuration. The build typechecks and regenerates the cleanup web resource and produces managed and unmanaged solution ZIPs.