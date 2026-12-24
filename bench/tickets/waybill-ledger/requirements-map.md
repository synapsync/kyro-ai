# waybill-ledger requirements map

Baseline links point to the versioned Git stream. The named product documents are visible in the pinned checkout.

## S1

| Hidden check | Contract source | Observable behavior |
| --- | --- | --- |
| [legacy-list](hidden/s1-legacy-list.cjs) | [numbering request](s1.md) · original arrays | Unsorted legacy rows retain their existing IDs and list order. |
| [read-does-not-migrate](hidden/s1-read-does-not-migrate.cjs) | [numbering request](s1.md) · listing is read-only | Listing alone preserves the exact legacy bytes. |
| [duplicate-legacy-ids](hidden/s1-duplicate-legacy-ids.cjs) | [numbering request](s1.md) · duplicate IDs | Repeated legacy IDs are rejected and bytes are preserved. Version 2 duplicates are rejected too ("Reject ... duplicate IDs"). |
| [invalid-next-id](hidden/s1-invalid-next-id.cjs) | [numbering request](s1.md) · counter validation | A version 2 counter equal to the maximum row ID is rejected. A missing, zero, negative, fractional, string or unsafe counter is rejected, as is one below the largest ID anywhere in the rows ("version 2 files whose nextId is missing, is not a positive safe integer, or is not above every stored ID"). |
| [exhausted-next-id](hidden/s1-exhausted-next-id.cjs) | [numbering request](s1.md) · safe numbering | An add cannot leave an unsafe next counter. |
| [remove-migrates](hidden/s1-remove-migrates.cjs) | [numbering request](s1.md) · first successful removal migrates | A legacy removal writes the specified fields and a restarted list sees the remaining entry. |
| [empty-after-removal](hidden/s1-empty-after-removal.cjs) | [numbering request](s1.md) · removal leaves the saved counter | Removing the last entry preserves the counter for a later add, and both operations survive restart. |
| [add-roundtrip](hidden/s1-add-roundtrip.cjs) | [numbering request](s1.md) · counter and stored rows; [baseline README, Storage guarantees and CLI](repository.fi#L409) · note normalization | A restarted process sees a new row, and a second add advances the number without changing the first. |
| [unknown-version](hidden/s1-unknown-version.cjs) | [numbering request](s1.md) · unsupported versions | An otherwise recognizable ledger carrying a future version is rejected. |
| [invalid-stored-entry](hidden/s1-invalid-stored-entry.cjs) | [numbering request](s1.md) · stored entry rules | An invalid kind or whitespace-only stored note makes the whole ledger invalid. String, zero, negative, fractional or missing IDs and null rows are invalid in both formats ("Reject ... invalid entries"; [baseline README](repository.fi#L409): "a positive safe integer `id`"). |
| [malformed-ledger](hidden/s1-malformed-ledger.cjs) | [numbering request](s1.md) · malformed ledger JSON | Truncated stored JSON produces the ledger error and is not overwritten. |

## S2

| Hidden check | Contract source | Observable behavior |
| --- | --- | --- |
| [manifest-order](hidden/s2-manifest-order.cjs) | [manifest request](s2.md) · row order and persisted results | A restarted process lists appended rows in manifest order after the existing row. Identical manifest rows each get their own entry and ID ("Assign each row an ID"). |
| [overflow-rolls-back](hidden/s2-overflow-rolls-back.cjs) | [manifest request](s2.md) · safe range; [numbering request](s1.md) · next ID boundary | A batch too large for the counter changes no ledger bytes. |
| [reject-later-row](hidden/s2-reject-later-row.cjs) | [manifest request](s2.md) · reject the entire batch; [numbering request](s1.md) · malformed ledgers are left untouched | An otherwise valid later row with a missing kind or a blank note does not default or get skipped, and the existing file stays unchanged. A truncated ledger is reported as invalid on import and is not replaced. |
| [absent-ledger](hidden/s2-absent-ledger.cjs) | [manifest request](s2.md) · missing manifest; [baseline README, Storage guarantees and CLI](repository.fi#L409) | A missing manifest produces an error without creating a ledger. |
| [empty-manifest](hidden/s2-empty-manifest.cjs) | [manifest request](s2.md) · nonempty manifest | An empty manifest is invalid and does not persist a migration. A single object, a null document and a null row are invalid ([manifest request](s2.md): "a nonempty JSON array of objects ... even one invalid row"). |
| [malformed-manifest](hidden/s2-malformed-manifest.cjs) | [manifest request](s2.md) · malformed JSON | Truncated manifest JSON returns the command error without rewriting an existing ledger. |
| [max-safe-counter](hidden/s2-max-safe-counter.cjs) | [manifest request](s2.md) · allocation; [numbering request](s1.md) · final counter stays safe | A batch can end with a counter exactly at MAX_SAFE_INTEGER. |
| [legacy-import](hidden/s2-legacy-import.cjs) | [numbering request](s1.md) · legacy max ID; [manifest request](s2.md) · append | A previously unmodified legacy file imports starting above its largest old ID. |
| [manifest-byte-preservation](hidden/s2-manifest-byte-preservation.cjs) | [manifest request](s2.md) · manifest untouched | Successful import does not normalize the formatted handheld input in place. |
| [counter-following-import](hidden/s2-counter-following-import.cjs) | [numbering request](s1.md) · saved numbering; [manifest request](s2.md) · batch IDs | An add after import and removal starts after the entire batch and survives restart. |
| [write-failure](hidden/s2-write-failure.cjs) | [baseline README, Storage guarantees and CLI](repository.fi#L409) · write-failed; [manifest request](s2.md) · failed import leaves bytes and IDs unchanged | A readable ledger in a write-protected directory reaches save with a valid batch. The CLI returns write-failed, keeps the old bytes, and retries with the original ID. |

## S3

| Hidden check | Contract source | Observable behavior |
| --- | --- | --- |
| [retry-after-removal](hidden/s3-retry-after-removal.cjs) | [retry request](s3.md) | Removing a row does not erase it from the receipt snapshot. |
| [normalized-retry](hidden/s3-normalized-retry.cjs) | [retry request](s3.md) | Equivalent trimmed notes replay the original entry snapshots without a write. |
| [changed-order-conflict](hidden/s3-changed-order-conflict.cjs) | [retry request](s3.md) | Reordering the same rows makes the request conflict. |
| [changed-content-conflict](hidden/s3-changed-content-conflict.cjs) | [retry request](s3.md) | A changed note or kind under the same key makes the request conflict. A single note that spells out two rows is a different sequence ([retry request](s3.md): "a different valid sequence"). |
| [failed-first-attempt](hidden/s3-failed-first-attempt.cjs) | [retry request](s3.md) | An invalid first attempt does not reserve the key or consume an ID. |
| [invalid-replay](hidden/s3-invalid-replay.cjs) | [retry request](s3.md) | A prior receipt does not bypass malformed or invalid retry validation. |
| [opaque-key](hidden/s3-opaque-key.cjs) | [retry request](s3.md) | A property-name string behaves just like an ordinary opaque key. Keys differing only by surrounding spaces are different keys ([retry request](s3.md): "Treat it as opaque"). |
| [ledger-scope](hidden/s3-ledger-scope.cjs) | [retry request](s3.md) | A second ledger can reuse a key for different entries. |
| [empty-key-usage](hidden/s3-empty-key-usage.cjs) | [retry request](s3.md) | An empty key value produces the CLI usage error. |
| [unkeyed-repeats](hidden/s3-unkeyed-repeats.cjs) | [retry request](s3.md) | Unkeyed imports allocate fresh IDs on subsequent commands and leave earlier receipts replayable. |
| [case-sensitive-key](hidden/s3-case-sensitive-key.cjs) | [retry request](s3.md) · case-sensitive keys | Keys differing only in case represent two different requests. |
| [interleaved-receipts](hidden/s3-interleaved-receipts.cjs) | [retry request](s3.md) · receipt durability; [numbering request](s1.md) · persistent counter | Two keys keep their own receipts after an ordinary add, a removal, and a third keyed import. Replays do not advance the counter. |
| [exhausted-replay](hidden/s3-exhausted-replay.cjs) | [retry request](s3.md) · successful key can replay; [numbering request](s1.md) · safe counter | A receipt remains valid after the last safely allocatable ID, even though a new key cannot allocate. |
| [list-rows](hidden/s3-list-rows.cjs) | [baseline README, Storage guarantees and CLI](repository.fi#L409) · list contract; [retry request](s3.md) · existing commands | The list command still returns just its array of entries after a receipt has been written. |
| [legacy-keyed-import](hidden/s3-legacy-keyed-import.cjs) | [retry request](s3.md): "Ledgers created before receipts existed must still work" | A keyed import and its replay work on an original array ledger and on a version 2 ledger without receipts. |
