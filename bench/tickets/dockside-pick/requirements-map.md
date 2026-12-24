# dockside-pick requirements map

Baseline links point to the versioned Git stream. The named product documents are visible in the pinned checkout.

## S1

| Hidden check | Contract source | Observable behavior |
| --- | --- | --- |
| [first-expiry](hidden/s1-first-expiry.cjs) | [pick request](s1.md) · earliest expiry | Dated bins are consumed in expiry order. |
| [merge-repeated-picks](hidden/s1-merge-repeated-picks.cjs) | [pick request](s1.md) · combine identical SKU and bin | Two lines supplied by one bin produce one pick. |
| [available-units](hidden/s1-available-units.cjs) | [baseline CONTRIBUTING.md, Dockside conventions](repository.fi#L11) · unavailable stock | Holds and reservations reduce pickable stock independently. |
| [undated-last](hidden/s1-undated-last.cjs) | [baseline CONTRIBUTING.md, Dockside conventions](repository.fi#L11) · undated bins | A null expiry goes after the dated bin. |
| [expiry-tie](hidden/s1-expiry-tie.cjs) | [baseline CONTRIBUTING.md, Dockside conventions](repository.fi#L11) · feed order | Equal dates keep feed order even when bin names sort differently. |
| [invalid-before-shortage](hidden/s1-invalid-before-shortage.cjs) | [pick request](s1.md) · validation precedes shortages | A fractional later line is invalid even when an earlier line cannot be filled. |
| [gross-stock-report](hidden/s1-gross-stock-report.cjs) | [baseline README, gross stock totals](repository.fi#L284) | The stock report still counts held and reserved units. |
| [repeated-demand](hidden/s1-repeated-demand.cjs) | [pick request](s1.md) · whole-order shortage | A late repeated line cannot reuse a depleted or partly used bin, and a SKU missing from the feed is not skipped even when another line can be filled. The command emits only the shortage error. |
| [sku-order](hidden/s1-sku-order.cjs) | [pick request](s1.md) · first order-line order | Interleaved Z, A, Z lines produce both Z picks first and preserve their bin order. Numeric-looking SKUs keep that order too. |
| [preview-inputs](hidden/s1-preview-inputs.cjs) | [pick request](s1.md) · preview leaves inputs intact | Pretty-printed stock and order files retain their exact bytes. |
| [exact-sku](hidden/s1-exact-sku.cjs) | [baseline CONTRIBUTING.md, Dockside conventions](repository.fi#L11) · SKU identity | Case variants and punctuation in the stock feed remain significant. |
| [unsafe-quantity](hidden/s1-unsafe-quantity.cjs) | [pick request](s1.md) · safe integer quantities | An integer beyond the safe range is invalid rather than a shortage. |
| [empty-order](hidden/s1-empty-order.cjs) | [pick request](s1.md) · nonempty order | An empty array is invalid. |
| [read-order-errors](hidden/s1-read-order-errors.cjs) | [pick request](s1.md) · unreadable and malformed orders | Missing and truncated order files return the order error protocol. |
| [invalid-order-data](hidden/s1-invalid-order-data.cjs) | [pick request](s1.md): "a nonempty JSON array of objects with a nonempty string `sku` and a positive safe integer `quantity`" and "Exit 2 with `{\"error\":\"invalid-order\"}` for ... invalid order data" | Zero, negative, string and missing quantities, missing, empty and numeric SKUs, a null line and a lone object are all invalid. |
| [shared-bin](hidden/s1-shared-bin.cjs) | [baseline README](repository.fi#L284): "one row per SKU and bin pair"; [pick request](s1.md): "combining picks for the same SKU and bin" | Units taken from one SKU do not reduce another SKU stored in the same bin. |
