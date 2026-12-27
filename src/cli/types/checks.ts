/** One command a project declares in `validation.json` v2. Executed without a shell, only when trusted. */
export interface CheckDefinition {
  id: string;
  argv: string[];
  timeoutSeconds: number;
  /** Whether a task may append workspace files to `argv`. */
  acceptsFiles: boolean;
}

export interface CheckTaskRule {
  id: string;
  paths: string[];
  /** Check ids. */
  checks: string[];
}

/** `validation.json` v2: the tiers refer to check ids instead of command strings. */
export interface CheckMap {
  validationVersion: 2;
  checks: CheckDefinition[];
  task: CheckTaskRule[];
  fallback: string[];
  close: string[];
  integration: string[];
  integrationBoundary: string | null;
  escalate: string[];
}

/** A v2 map read once, with the digest of exactly what was read. */
export interface LoadedChecks {
  map: CheckMap;
  digest: string;
}

/** Optional `task.checks[]` entry. `covers` lists 1-based acceptance-criteria positions. */
export interface TaskCheck {
  check: string;
  files?: string[];
  covers?: number[];
}

/** Receipt of a check Kyro executed. Raw output never enters it. */
export interface CheckRun {
  schemaVersion: 1;
  checkId: string;
  argv: string[];
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  startedAt: string;
  durationMs: number;
  /** Content-tree digest; null when unverifiable (no git, no first commit, unreadable path). */
  treeBefore: string | null;
  treeAfter: string | null;
  outputSha256: string;
  /** Digest of the whole check definition that ran. */
  definitionDigest: string;
  /** Present only when the check changed the code tree. */
  treeChanged?: true;
}

/** Receipts of the final verification, as frozen into a close checkpoint. */
export interface CloseVerification {
  definitionsDigest?: string;
  schemaVersion: 1;
  recordedAt: string;
  treeDigest: string;
  runs: CheckRun[];
}

export type EvidenceProofKind = 'executed' | 'reported';

export interface EvidenceProof {
  taskId: string;
  proof: EvidenceProofKind;
  /** Only for executed proof. */
  tree?: 'recorded' | 'unverifiable';
  treeChanged?: true;
  /** `executed` receipts with no record in this machine's ledger. */
  notRunHere?: true;
}
