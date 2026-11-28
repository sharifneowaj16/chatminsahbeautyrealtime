# Minsah Beauty — Meta Tracking System Architecture & Production Proof

> **Purpose:** Permanent technical memory, configuration baseline, and live production verification record for `minsahbeauty.cloud` Meta Pixel + Conversions API (CAPI).  
> **Status:** Production Live (`testMode: false`)  
> **Verified Date:** November 27, 2026  
> **Security Note:** No raw access tokens, API secrets, or credentials are stored in this document.

---

## 1. System Overview & Infrastructure

| Component | Configuration / Details |
| :--- | :--- |
| **Brand / Domain** | Minsah Beauty (`minsahbeauty.cloud` and subdomains) |
| **Business Model** | Multi-brand skincare & cosmetics e-commerce (Bangladesh, COD primary) |
| **Application Stack** | Next.js (App Router), React, TypeScript, Tailwind CSS, Prisma ORM |
| **Local Workspace** | `D:\minsah Beauty latest\chatminsahbeautyrealtime\minsahcodexgpt` |
| **Hosting & Deployment** | Hostinger KVM 2 VPS (`srv1315395`), Docker Swarm via Dokploy + Traefik |
| **Swarm Service** | `minsahbeauty-minsahbeauty-vysjf2` (dual app replicas) |
| **Database & Queue** | Self-hosted PostgreSQL (`minsah_beauty_production-1`) + Redis (BullMQ) |
| **Meta Dataset Name** | `minsahbeauty-tab-1` |
| **Meta Dataset / Pixel ID** | `2227296151518902` |
| **Meta Graph API Version** | `v27.0` |

---

## 2. Tracking Architecture (Browser + Direct Server CAPI)

* **Dual-Channel Setup:** Meta Pixel runs client-side alongside a custom Direct Conversions API (CAPI) endpoint at `/api/facebook-capi`.
* **Transactional Outbox Pattern:** Incoming server events are persisted in PostgreSQL (`MetaEventOutbox`) before dispatch to ensure zero event loss and 1:1 server-side delivery (`attempts = 1` verified).
* **Inline + Worker Dispatch:** Events attempt inline dispatch first; any `PENDING` or retryable rows are automatically picked up by `meta-outbox-dispatcher.worker.ts` (BullMQ) every 5 seconds.
* **COD Purchase Protection:** Browser-side unconfirmed COD purchases are controlled so server-side `Purchase` fires cleanly on real/confirmed orders, training Meta's algorithm on genuine buyers rather than fake COD submissions.
* **No Duplicate Gateway/Partner:** Meta's built-in "Conversions API with Meta" (`Connection pending`) and Partner Integrations are intentionally left disconnected because Direct CAPI is already active.

---

## 3. Production Hardening Patches Applied (Verified `git diff`)

To eliminate race conditions across dual Swarm replicas and between inline dispatch and the BullMQ worker, two safety patches were applied and deployed:

### 3.1 `lib/meta/capi/outbox-repository.ts` — `markMetaOutboxProcessing` Lock
Prevents a second replica or inline call from claiming an active `PROCESSING` row or stealing an active worker lease, while allowing automatic recovery if a worker crashes for more than 2 minutes.

```sql
-- Verified production WHERE clause (lines 220-228)
AND (
  "status" IN ('DISPATCHED', 'RETRY_SCHEDULED', 'PENDING')
  OR ("status" = 'PROCESSING' AND "processingAt" < NOW() - INTERVAL '2 minutes')
)
AND (
  ($2::text IS NULL AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" < NOW()))
  OR "leaseToken" = $2
)
```

### 3.2 `app/api/facebook-capi/route.ts` — Duplicate Dispatch Guard
Skips redundant `requestMetaOutboxDispatch` calls and avoids creating unnecessary BullMQ jobs when a duplicate `eventId` arrives (`outbox.created === false`).

```ts
// Verified production dispatch line (line 569)
const dispatch = outbox.created
  ? await requestMetaOutboxDispatch(outbox.record.id)
  : { queued: true, deliveredInline: false };
```

* **Local Audit Script:** `node scripts/meta-v6-phase4-outbox-audit.mjs`

---

## 4. Production Live Verification Proof (Nov 27, 2026)

### 4.1 Removal of Test Event Code (`META_TEST_EVENT_CODE=TEST36735`)
Removed from Dokploy Environment and reloaded across Docker Swarm.

**Swarm Service Env Check:**
```bash
docker service inspect minsahbeauty-minsahbeauty-vysjf2 \
  --format '{{range .Spec.TaskTemplate.ContainerSpec.Env}}{{println .}}{{end}}' \
  | grep -i TEST_EVENT || echo "CLEAN: Live Ready"
```
**Verified Output:**
```text
CLEAN: Live Ready
```

### 4.2 Live Endpoint & Running Containers Proof
**Command Executed on VPS (`srv1315395`):**
```bash
curl -s https://minsahbeauty.cloud/api/facebook-capi | grep -o '"testMode":[a-z]*' && \
for c in $(docker ps -q --filter "name=minsahbeauty-minsahbeauty"); do \
  echo -n "$c: "; docker exec $c env | grep TEST_EVENT || echo "CLEAN"; \
done
```
**Verified Output:**
```text
"testMode":false
145379b88af9: CLEAN
2397335b959e: CLEAN
0d0450f47311: CLEAN
```

---

## 5. Verified Meta Events Manager Settings (`2227296151518902`)

Audited via Events Manager screenshots on **November 27, 2026**:

| Setting | Verified State | Rationale |
| :--- | :--- | :--- |
| **Traffic permissions (Allow list)** | `minsahbeauty.cloud and subdomains` (Added Nov 27, 2026) | Blocks unauthorized domains from injecting spoofed events into the dataset. |
| **Automatic events (Event setup)** | **Off** | Prevents Meta AI from firing unwanted or duplicate browser events / false COD purchases. |
| **First-party cookies** | **On** | Preserves `_fbp` and `_fbc` cookies for accurate ad attribution. |
| **Automatic website matching** | **On** (All 8 fields: Email, Phone, First/Last Name, Gender, City/State/ZIP, Country, DOB, External ID) | Maximizes Event Match Quality (EMQ) across browser events. |
| **Automatically include more detailed page and product info** | **On** | Enriches product metadata without causing duplicate events. |
| **Measure conversions on customer devices** | **On** | Improves on-device conversion measurement (especially iOS). |
| **Data controls → Core setup** | **Off** | Prevents stripping of custom parameters and URL paths. |
| **Dataset categories** | **None** | Prevents Meta from applying restrictive Health & Wellness data policies to skincare products. |
| **Conversions API with Meta / Partner Integration** | **Not connected** | Direct CAPI is already active; connecting would cause duplicate server events. |
| **Extend attribution uploads / Historical conversion uploads** | **Off** | Only applies to physical-store offline uploads. |

---

## 6. Operational Runbook & Quick Health Checks

### Check Latest Server Events in PostgreSQL
```bash
docker exec 0acd6ddc44ef sh -c 'psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" -c "SELECT \"eventName\",\"status\",\"attempts\",\"createdAt\" FROM \"MetaEventOutbox\" ORDER BY \"createdAt\" DESC LIMIT 5;"'
```

### Existing VPS Monitoring
* Telegram Meta Auditor scripts configured on VPS: `/root/meta-auditor-bot.sh` and `/root/meta-audit-runner.sh` (reports 24-hour CAPI event metrics and outbox health).

---

## 7. Pending Post-Live Actions & Next Milestones

1. **Events Manager Overview & EMQ Check:** After live normal-browser visits to `minsahbeauty.cloud`, wait 20–30 minutes and verify real Browser + Server event counts, deduplication, and EMQ scores in Events Manager → Overview.
2. **Security Token Rotation:** Regenerate previously shared Meta CAPI Access Token and System User Token, update in Dokploy Environment, and click **Save → Reload**.
3. **Periodic Skincare Parameter Check:** Occasionally review **Settings → Data controls → Manage parameter blocking → Review** to confirm Meta has not flagged skincare-related parameters.
4. **GA4 Setup (Next Step):** Audit and configure existing GA4 browser (`gtag.js`) + Server Measurement Protocol setup before launching initial Meta Ads ($5–$8/day single-product, 3-creative angle test).