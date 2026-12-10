# PostHog Tracking & Funnel — Conflict Report

- **Date:** 2026-12-10
- **Type:** Read-only audit (no code changed)
- **Scope:** `lib/tracking/*`, `components/checkout/express/*`, `app/checkout/page.tsx`, `app/api/orders/route.ts`, order lifecycle webhooks, `scripts/tracking-qa/*`
- **Method:** Static code trace of every PostHog emit path + executed `scripts/tracking-qa/layer1-official-contract-audit.mjs`

## Verdict

PostHog tracking works, but the **PostHog funnel is not comparable to Meta/GA4 and not comparable between the three checkout arms**. There are 4 structural conflicts (C1–C4), 6 secondary conflicts (C5–C10), and 3 minor issues (C11–C13). One conflict is already breaking a CRITICAL QA gate.

### Gate status (executed, not claimed)

```
node scripts/tracking-qa/layer1-official-contract-audit.mjs

❌ [POSTHOG][CRITICAL] Server order events attach $session_id &
   $feature/checkout-funnel-mode for Experiment attribution

Summary: 24/25 passed | Critical failures: 1
exit code: 1
```

---

## C1 — CRITICAL: Revenue is counted 2–3× per order

**Evidence:** `lib/tracking/posthog-order-events.ts:247-306`

The same `revenue` + `value` pair is attached to **every** lifecycle event:

| Event | `revenue` sent | Source line |
| --- | --- | --- |
| `order_created` | `+total` | `:272` |
| `order_confirmed` | `+total` | same builder |
| `order_delivered` | `+total` | same builder |
| `order_cancelled` | `-total` | `:272` |
| `order_refunded` | `-refundAmount` | `:212-217, :272` |

PostHog Revenue Analytics sums the revenue property of **any** event that carries it (PostHog revenue docs: "include the following properties … revenue"). Therefore:

- One normal COD order = **3× revenue**
- Confirm-then-cancel = **2× negative revenue**

**Second half of the same conflict — purchase semantics differ:**

| Platform | Conversion fires when |
| --- | --- |
| PostHog | `order_created` — **immediately on order creation** (`app/api/orders/route.ts:1216`) |
| GA4 | `enqueueGa4Purchase` after phone confirmation (`app/api/telegram/order-callback/route.ts:354`) |
| Meta | COD Purchase after phone confirmation; online after verified payment |

PostHog therefore counts every unconfirmed / fake / abandoned COD order that GA4 and Meta deliberately exclude.

**Impact:** PostHog revenue and purchase counts are structurally higher than GA4/Meta; ROAS and CAC computed in PostHog are wrong.

---

## C2 — CRITICAL: `$feature/checkout-funnel-mode` is written with the wrong variable

**Implementation:** `lib/tracking/posthog-order-events.ts:263-265`

```ts
...(resolvedFunnelVariant
  ? { '$feature/checkout-funnel-mode': resolvedFunnelVariant }
  : {}),
```

**Gate:** `scripts/tracking-qa/layer1-official-contract-audit.mjs:163-165` asserts the literal

```js
phOrders.includes("'$feature/checkout-funnel-mode': resolvedCheckoutFlow")
```

That string does not exist in the source, so the CRITICAL check fails (verified above).

**Neither value is correct:**

| Value | Behaviour |
| --- | --- |
| `resolvedFunnelVariant` (current) | `undefined` for orders without a stored variant → property **omitted** → conversion lands in PostHog Experiment's "no flag value" bucket |
| `resolvedCheckoutFlow` (gate) | returns `'universal_checkout'` (`:53`), which is **not a valid `checkout-funnel-mode` variant** → creates a phantom 4th experiment arm |

**Client/server asymmetry:** `posthog-js` automatically attaches `$feature/<key>` to every captured event (`node_modules/@posthog/browser-common/dist/feature-flags.js:422-430`). So `checkout_started` carries the real variant while `order_created` carries `undefined` or `universal_checkout`. **Exposure is measured on a different property value than conversion.**

**Impact:** every `checkout-funnel-mode` experiment result is unreliable in both directions.

---

## C3 — CRITICAL: Conversion events attach to a fake person when the header is missing

**Evidence:** `lib/tracking/posthog-order-events.ts:175-178`

```ts
const distinctId =
  order.posthogDistinctId?.trim() ||
  order.externalId?.trim() ||      // Meta namespace ID, not a PostHog distinct_id
  (order.anonymousVisitorId?.trim() ? `visitor:${...}` : `order:${order.id}`);
```

`order.externalId` is `visitor:<mb_vid>` / `user:<id>` (`lib/tracking/meta-external-id.ts:55-70`). PostHog's distinct_id is a PostHog UUID.

The header is absent whenever:
- `/ingest` is blocked by an ad-blocker / extension
- PostHog failed to initialise (see C9/C10)
- Admin/personal-key misconfiguration (C10)

**Impact:** PostHog treats `visitor:…` as a brand-new person. Funnel steps 1–N belong to person A; the conversion belongs to person B. The funnel shows conversion only for users who happened to send tracing headers.

---

## C4 — CRITICAL: `checkout_flow` cannot distinguish the arm on the universal checkout path

**Evidence:**

- `app/checkout/page.tsx:1092` — hardcoded `checkoutFlow: "universal_checkout"`; the actual variant is only forwarded separately as `funnelVariant` (`:1093`)
- `app/checkout/page.tsx:618, 677, 695, 719, 748` — every `checkout_started`, `checkout_shipping_info_added`, `checkout_payment_info_added` from `/checkout` sends `checkout_flow: "universal_checkout"`
- `app/api/orders/route.ts:1124-1136` — stores `abVariant = "universal_checkout|ph_funnel:<mode>"`
- `lib/tracking/posthog-order-events.ts:39-54` — resolver takes the **first matching token**, so `universal_checkout` wins over the real variant
- `lib/tracking/posthog-order-events.ts:53` — `'universal_checkout'` is also the fallback returned when **nothing** matched

`universal_checkout` therefore means three different things simultaneously:

1. a genuine universal-funnel user
2. an express-arm user who continued through the cart into `/checkout`
3. missing data

**Impact:** any funnel or experiment breakdown on `checkout_flow` is unusable.

---

## C5 — HIGH: Refund / cancel negative revenue emitted twice for one refund

| Path | UUID seed | Amount |
| --- | --- | --- |
| `app/api/admin/orders/refunds/route.ts:277-284` | `order_refunded:<id>:refund-<refundId>` | custom refund amount |
| `app/api/admin/orders/refunds/route.ts:406-411` | `…:refund-<existing.id>` | deduped correctly (OK) |
| `app/api/admin/orders/[id]/route.ts:641-647` | `order_refunded:<id>` **no suffix** | full `total` |

Deterministic UUID dedup only works per seed. A refund record followed by the normal status transition to `REFUNDED` produces **two distinct events** → `-refundAmount` and `-fullTotal` for the same money.

The same pattern applies to `order_cancelled` (`app/api/admin/orders/[id]/route.ts:634-639`) firing after a refund.

**Impact:** PostHog revenue is decremented more than once per refunded order.

---

## C6 — HIGH: The PostHog funnel has a structural gap in 2 of 3 experiment arms

**Evidence:** `lib/tracking/shop-events.ts:124-173`

The dispatcher only maps `search`, `view_item_list`, `select_item`, `filter_apply`, `empty_result`. Everything else falls through `default: break;`:

| Shop event | PostHog outcome |
| --- | --- |
| `buy_now_click` | **never sent** → no mid-funnel intent for `buy_now_modal` / `inline_checkout` |
| `add_to_cart` | intentionally skipped (CartContext owns the canonical event) → `buy_now_modal` arm produces **no `product_added_to_cart`** |
| `wishlist_add` | **never sent** (see C7) |
| `filter_open`, `sort_open`, `sort_apply`, `clear_filter`, `page_change` | **never sent** |

Additionally, `cart_viewed` (`lib/tracking/ecommerce.ts:213`, emitted only from `components/cart/CartDrawer.tsx:71`) never fires in express checkout because express skips the cart.

**Impact:** a PostHog funnel of `product_viewed → product_added_to_cart → checkout_started → order_created` reports **0 % for 2 of 3 arms by construction**, not by user behaviour.

---

## C7 — MEDIUM: Wishlist has two competing implementations and the PostHog one is dead code

- **Live path:** `app/components/shop/ProductCard.tsx:182` → `trackShopWishlistAdd` (`lib/tracking/shop-events.ts:399-405`) → dataLayer + gtag only, **no PostHog** (no case in the dispatcher).
- **Dead path:** `lib/tracking/events.ts:90` `trackAddToWishlistEvent` → `AddToWishlist` → `product_added_to_wishlist` in PostHog (via `manager.ts:802`). Grep confirms **zero call sites**.

**Impact:** PostHog shows 0 wishlist events forever while GA4/Meta report them.

---

## C8 — MEDIUM: Event naming split, and the guard meant to catch it is stale

**Naming split:**

- `lib/tracking/shop-events.ts:127` fires `products_searched` (snake_case) inside a Title Case module:
  `Product List Viewed`, `Product Clicked`, `Product List Filtered`, `Search No Results` (`:135-168`)
- The entire commerce funnel is snake_case: `product_viewed`, `product_added_to_cart`, `cart_viewed`, `checkout_started`, `checkout_shipping_info_added`, `checkout_payment_info_added` (`lib/tracking/manager.ts:797-810`)

**Stale guard:** `scripts/tracking-qa/layer1-official-contract-audit.mjs:176-180` searches for

```js
shopEvents.includes("capturePostHogEvent('Products Searched'")
```

That string no longer exists, so the check passes green while the split remains real.

**Impact:** a PostHog funnel built with canonical Title Case step names silently matches only half the steps; the QA gate cannot detect future regressions.

---

## C9 — MEDIUM: Funnel-mode resolution flashes and hard-falls-back to `add_to_cart`

**Evidence:** `components/checkout/express/useCheckoutFunnelMode.ts:83-88`

```ts
const INITIAL_FUNNEL_STATE = { mode: 'add_to_cart', source: 'default', isReady: false, ... };
```

Consumers read **only `mode`, never `isReady`**:

- `app/(storefront)/products/[id]/components/mobile/MobileBuyButton.tsx:15-16`
- `app/(storefront)/products/[id]/components/desktop/DesktopBuyButton.tsx:15-16`
- `app/(storefront)/products/[id]/components/hero/SeedMorphingStickyBar.tsx:78, 293, 311`

When PostHog is off or flags are slow, all three resolvers (`:120-128`, `:144-152`, `:172-174`) settle on **`add_to_cart` for everyone**. `.env.example:470` ships `NEXT_PUBLIC_POSTHOG_ENABLED=false`, so the default deployment never evaluates the flag.

Order writing meanwhile records `checkout_flow = universal_checkout` and omits `$feature/checkout-funnel-mode`.

**Impact:** the experiment appears to have an arm but has no exposure data; users can be visually exposed to one variant while tracked as another.

---

## C10 — MEDIUM: Key/host resolution is split between browser and server

| Surface | Rule | File |
| --- | --- | --- |
| Browser | rejects anything not starting with `phc_` → returns empty key → PostHog never initialises | `app/api/tracking/posthog-config/route.ts:13` |
| Server | accepts **any** key | `lib/tracking/posthog-server.ts:21-37` |
| Server host | silently falls back to `https://us.i.posthog.com` if `POSTHOG_HOST` is a relative proxy path | `lib/tracking/posthog-server.ts:35` |
| Browser host | uses `/ingest` reverse proxy | `app/api/tracking/posthog-config/route.ts:29` |

**Impact:** with only `POSTHOG_KEY` set to a `phx_`/`phs_` personal key, the browser emits nothing while the server keeps sending `order_created`. The funnel degrades to a single step with a mysterious 0 % conversion, and the region/project can silently diverge.

---

## C11 — LOW: `$session_id` is only attached inside a narrow window

`lib/tracking/posthog-order-events.ts:241-246`

```ts
const attachSessionId =
  Boolean(order.posthogSessionId) &&
  (params.event === 'order_created' ||
   (params.event === 'order_confirmed' && withinSessionWindow));
```

Every other lifecycle event (`order_delivered`, `order_cancelled`, `order_refunded`) loses the session, and late confirmations lose it after 30 minutes.

**Impact:** session-scoped funnel and replay correlation break for the back half of the lifecycle.

---

## C12 — LOW: Session recording never restarts after `/account`

`lib/tracking/posthog-client.ts:92, 166-168`

Recording is disabled for `/account` and stopped on navigation, but `startSessionRecording()` is never called on return to a normal route.

**Impact:** replay coverage silently ends for the remainder of the session.

---

## C13 — LOW: PostHog search event drops useful dimensions

`lib/tracking/shop-events.ts:127-132` sends only `query`, `source`, `suggestion_type`, `position`. It omits `result_count`, filters and `page` that `trackSearchEvent` (`lib/tracking/events.ts:46-59`) would have supplied — and that function is itself unused.

---

## Verification checklist for the PostHog UI

Run these in order; each one proves or disproves a conflict within a minute.

1. **Revenue insight → group by `event`.**
   If `order_created`, `order_confirmed` and `order_delivered` all appear, C1 is live and revenue is inflated 3×.

2. **Experiment `checkout-funnel-mode` → inspect conversion events.**
   Mostly-null `$feature/checkout-funnel-mode` proves C2.

3. **Funnel `checkout_started → order_created` → breakdown by `checkout_flow`.**
   `universal_checkout` dominating and the express arms looking empty proves C4 + C6.

4. **Persons list → search for `visitor:`.**
   Those are phantom conversions from C3.

5. **Funnel step `product_added_to_cart` → breakdown by `checkout_flow`.**
   Zero for `buy_now_modal` / `inline_checkout` proves C6 (structural, not behavioural).

---

## Summary table

| ID | Severity | Conflict | Primary evidence |
| --- | --- | --- | --- |
| C1 | CRITICAL | Revenue counted 2–3× per order; purchase semantics differ from GA4/Meta | `lib/tracking/posthog-order-events.ts:247-306` |
| C2 | CRITICAL | `$feature/checkout-funnel-mode` written with wrong variable; CRITICAL gate red | `posthog-order-events.ts:263-265` vs `layer1-official-contract-audit.mjs:163-165` |
| C3 | CRITICAL | Conversion attributed to Meta namespace ID, not PostHog distinct_id | `posthog-order-events.ts:175-178` |
| C4 | CRITICAL | `checkout_flow` hardcoded `universal_checkout`; three meanings collide | `app/checkout/page.tsx:1092`, `posthog-order-events.ts:39-54` |
| C5 | HIGH | Refund/cancel negative revenue emitted twice for one refund | `admin/orders/refunds/route.ts:277-284` + `admin/orders/[id]/route.ts:641-647` |
| C6 | HIGH | Funnel gap: no ATC / buy-now / cart step in express arms | `lib/tracking/shop-events.ts:124-173` |
| C7 | MEDIUM | Wishlist: live path has no PostHog; PostHog path is dead code | `ProductCard.tsx:182`, `lib/tracking/events.ts:90` |
| C8 | MEDIUM | snake_case vs Title Case split; guard string stale | `shop-events.ts:127-168`, audit `:176-180` |
| C9 | MEDIUM | Funnel mode defaults to `add_to_cart`; `isReady` ignored | `useCheckoutFunnelMode.ts:83-88`, `MobileBuyButton.tsx:15-16` |
| C10 | MEDIUM | Browser rejects non-`phc_` key, server accepts any | `posthog-config/route.ts:13` vs `posthog-server.ts:21-37` |
| C11 | LOW | `$session_id` limited to 30-minute window | `posthog-order-events.ts:241-246` |
| C12 | LOW | Session replay never resumes after `/account` | `posthog-client.ts:92, 166-168` |
| C13 | LOW | PostHog search event lacks result_count/filters/page | `shop-events.ts:127-132` |

---

## Out of scope

No code, configuration, schema or evidence artefact was modified by this audit. Fix sequencing, migration of historical revenue semantics, and PostHog project-side setup (revenue property selection, funnel step naming, experiment configuration) are separate follow-up items and require their own gate.
