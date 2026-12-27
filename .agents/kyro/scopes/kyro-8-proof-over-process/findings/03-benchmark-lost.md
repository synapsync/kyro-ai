# The benchmark is not reproducible

- **Severity:** high
- **Files:** none in the repository; `~/.cache/kyro-tmp` no longer exists
- **Summary:** fixtures, hidden tests and scripts were lost with a cache directory. Only reports and some transcripts survive.
- **Recommendation:** keep the benchmark in `bench/`, outside the npm package, and raw data outside cache directories.
- **Validation:** a pilot run from a clean clone.
