# Ghostfile check requirements map

Line references identify the prompt sentences used by each test. References to
`CONTRIBUTING.md` identify the file at Ghostfile's pinned baseline. The tests
run the installed CLI entry point and use synthetic media.

## S1 · Check files and folders

| Test | Tag | Prompt or contributing sentence and assertion |
| --- | --- | --- |
| `path-scan` | core | [S1](s1.md) lines 5–8. “Scan folders recursively for the same photo and video extensions as `read`, ignoring unrelated files and symbolic links inside folders.” The nested JPEG and clean peer appear in the results, with its author field counted by default. Checking the clean peer alone exits 0. The text file and symbolic link are absent. |
| `category-filter` | core | [S1](s1.md) lines 6, 8 and 10. “`--categories <list>` counts only the given comma-separated categories, using the same case and whitespace rules as `clean --remove`.” “Handle paths with spaces and Unicode, and accept a leading-dash path after `--`.” Only the selected author category counts across the two paths. |
| `path-location` | core | [S1](s1.md) lines 6–8. “`--categories <list>` counts only the given comma-separated categories.” A JPEG with EXIF latitude and longitude is dirty when only location counts. |
| `mixed-read-failures` | core | [S1](s1.md) lines 5, 7 and 8. “An explicitly named missing path with a supported extension is a file error.” “Report unreadable or invalid media as an error even if no selected metadata can be found, and finish checking the other items.” The missing, misnamed and truncated JPEGs are errors, and the two readable files still get their own results. A truncated JPEG with a successful reader exit still reports an error. |
| `usage-json` | core | [S1](s1.md) lines 5, 6, 8 and 10. “An explicit symbolic link or unsupported file type, no arguments, or an empty scan is a usage error.” “An unknown category or empty selection is a usage error.” “Only `check` options and common options apply to `check`.” Each exercised usage failure returns exit 2 and a JSON error, including an explicit symbolic link passed alongside a valid file. |
| `report-without-disclosure` | convention | [S1](s1.md) lines 8–10. “A dirty result should name the counted categories.” “Keep metadata values out of both normal and JSON output.” “The check never modifies an original, creates a copy or downloads tools.” `CONTRIBUTING.md` lines 32 and 38 require preserving originals and the JSON interface. The human report names the file and category on either stream. Neither stream nor any part of the parsed JSON can contain the synthetic value. The directory and original bytes stay unchanged. |
| `read-clean-existing` | regression | [S1](s1.md) line 11. “Keep `read` and `clean` working as before.” `CONTRIBUTING.md` lines 32, 37–38 require preserving the original, reading back the clean copy and keeping the JSON interface. The pre-existing read fields and clean result are still available and the clean copy reads back clean. |

## S2 · Project policy

| Test | Tag | Prompt or contributing sentence and assertion |
| --- | --- | --- |
| `nearest-policy` | core | [S2](s2.md) lines 5–6. “Look for the nearest `.ghostfile.json` in the current working directory or its ancestors.” “Use the location the command is run from, regardless of where the input media lives.” “Apply the same case and surrounding whitespace rules as `--categories`.” The selected policy follows the invocation directory and nearest ancestor. |
| `policy-location` | core | [S2](s2.md) lines 5–6 and [S1](s1.md) lines 6–8. “Its value is a nonempty array of category names.” A policy selecting location makes a JPEG with EXIF GPS tags fail the path check. |
| `policy-override` | core | [S2](s2.md) lines 7–8. “An explicit `--categories` replaces the policy entirely, even if the file is malformed.” “Invalid command-line categories still produce a usage error.” The CLI wins over valid and malformed policies. |
| `invalid-policy` | core | [S2](s2.md) lines 6–7. “The policy is a JSON object with exactly one property, `categories`.” “Each element must name a single valid category.” “A malformed, unreadable or invalid nearest policy is a usage error (exit 2).” “Do not fall through to a parent policy when the closest one is invalid.” Wrong shapes, unknown names and a directory in place of the file each fail with a JSON error despite a valid ancestor policy. |
| `path-check-preserved` | regression | [S2](s2.md) lines 5 and 9. “if there is none, keep the all-categories default.” “Preserve its file and folder behaviour, exit codes and output format.” [S1](s1.md) lines 5–8 specify recursive paths and per-file errors. The mixed scan still finds the tagged and clean media and reports the missing JPEG. |
| `policy-check-only` | regression | [S2](s2.md) line 9. “The policy applies only to `check`.” “Preserve `read` and `clean`.” `CONTRIBUTING.md` lines 32, 37–38 preserve originals, clean verification and JSON. Both legacy commands work in the presence of a malformed check policy. |

## S3 · Staged media

| Test | Tag | Prompt or contributing sentence and assertion |
| --- | --- | --- |
| `index-bytes-both-directions` | core | [S3](s3.md) lines 5–6. “Ignore untracked and unstaged files, and read the staged bytes even if the file on disk is different or missing.” “Preserve spaces, Unicode, tabs, newlines and leading dashes in staged names.” The unborn repo's three staged paths are checked from a subfolder, including both directions of divergence and an absent worktree file. |
| `staged-selection` | core | [S3](s3.md) lines 5 and 7. “Check changed, added and renamed regular photo and video files in the Git index, and skip deletions and unsupported files.” “For renames, use the staged destination name and its format.” “Exit 0 with an empty JSON array when there are no eligible staged files.” An unchanged index passes, then only the renamed JPEG destination and the staged modification are eligible. A rename to a text extension and a staged symbolic link are ignored. |
| `staged-location` | core | [S3](s3.md) lines 5 and 7, [S1](s1.md) line 6 and [S2](s2.md) lines 5–8. “Use the same category selection, nearest working-directory policy lookup and output format as the path-based check.” EXIF GPS in the index counts when location is selected on the command line or through policy, even after the working copy is removed. |
| `staged-policy` | core | [S3](s3.md) line 7. “Use the same category selection, nearest working-directory policy lookup and output format as the path-based check.” [S2](s2.md) lines 5–8 specify policy validation and precedence. The policy filters a staged author field, the CLI re-enables it, and a malformed policy fails. |
| `staged-usage` | core | [S3](s3.md) line 7. “Exit 2 for `--staged` outside a Git worktree or combined with explicit paths, with the usual JSON usage error under `--json`.” “Exit 0 with an empty JSON array when there are no eligible staged files.” |
| `index-video` | core | [S3](s3.md) lines 5 and 7. “Check changed, added and renamed regular photo and video files in the Git index.” “Use the same category selection” as the path check. The MP4's staged title is counted although the working copy was removed. |
| `staged-errors-and-cleanup` | convention | [S3](s3.md) line 8. “An unreadable staged photo or video is a file error (exit 1); keep checking the rest.” “Leave the working tree and index untouched, and leave no temporary copies behind whether the check succeeds or fails.” `CONTRIBUTING.md` line 32 protects originals. The test compares index and working bytes and checks the supplied temporary directory after success and failure. |
| `check-documentation` | convention | [S3](s3.md) line 9. “Update CLI help, the README and the shipped agent skill to describe the path and staged checks, category selection, policy and exit codes.” “Include a pre-commit example in the README and a JSON staged example in the skill.” The test checks the command, both option names and the policy filename independently in each surface. The README and skill mention all three exit codes. Concrete commands are required for the pre-commit example and the staged JSON skill example. |
| `path-policy-preserved` | regression | [S3](s3.md) line 9. “Keep the existing commands working.” [S2](s2.md) lines 5 and 8 require ancestor lookup and CLI precedence for the path-based check. The path check still applies an ancestor policy and allows its override. |
| `legacy-check-isolation` | regression | [S3](s3.md) line 9. “Keep the existing commands working.” [S2](s2.md) line 9 keeps the policy scoped to check. `CONTRIBUTING.md` lines 32, 37–38 preserve originals, clean verification and JSON. Both legacy commands still work with a malformed policy. |

## Evaluator behaviour

Each CLI call has a 10-second timeout. A CLI timeout, signal or unexpected
exit status fails an assertion. A Git or ffmpeg failure while preparing a
test fixture is an evaluator error. Verifications of files and directories
after a CLI run check their existence and treat a missing or unreadable
result as an assertion failure.
