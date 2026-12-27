# Task completion is tied to a per-task verdict

- **Severity:** high
- **Files:** `src/cli/core/status.ts`, `core/analysis.ts`, `core/qa-state.ts`, `core/active-plan.ts`, `core/verification-matrix.ts`, commands `record-qa`, `review`, `close-sprint`, `status`, `context-pack`
- **Summary:** closing, routing and QA require `verdict.result === 'pass'`, and `review` marks every criterion as checked when none is given.
- **Recommendation:** gate the new rules on `activeSprint.process.version === 2`; leave 7.x behaviour untouched when the field is absent.
- **Validation:** existing 7.x suites unchanged plus a process v2 suite.
