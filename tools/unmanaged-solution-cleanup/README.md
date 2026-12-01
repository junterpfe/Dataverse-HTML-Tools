# Unmanaged Solution Cleanup

## Purpose

Unmanaged Solution Cleanup inspects components in a selected unmanaged Dataverse solution and provides two separate cleanup actions:

- **Remove from selected solution:** calls `RemoveSolutionComponent`. The component remains in the environment.
- **Delete from environment:** uses type-specific Dataverse record or metadata deletion for supported unmanaged components, including tables, columns, relationships, roles, workflows, web resources, site maps, model-driven and canvas apps, environment-variable definitions/values, and connection references. It checks `RetrieveDependenciesForDelete` immediately before deletion.

Version 2 separates discovery, complete planning, explicit authorization, execution, and recovery. Selected deletion roots expand to Dataverse-reported transitive dependents, but discovery is not consent. All selected roots and discovered dependents require approval for every affected non-Default unmanaged solution, including the selected solution itself. Managed-solution memberships block deletion by tool policy.

System-table selection is discovery-only. It shows eligible custom columns, relationships, and public views reported as dependents, initially limited to the selected solution. Wider discovery requires an explicit scope choice. Select individual custom candidates and analyze again to create a deletion plan. The system table is never a deletion target.

The complete review identifies the environment, solution, plan revision, ordered direct requests, dependency paths, and implicit table-schema losses. Declining a required dependent means excluding its requesting root and rebuilding the plan, not skipping the blocker.

## Deployment

The Suite is the recommended install. The individual solution project is under `solution/`; build it in Release configuration for managed and unmanaged ZIPs. Alternatively, add `src/UnmanagedSolutionCleanup.html` as an HTML web resource and place it in an admin model-driven app.

## Required privileges

The signed-in user needs read access to solutions and solution components, read access to supported component records, and appropriate customization/delete privileges for the chosen operation. The tool does not elevate privileges.

Use an administrator account with complete visibility of the affected solution memberships and schema. Security-filtered data is not an organization-wide ownership inventory. Missing or failed reads block execution; the tool cannot detect references Dataverse does not expose to the caller.

## Safety contract

- Managed and Default Solutions cannot be selected. Membership removal never deletes the underlying component and remains available for types unsupported for environment deletion.
- Every environment deletion requires the complete plan review, per-solution approvals where applicable, an external-recovery acknowledgement, and typing `DELETE` plus the exact environment hostname. Table/column loss additionally requires a backup/recovery reference. The reference is an operator attestation, not proof of restorability. Never enter credentials or secrets into references or archival reasons.
- Direct metadata deletion uses table, attribute, and relationship endpoints. No `solutioncomponent` record is deleted as a substitute.
- Custom-table impact inventory covers attributes, relationships, keys, public views, forms, and charts. Table-owned solution-component records are cross-checked against that inventory. Unknown or unsupported owned schema blocks container deletion. Dependencies of implicitly removed schema are analyzed independently to discover external consumers.
- Implicit impact is expanded to closure: column companions and lookup relationships, relationship-owned lookup columns, and verified custom intersect tables and their schema are included. Losing lookup values or intersect association rows is disclosed and requires the same recovery reference as direct column/table loss. Implicit effects cannot delete a protected system table or a protected column outside an authorized deleted custom table.
- A verified system-generated relationship removed with an authorized custom table does not imply deletion of its shared system lookup column (for example, `syncerror.regardingobjectid`). Retention requires an unmanaged, non-custom relationship, a surviving system-table owner, matching managed/non-custom column metadata, and verified lookup targets including the deleted table and another table. The relationship remains in the impact inventory; the retained lookup evidence is journaled and revalidated for drift. Incomplete or inconsistent evidence blocks execution. This exception does not authorize deleting a protected column or a custom relationship, and does not guarantee that existing lookup values or runtime references remain valid.
- Intrinsic primary/system-generated schema may disappear with an explicitly authorized eligible custom table. This does not permit individual deletion of protected columns or deletion of system tables. Managed customizations and other-solution authorizations cannot be bypassed using a container.
- Custom views must be verified public, user-defined, non-default, unmanaged, customizable, and deletable. Roles require `canbedeleted`. Required or unknown-required environment-variable definitions are blocked. Environment-variable values are ordered before definitions and queried again before definition deletion; their `value` field is never requested or retained.
- Hard bounds are 150 selected roots and 200 distinct discovered direct/implicit components. Failed pagination, malformed records, unknown memberships/eligibility, unsupported required dependents, cycles, or exceeded bounds block execution. Partial graphs are diagnostic only. There is no force override or automatic batch splitting.
- The whole approved plan is revalidated before mutation, and each request gets fresh dependency and eligibility checks. Material drift invalidates consent. Completed dependents disappearing as expected is not drift. No new item is silently authorized.
- Processing is sequential and stops on the first failure. Controls are frozen during execution. Stop requests prevent the next mutation; they cannot undo or cancel an already committed request.
- The browser Web Locks API excludes simultaneous execution/recovery for the same environment/user in the same browser profile. Missing lock support blocks mutation. It is not a distributed lock and cannot prevent another administrator from changing Dataverse.
- Dataverse dependency metadata does not cover every runtime or external reference. A clean plan is not proof of zero impact. Sequential requests are not a transaction.

## Journaling and partial-failure recovery

The tool stores a versioned, browser-local journal scoped to the environment URL and signed-in user. It persists the approved plan before mutation, then an in-flight marker before every request. Outcomes are `succeeded`, `confirmed-failed`, `unknown`, or `not-attempted`. Journal-write failures stop execution. Exports contain IDs, names, eligibility/scope evidence, approvals, timestamps, and sanitized outcomes, not environment-variable values or deleted row contents.

An interrupted or in-flight request is not assumed to have failed. After reopening:

1. Select **Reconcile outcomes**. The tool checks component existence for deletion and selected-solution membership for removal. Permission, network, malformed-response, or unrecognized not-found errors remain unknown. Recognized record-not-found evidence establishes absence, not who caused the change. Observing an attempted target still present does not establish that an ambiguous request terminated: it remains unknown and cannot be retried. Only an already confirmed terminal failure permits treating presence as remaining work.
2. If all outcomes can be reconciled, choose **Build remaining plan**. Nothing is replayed automatically. The new plan requires complete analysis and fresh approval.
3. If reconciliation is impossible, an explicit reason and acknowledgement can **Archive as unresolved**. This preserves uncertainty. New work must have a freshly verified destructive scope disjoint from the archived run's entire original direct and implicit scope, including completed and unattempted items. Same objects, deleted containers, and schema inside possibly deleted containers overlap. Sharing a protected discovery anchor alone does not.
4. Separation means only "no overlap found within verified Dataverse scope." It does not rule out shared runtime or external impact. Incomplete containment or scope evidence blocks new work.

Unresolved history is never automatically pruned or deletable through the tool. Resolved/reconciled journals can be explicitly exported and deleted. Browser storage is not a central audit trail: clearing browser data, another profile, another device, or another administrator defeats this local guard. Local journals are not backups and cannot restore table rows, column values, or security access. Resolve storage problems and reload before attempting further execution.

## Development and validation

Edit [cleanup.ts](src/cleanup.ts) and [template.html](src/template.html), not the generated [HTML web resource](src/UnmanagedSolutionCleanup.html). The build produces a self-contained HTML file and synchronizes both deployment copies. It makes no runtime CDN or package requests.

From this directory, with Node.js and Microsoft Edge installed:

```powershell
npm ci
npm run typecheck
npm run build
npm test -- evidence.spec.mjs
dotnet build solution\UnmanagedSolutionCleanupSolution.cdsproj --configuration Release
dotnet build ..\dataverse-html-tools-suite\solution\DataverseHTMLToolsSuite.cdsproj --configuration Release
```

Both solution builds typecheck and regenerate the HTML before packaging. Copy each project's managed/unmanaged Release ZIPs into its matching repository `packages` directory, then run `npm run test:all`. Deployment tests check all four ZIPs against the tested HTML, including manifest versions and managed flags. Browser tests exercise public page controls and recovery/export workflows against simulated Dataverse responses, including actual same-profile locks and persistent browser storage.

Before production use, import and test in an explicitly disposable Dataverse environment. Automated tests do not prove real server dependency responses, metadata cascade behavior, tenant privileges, not-found semantics, or backup restorability. No live destructive validation is implied by a passing local suite.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| No unmanaged solutions are listed | The current user lacks read access, or the environment contains no eligible custom solutions |
| Dependency analysis fails | The current user lacks dependency-read access or Dataverse rejected the function request |
| `Implicit metadata eligibility is managed, non-customizable, or unknown` | The message identifies the inferred schema loss, component ID, and eligibility flags. A shared system lookup must have complete retention evidence; it must not be treated as a column deleted with a custom table. Do not bypass the managed-component check |
| A component cannot be deleted | It is unsupported, managed, blocked by a dependency, or the current user lacks delete privileges |
| Solution removal is rejected | Dataverse found a dependency or the component cannot be individually removed |

## Related

- [Solution Service Inspector](../solution-service-inspector/README.md)
- [Flow Dependency Viewer](../flow-dependency-viewer/README.md)
