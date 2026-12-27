# Evidence is recorded, not executed

- **Severity:** high
- **Files:** `src/cli/commands/record-evidence.ts`, `src/cli/commands/close-validation.ts`, `src/cli/core/validation.ts`
- **Summary:** `--validation` is free text and close validation stores what the caller says it ran. No command runs a project check.
- **Recommendation:** add `kyro verify` with trusted, declared checks and receipts; keep `record-evidence` labelled as reported.
- **Validation:** new `check:verify` suite.
