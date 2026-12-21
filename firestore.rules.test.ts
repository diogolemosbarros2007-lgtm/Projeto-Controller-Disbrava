/**
 * Firestore Security Rules TDD Spec — Controller Disbrava Shared Team Workspace
 * Verifies all 12 Dirty Dozen payloads against /orgs/{orgId}/... and legacy collections.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED' | 'ALLOWED';
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read on shared org inventory',
    path: '/orgs/disbrava-grupo/unitInventories/gm-maraba',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Non-member attempting to read org root to leak inviteCode',
    path: '/orgs/disbrava-grupo',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Joining member attempting to self-assign admin role',
    path: '/orgs/disbrava-grupo/members/attacker_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Joining member with invalid joinCode',
    path: '/orgs/disbrava-grupo/members/attacker_uid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Active auditor attempting role self-escalation',
    path: '/orgs/disbrava-grupo/members/auditor_uid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Inactivated member attempting to list unit inventories',
    path: '/orgs/disbrava-grupo/unitInventories',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Read-only consulta member attempting to create audit',
    path: '/orgs/disbrava-grupo/audits/audit_illegal',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Shadow field injection on audit update',
    path: '/orgs/disbrava-grupo/audits/audit_001',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Auditor tampering with completed audit',
    path: '/orgs/disbrava-grupo/audits/audit_completed',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Client-forged updatedAt timestamp',
    path: '/orgs/disbrava-grupo/unitInventories/gm-maraba',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Invalid document ID poisoning',
    path: '/orgs/disbrava-grupo/audits/bad id!@#',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Cross-user read on legacy personal inventory collection',
    path: '/unitInventories/inv_other_gm-maraba',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
];
