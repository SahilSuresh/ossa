// Ossa Pro subscriptions through RevenueCat (App Store now, Google Play later).
// The web app never sees prices it can't trust: everything here comes from the store.
import { Platform } from "react-native";
import { isRunningInExpoGo } from "expo";

const KEYS = {
  ios: "appl_ssUeDBDxpYWKoLtIbuRSzypRESh", // RevenueCat public SDK key (safe to ship in the app)
  android: "", // add the goog_ key when Android is set up in RevenueCat
};
export const ENTITLEMENT = "pro";

let P = null;
let ready = false;
const key = KEYS[Platform.OS] || "";

if (key && !isRunningInExpoGo()) {
  try {
    P = require("react-native-purchases").default;
  } catch (e) {
    P = null;
  }
}

export const available = !!P;

export function setup(onChange) {
  if (!P || ready) return;
  try {
    P.configure({ apiKey: key });
    ready = true;
    P.addCustomerInfoUpdateListener((info) => onChange(summarise(info)));
  } catch (e) {
    ready = false;
  }
}

// what the web app needs to know about the subscription
export function summarise(info) {
  const e = info && info.entitlements && info.entitlements.active && info.entitlements.active[ENTITLEMENT];
  return {
    active: !!e,
    product: e ? e.productIdentifier : null,
    expires: e ? e.expirationDate : null,
    willRenew: e ? !!e.willRenew : false,
    trial: e ? e.periodType === "TRIAL" : false,
    userId: info ? info.originalAppUserId : null,
    manage: info ? info.managementURL : null,
  };
}

export async function status() {
  if (!P || !ready) return { active: false, unavailable: true };
  const info = await P.getCustomerInfo();
  return summarise(info);
}

function pkgOut(p) {
  const s = p.product || {};
  const intro = s.introPrice
    ? { price: s.introPrice.price, priceString: s.introPrice.priceString, unit: s.introPrice.periodUnit, units: s.introPrice.periodNumberOfUnits, cycles: s.introPrice.cycles }
    : null;
  return {
    id: p.identifier,
    type: p.packageType,
    product: s.identifier,
    title: s.title,
    price: s.price,
    priceString: s.priceString,
    currency: s.currencyCode,
    period: s.subscriptionPeriod,
    intro,
    pricePerWeekString: s.pricePerWeekString || null,
    pricePerMonthString: s.pricePerMonthString || null,
  };
}

// the packages in the current offering, with the free week only where this person can still get it
export async function offerings() {
  if (!P || !ready) return { ok: false, why: "unavailable" };
  const o = await P.getOfferings();
  const cur = o && o.current;
  if (!cur) return { ok: false, why: "no-offering" };
  const packages = cur.availablePackages.map(pkgOut);
  if (Platform.OS === "ios") {
    try {
      const ids = packages.map((x) => x.product);
      const el = await P.checkTrialOrIntroductoryPriceEligibility(ids);
      packages.forEach((x) => {
        const r = el[x.product];
        x.introEligible = r ? r.status === 2 : !!x.intro; // 2 = eligible
      });
    } catch (e) {
      packages.forEach((x) => (x.introEligible = !!x.intro));
    }
  } else packages.forEach((x) => (x.introEligible = !!x.intro));
  return { ok: true, offering: cur.identifier, packages };
}

export async function buy(id) {
  if (!P || !ready) return { ok: false, why: "unavailable" };
  const o = await P.getOfferings();
  const pkg = o && o.current && o.current.availablePackages.find((p) => p.identifier === id);
  if (!pkg) return { ok: false, why: "no-package" };
  try {
    const r = await P.purchasePackage(pkg);
    return { ok: true, pro: summarise(r.customerInfo) };
  } catch (e) {
    if (e && e.userCancelled) return { ok: false, cancelled: true };
    return { ok: false, why: (e && e.message) || "error" };
  }
}

export async function restore() {
  if (!P || !ready) return { ok: false, why: "unavailable" };
  try {
    const info = await P.restorePurchases();
    return { ok: true, pro: summarise(info) };
  } catch (e) {
    return { ok: false, why: (e && e.message) || "error" };
  }
}

export async function manage() {
  if (!P || !ready) return false;
  try {
    await P.showManageSubscriptions();
    return true;
  } catch (e) {
    return false;
  }
}

// The funnel (30 Nov): a few RevenueCat attributes on this customer, so the dashboard's Customers list shows how far
// each install got before the paywall. Strings only; no names, answers, workouts or health data ever go in here.
//   ob_step      furthest intro step this session, e.g. "09 days" (the paywall is "19 pro"); "done" after the intro
//   paywall_at   when the paywall first showed this session (ISO time); paywall_where: onboarding, lock, plan…
//   cta_plan     the plan last tapped on Start; cta_result: tapped, trial, paid, cancelled or error
const F = { step: -1, seen: false };
export function funnel(ev, p) {
  if (!P || !ready || !ev) return;
  p = p || {};
  const a = {};
  if (ev === "onboarding_step") {
    const n = Number(p.step);
    if (p.id === "freed") a.ob_step = "done";
    else if (Number.isFinite(n) && n > F.step) {
      F.step = n;
      a.ob_step = String(n).padStart(2, "0") + " " + String(p.id || "");
      if (p.id === "pro") {
        ev = "paywall_view";
        p = { where: "onboarding" };
      }
    }
  }
  if (ev === "paywall_view" && !F.seen) {
    F.seen = true;
    a.paywall_at = new Date().toISOString();
    a.paywall_where = String(p.where || "");
  }
  if (ev === "paywall_cta") {
    a.cta_plan = String(p.plan || "");
    a.cta_result = "tapped";
  }
  if (ev === "purchase") a.cta_result = p.trial ? "trial" : "paid";
  if (ev === "purchase_cancel") a.cta_result = "cancelled";
  if (ev === "purchase_error") a.cta_result = "error";
  if (!Object.keys(a).length) return;
  try {
    P.setAttributes(a);
  } catch (e) {}
}
