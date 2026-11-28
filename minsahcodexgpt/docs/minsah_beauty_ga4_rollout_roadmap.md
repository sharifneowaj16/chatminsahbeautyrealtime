# Minsah Beauty — GA4 Full-Feature Rollout Roadmap

- **Store:** `https://minsahbeauty.cloud`
- **GA4 Measurement ID:** `G-TCVDQN299Q`
- **Tracking Stack:** Meta Pixel + Meta CAPI (Server) + GA4 (`gtag.js` + Server Measurement Protocol)
- **Live Verification Status:** 100/100 Verified (28 Nov 2026 — Browser Funnel + Server COD `purchase` + Session Match)
- **Architecture Rule:** Zero extra npm packages, zero extra VPS RAM load (Phase 0 বাদে সবকিছুই GA4 Dashboard সেটিংস)

---

## Roadmap Overview

| Phase | কখন করবে | মূল কাজ | সার্ভার/অ্যাপ লোড |
|---|---|---|---|
| **Phase 0** | **আজই (অ্যাড চালুর আগে)** | Meta Test Mode বন্ধ + GA4 Secret রোটেট + Data Retention ১৪ মাস | ০ বাড়তি লোড |
| **Phase 1** | **অ্যাড চালুর ৭ দিন পর** | Hostname Allowlist + Search Console লিংক + Custom Dimension | ০ বাড়তি লোড |
| **Phase 2** | **১৪–৩০ দিন পর** | Drag-and-Drop ড্যাশবোর্ড + Analytics Advisor ও AI চ্যানেল রিভিউ | ০ বাড়তি লোড |
| **Phase 3** | **ভবিষ্যতে (স্কেলিং)** | Google Ads লিংক + Cross-Channel Budgeting + GBP / BigQuery | শুধু Ads চালালে |

---

## Phase 0: প্রোডাকশন গো-লাইভ ও বেসিক সেফটি (আজই করবে)

অ্যাড চালু করার আগে এই ধাপটি সম্পন্ন করা আবশ্যক, যাতে Meta-র আসল ইভেন্ট টেস্ট ট্যাবে আটকে না থাকে এবং GA4-এর সিক্রেট ও ডেটা রিটেনশন নিরাপদ থাকে।

- [ ] **GA4 API Secret রোটেট:**
  - Path: `analytics.google.com` -> `Admin` -> `Data streams` -> `Web (G-TCVDQN299Q)` -> `Measurement Protocol API secrets`
  - পুরোনো `CCN7...` সিক্রেটটি ডিলিট করে নতুন একটি সিক্রেট তৈরি ও কপি করো।
- [ ] **Dokploy Environment আপডেট ও Deploy:**
  - `GA4_API_SECRET=` নতুন কপি করা সিক্রেট বসাও।
  - `META_ALLOW_PROD_TEST_EVENTS` লাইনটি মুছে ফেলো (অথবা `false` দাও)।
  - `META_TEST_EVENT_CODE` ভ্যালু ফাঁকা করো (অথবা লাইনটি মুছে ফেলো)।
  - **Save -> Deploy** দাও।
- [ ] **Data Retention ১৪ মাস সেট করো:**
  - Path: `Admin` -> `Data collection and modification` -> `Data retention`
  - Event data retention ডিফল্ট **2 months** থেকে বাড়িয়ে **14 months** করে Save করো।
- [ ] **টেস্ট অর্ডার ক্লিনআপ (ঐচ্ছিক):**
  - অ্যাডমিন প্যানেল থেকে টেস্ট অর্ডার `2811202601` (840 BDT) **Cancelled / Refunded** করলে GA4 `refund` ওয়ার্কারও ভেরিফাই হবে এবং রিপোর্টের টেস্ট রেভিনিউ ব্যালেন্স হয়ে যাবে।

### Phase 0 VPS গো-লাইভ ভেরিফিকেশন কমান্ড

Deploy শেষে VPS Terminal-এ নিচের কমান্ডটি চালিয়ে কনফার্ম করো:

```bash
curl -s https://minsahbeauty.cloud/api/tracking/ga4-config && echo ""
curl -s https://minsahbeauty.cloud/api/facebook-capi | grep -o '"testMode":[a-z]*'
docker exec $(docker ps -q --filter "name=minsahbeauty-minsahbeauty" | head -n 1) env | grep -iE "GA4_API_SECRET|META_ALLOW_PROD_TEST|META_TEST_EVENT" | sed -E 's/(SECRET=)(.{4}).*/\1\2***MASKED***/' | sort
```

**Pass Criteria:**
- `{"enabled":true,"measurementId":"G-TCVDQN299Q"}`
- `"testMode":false`
- `GA4_API_SECRET`-এ `CCN7` বাদে নতুন প্রিফিক্স দেখাবে।

---

## Phase 1: ডেটা ক্লিনিং ও অর্গানিক লিংক (অ্যাড চালুর ৭ দিন পর)

- [ ] **Hostname Allowlist (স্প্যাম ট্র্যাফিক ব্লক):**
  - Path: `Admin` -> `Data collection and modification` -> `Data filters`
  - শুধু `minsahbeauty.cloud` ডোমেইনের জন্য **Include** ফিল্টার তৈরি করো।
  - প্রথমে ২–৩ দিন **Testing** মোডে রেখে ডেটা ঠিকঠাক ঢুকছে নিশ্চিত হলে **Active** করো।
- [ ] **Google Search Console লিংক:**
  - Path: `Admin` -> `Product links` -> `Search Console links`
  - `minsahbeauty.cloud` কানেক্ট করো, যাতে গুগল সার্চের ফ্রি অর্গানিক কিওয়ার্ড ও ক্লিক GA4-এ দেখা যায়।
- [ ] **Custom Dimension (`purchase_source`) রেজিস্টার:**
  - Path: `Admin` -> `Data display` -> `Custom definitions` -> `Create custom dimension`
  - Event parameter হিসেবে `purchase_source` যোগ করো। এতে রিপোর্টে আলাদাভাবে `cod_phone_confirmed` বনাম অনলাইন পেমেন্ট সেলস দেখা যাবে।
  - **সতর্কতা:** কখনোই `order_number` বা `transaction_id`-কে Custom Dimension বানাবে না—অর্ডার বাড়লে high-cardinality এর কারণে GA4 রিপোর্ট `(other)` রো-তে ভেঙে যায়।
- [ ] **Google Signals (ঐচ্ছিক):**
  - Path: `Admin` -> `Data collection and modification` -> `Data collection`
  - কাস্টমারের বয়স/জেন্ডার ডেমোগ্রাফিক ও ক্রস-ডিভাইস ডেটা দেখতে চাইলে অন করো।

---

## Phase 2: ড্যাশবোর্ড ও AI ইনসাইটস (১৪–৩০ দিনের রিয়েল ট্র্যাফিক জমার পর)

- [ ] **Drag-and-Drop কাস্টম ড্যাশবোর্ড তৈরি:**
  - GA4-এর **Reports** থেকে একটি ডেইলি বিজনেস ড্যাশবোর্ড সাজাও, যেখানে এক স্ক্রিনে থাকবে:
    1. Daily Revenue ও `purchase` কাউন্ট (`purchase_source` অনুযায়ী COD vs Online)
    2. Meta Ads UTM Campaign অনুযায়ী সেলস ও কনভার্সন রেট (`utm_source`, `utm_medium`, `utm_campaign`)
    3. Top Products ফানেল (`view_item` -> `add_to_cart` -> `begin_checkout` -> `purchase`)
- [ ] **Analytics Advisor ও Anomaly Alerts:**
  - হোম পেজের AI Insights ও Advisor চালু হয়েছে কি না চেক করো।
  - হঠাৎ ট্র্যাফিক বা চেকআউট ড্রপ করলে ইমেইল অ্যালার্ট পাওয়ার জন্য Custom Insights সেট করো।
- [ ] **AI Assistant চ্যানেল মনিটরিং:**
  - Path: `Reports` -> `Acquisition` -> `Traffic acquisition`
  - ChatGPT, Gemini, Claude বা Perplexity থেকে আসা অর্গানিক ভিজিটর আলাদা `AI Assistant` চ্যানেলে ট্র্যাক হচ্ছে কি না রিভিউ করো।
- [ ] **Conversion Window টিউনিং:**
  - বিউটি ও স্কিনকেয়ার কাস্টমারের সিদ্ধান্ত নেওয়ার সময় (রিপিট ভিজিট) বুঝে প্রয়োজন হলে ক্লিক-থ্রু কনভার্সন উইন্ডো অ্যাডজাস্ট করো।

---

## Phase 3: ফিউচার স্কেলিং (প্রয়োজন হলে)

- [ ] **Google Ads ইন্টিগ্রেশন:**
  - যেদিন Google Search বা Shopping Ads শুরু করবে, সেদিন `Admin` -> `Product links` -> `Google Ads links` কানেক্ট করো।
  - Dokploy Environment-এ `NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_ID` এবং `NEXT_PUBLIC_GOOGLE_ADS_CONVERSION_LABEL` বসিয়ে Deploy দাও।
- [ ] **Cross-Channel Budgeting:**
  - Meta Ads + Google Ads একসাথে চললে GA4-এর `Advertising` -> `Budgeting` (Projection ও Scenario Plans) দিয়ে বাজেট প্ল্যানিং করো।
- [ ] **Google Business Profile (GBP) লিংক:**
  - লোকাল ম্যাপস লিস্টিং বা স্টোর পিকআপ চালু করলে GBP লিংক করে কল ও ডিরেকশন ক্লিক ট্র্যাক করো।
- [ ] **BigQuery Export (অ্যাডভান্সড):**
  - ভবিষ্যতে নিজের PostgreSQL অর্ডার ডেটার সাথে GA4 র-ইভেন্ট SQL দিয়ে মেলাতে চাইলে ফ্রি BigQuery লিংক চালু করো।

---

## Quick Reference: Verified Setup Guardrails

- **COD Purchase Trigger:** চেকআউট সাবমিটে নয়, শুধু অ্যাডমিন **Phone Confirm** (অথবা Online Paid) করলেই সার্ভার থেকে Meta CAPI ও GA4 MP `purchase` ফায়ার হয়।
- **Server MP Enrichment:** `gaClientId`, GS2 `gaSessionId`, `ip_override`, `user_agent`, এবং `consent` প্যারামিটার অলরেডি সক্রিয় ও `ENFORCE_RECOMMENDATIONS` ভ্যালিডেটেড।
- **Staff Traffic Protection:** নিজের Wi-Fi (`STAFF_IPS`) থেকে টেস্ট করলে ট্র্যাফিক ফিল্টার ইভেন্ট ব্লক করে; ভবিষ্যতে ম্যানুয়াল টেস্টের সময় মোবাইল ডেটা/হটস্পট ব্যবহার করবে।
- **Lightweight Policy:** অপ্রয়োজনীয় থার্ড-পার্টি পিক্সেল ও Clarity অফ রাখো; ভবিষ্যতে সেশন রিপ্লে বা JS এরর ট্র্যাকিং লাগলে Self-host না করে হালকা কনফিগে **PostHog Cloud** ব্যবহার করবে।