# Security Specification — Controller Disbrava (Shared Multi-Device Sync)

## 1. Data Invariants
1. **Master Gate Membership**: Every subcollection under `/orgs/{orgId}` (`unitInventories`, `audits`, `teamDirectory`, `members`) requires the caller to have an existing member record at `/orgs/{orgId}/members/{request.auth.uid}` with `status == 'ativo'`.
2. **Instant Revocation**: When an admin updates a member's `status` to `'inativo'`, all subsequent reads and writes across every subcollection immediately return `PERMISSION_DENIED`.
3. **Zero Privilege Escalation**: A non-owner user joining `/orgs/{orgId}` via `inviteCode` can ONLY create their own `/members/{uid}` document with `role == 'auditor'` and `status == 'ativo'`. Self-assigning `role: 'admin'` or `role: 'gerente'` is strictly rejected.
4. **Invite Code Secrecy**: Non-members cannot `get` or `list` `/orgs/{orgId}`, ensuring `inviteCode` is never readable by unauthorized users.
5. **Atomic Organization Bootstrap**: Creating `/orgs/{orgId}` requires atomic creation of `/orgs/{orgId}/members/{request.auth.uid}` (`existsAfter`), and creating an initial `admin` member requires `getAfter(/orgs/{orgId}).data.ownerId == request.auth.uid`.
6. **Read-Only Consultation Role**: Members with `role == 'consulta'` can read shared inventories, audits, and directory entries, but cannot mutate any document.
7. **Terminal Audit Locking**: Completed audits (`status == 'completed'`) cannot be modified by non-admins.
8. **Strict Schema & Size Guards**: Every write validates required/allowed keys (`hasAll` + `hasOnly`), field types, string/list bounds, and server timestamps (`request.time`).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. Unauthenticated read of `/orgs/disbrava-grupo/unitInventories/gm-maraba`.
2. Authenticated non-member reading `/orgs/disbrava-grupo` to scrape `inviteCode`.
3. Joining member self-assigning `role: 'admin'` on `/orgs/disbrava-grupo/members/{uid}`.
4. Joining member supplying wrong `joinCode` (`WRONG123`).
5. Active auditor attempting to escalate own `role` to `'admin'` via `update`.
6. Revoked (`status: 'inativo'`) member attempting to read or list `/orgs/disbrava-grupo/unitInventories`.
7. `consulta` member attempting to create or update an audit session.
8. Shadow field injection (`isSuperAdmin: true`) on `/orgs/disbrava-grupo/audits/{auditId}`.
9. Tampering with a finalized audit (`status: 'completed'`) as an `auditor`.
10. Backdating `createdAt` or `updatedAt` with client timestamps instead of `request.time`.
11. Poisoned document ID (`bad id with spaces / 1.5KB string`) on `create`.
12. Cross-tenant access on legacy `/unitInventories/{docId}` with mismatched `ownerId`.
