import fs from 'node:fs';

const checks = [];
function check(label, condition) {
  checks.push({ label, ok: Boolean(condition) });
}
function read(path) {
  return fs.readFileSync(path, 'utf8');
}

const checkout = read('app/checkout/page.tsx');
const bkash = read('app/checkout/payment/bkash/page.tsx');
const nagad = read('app/checkout/payment/nagad/page.tsx');
const pkg = JSON.parse(read('package.json'));

check('checkout removes blocking alert UX', !checkout.includes('alert('));
check('checkout has inline checkout error state', checkout.includes('checkoutError') && checkout.includes('setCheckoutError'));
check('checkout has structured field errors', checkout.includes('type CheckoutFieldErrors') && checkout.includes('fieldErrors'));
check('checkout validates BD phone client-side', checkout.includes('isValidBdMobileNumber') && checkout.includes('^01[3-9]'));
check('checkout normalizes phone input', checkout.includes('normalizeBdMobileNumber'));
check('checkout validates BD phone inline', checkout.includes('errors.phoneNumber ='));
check('checkout validates Street address inline', checkout.includes('errors.streetAddress ='));
check('checkout validates City/Zone/Area inline', checkout.includes('errors.city =') && checkout.includes('errors.zone =') && checkout.includes('errors.area ='));
check('checkout keeps approved address fields', checkout.includes('shippingForm.fullName') && checkout.includes('shippingForm.phoneNumber') && checkout.includes('shippingForm.streetAddress'));
check('checkout renders inline field errors', checkout.includes('fieldErrors.fullName') && checkout.includes('fieldErrors.phoneNumber'));
check('checkout exposes disabled CTA state', checkout.includes('placeOrderDisabled') && checkout.includes('orderButtonLabel'));
check('checkout handles delivery calculating loading state', checkout.includes('deliveryState === "loading"'));
check('checkout has online payment preparation state', checkout.includes('isPlacingOrder'));
check('checkout maps server errors to friendly copy', checkout.includes('getFriendlyCheckoutError') && checkout.includes('IDEMPOTENCY_PAYLOAD_MISMATCH') && checkout.includes('PATHAO_HOME_DELIVERY_UNAVAILABLE'));
check('checkout keeps idempotency retry guard', checkout.includes('Idempotency-Key') && checkout.includes('checkoutIdempotencyKeyRef'));

for (const [label, page, gateway] of [
  ['bKash', bkash, 'bkash'],
  ['Nagad', nagad, 'nagad'],
]) {
  check(`${label} payment page has friendly error mapper`, page.includes('getFriendlyPaymentError'));
  check(`${label} payment page has inline phone validation`, page.includes('phoneValidationMessage') && page.includes(`valid BD ${label} number din`));
  check(`${label} payment page exposes disabled reason`, page.includes('paymentBlockReason') && page.includes('Order details load hocche'));
  check(`${label} payment page uses aria-invalid for phone`, page.includes(`aria-describedby={phoneValidationMessage ? '${gateway}-phone-error' : undefined}`));
  check(`${label} payment page has redirecting loading state`, page.includes(`Redirecting to ${label}...`));
  check(`${label} payment page uses server summary`, page.includes('/payment-summary?gateway=') && page.includes('Amount is loaded from the server order'));
}

check('package exposes phase9 UX audit script', pkg.scripts?.['qa:phase9-checkout-ux'] === 'node scripts/phase9-checkout-payment-ux-polish-audit.mjs');

for (const item of checks) {
  console.log(`${item.ok ? '✅' : '❌'} ${item.label}`);
}

const failed = checks.filter((item) => !item.ok);
if (failed.length) {
  console.error(`\nPhase 9 checkout/payment UX polish audit failed: ${failed.length}/${checks.length} checks failed.`);
  process.exit(1);
}

console.log(`\nPhase 9 checkout/payment UX polish audit: ${checks.length}/${checks.length} checks passed.`);
