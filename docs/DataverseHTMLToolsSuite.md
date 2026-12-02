# Dataverse HTML Tools Suite

The Suite is the single installable option for the complete admin-tool set. It contains the `Admin Tools` model-driven app and all nine HTML web resources.

## Release Notes: 1.0.63.0

- Effective Security Roles resolves root business-unit labels and copyable GUIDs, and lists user-created access-team record shares through principalobjectaccess. [Issue #4](https://github.com/junterpfe/Dataverse-HTML-Tools/issues/4)

## Previous Release Notes: 1.0.62.0

- Business Unit Configuration provides filtering, preview, batch moves, direct-role and owner-team cloning, and explicitly excludes access-team and record-grant cloning. [Issue #3](https://github.com/junterpfe/Dataverse-HTML-Tools/issues/3)

## Previous Release Notes: 1.0.61.0

- Team Role and People Manager and User Effective Security Roles expose accessible names and live selection descriptions for custom multi-select controls. [Issue #2](https://github.com/junterpfe/Dataverse-HTML-Tools/issues/2)

## Previous Release Notes: 1.0.60.0

- Solution Service Inspector preserves system light/dark preference when no explicit theme parameter is present. [Issue #1](https://github.com/junterpfe/Dataverse-HTML-Tools/issues/1)

## Previous Release Notes: 1.0.59.0

- Team Role and People Manager adds confirmed Add and Replace role cloning to multiple teams in the source team's business unit. [Issue #6](https://github.com/junterpfe/Dataverse-HTML-Tools/issues/6)
- Unmanaged Solution Cleanup strengthens dependency, shared lookup, and recovery safeguards. [Issue #5](https://github.com/junterpfe/Dataverse-HTML-Tools/issues/5)

## Admin Tools app

The app provides the default Team and User list views. It intentionally does not replace them with custom views.

Opening a Team record uses only the `Admin Tools Team` form. That form keeps the standard Team tabs and adds the `Team Role and People Manager` tab.

Team Role and People Manager can add or replace roles on multiple eligible teams in the same business unit using the open team as the source. Replacement removes roles absent from the source after required additions succeed.

Opening a User record uses only the `Admin Tools User` form. That form keeps the standard User tabs and adds `Effective Security Roles` and `User Record Access` tabs.

The app also contains standalone navigation pages for Flow Dependency Viewer, Role Table Permission Copier, Solution Service Inspector, and Unmanaged Solution Cleanup.

The app also includes Connection Health Audit. It loads saved audit runs, can start a new collector run, reports connection health, and analyzes connection references across visible solutions. The reference analyzer groups references by connector, preserves bound connections and account identities where available, and flags same-connector references as consolidation candidates.

Unmanaged Solution Cleanup separates membership removal from environment deletion. Deletion requires a complete direct/implicit impact plan, affected-solution approvals, and typed confirmation bound to the environment hostname. Selecting a system table discovers custom candidates only; it does not authorize deletion. Managed memberships and incomplete or unsafe dependency graphs block execution. Browser-local journals support explicit outcome reconciliation, fresh approval for remaining work, and guarded unresolved archival. Journals are not backups or a central audit trail, and dependency metadata cannot rule out runtime/external references. Read the [full safety and recovery contract](../tools/unmanaged-solution-cleanup/README.md) before use.

## Install

Choose the managed or unmanaged archive in [`packages/dataverse-html-tools-suite`](../packages/dataverse-html-tools-suite). Import it into a Dataverse environment, publish customizations if prompted, and give administrators access to the `Admin Tools` model-driven app.

The Suite does not grant privileges. Each web resource runs under the signed-in user's Dataverse security context.