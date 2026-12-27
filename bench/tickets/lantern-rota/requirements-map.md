# lantern-rota requirements map

Baseline links point to the versioned Git stream. The named product documents are visible in the pinned checkout.

## S1

| Hidden check | Contract source | Observable behavior |
| --- | --- | --- |
| [opening-minute](hidden/s1-opening-minute.cjs) | [baseline README, Desk lookup and handover coverage](repository.fi#L265) | A late shift starts at its opening minute. |
| [week-wrap](hidden/s1-week-wrap.cjs) | [overnight request](s1.md#L3) | Spillover from Sunday reaches Monday. |
| [before-opening-day](hidden/s1-before-opening-day.cjs) | [overnight request](s1.md#L3) | The opening day does not inherit the spillover from the previous calendar date. |
| [closing-minute](hidden/s1-closing-minute.cjs) | [baseline README, Desk lookup and handover coverage](repository.fi#L265) | The closing minute is uncovered. |
| [file-order](hidden/s1-file-order.cjs) | [baseline README, Desk lookup and handover coverage](repository.fi#L265) | Earlier overnight rows beat later same-day rows when both cover the same minute. |
| [empty-shift](hidden/s1-empty-shift.cjs) | [baseline README, Desk lookup and handover coverage](repository.fi#L265) | Equal endpoints still describe an empty shift. |
| [midnight](hidden/s1-midnight.cjs) | [overnight request](s1.md#L3) and [baseline README, Desk lookup and handover coverage](repository.fi#L265) | Midnight starts the spillover when the shift ends after it. The last minute of the opening day is still covered. |
| [second-night](hidden/s1-second-night.cjs) | [overnight request](s1.md#L3) | A second evening is outside the overnight shift. |
| [handover-priority](hidden/s1-handover-priority.cjs) | [baseline README, Desk lookup and handover coverage](repository.fi#L265) | A handover honors file priority when the same-day entry comes first, then reports the overnight desk once the earlier shift closes. |
| [directory-count](hidden/s1-directory-count.cjs) | [baseline README, Desk lookup and handover coverage](repository.fi#L265): "returns each desk with its number of listed shifts, in first appearance order"; [overnight request](s1.md#L3): "keep the usual rota rules and JSON output" | An overnight row counts as one listed shift. |
| [report-week-wrap](hidden/s1-report-week-wrap.cjs) | [overnight request](s1.md#L3): "including Sunday into Monday"; [baseline README, Desk lookup and handover coverage](repository.fi#L265): "For each minute the report must agree with a desk lookup" | The coverage report carries Sunday spillover into Monday. |
| [earlier-end](hidden/s1-earlier-end.cjs) | [overnight request](s1.md#L3): "A shift whose end is earlier than its start should run from its listed day into the following day" | An end of 00:00, or an earlier minute in the starting hour, is still overnight. |
