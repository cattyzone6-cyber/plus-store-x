/**
 * Store website policy pages: privacy, terms, refunds.
 *
 * The owner can write their own text in admin → Settings → Website (settings.website.pages);
 * an empty field shows the built-in text below, filled in with the store's name and support link.
 *
 * Format (rendered as plain text by the store, never as HTML):
 *   "## Heading" lines, "- item" bullet lines, blank lines between paragraphs.
 */
import type { Lang } from '../types';

export const POLICY_SLUGS = ['privacy', 'terms', 'refund'] as const;
export type PolicySlug = (typeof POLICY_SLUGS)[number];
export const isPolicySlug = (x: string): x is PolicySlug => (POLICY_SLUGS as readonly string[]).includes(x);

export interface PolicyVars {
  brand: string;
  /** e.g. @support or "our support chat" when none is set */
  support: string;
}

const TITLES: Record<PolicySlug, Record<Lang, string>> = {
  privacy: { en: 'Privacy policy', ar: 'سياسة الخصوصية' },
  terms: { en: 'Terms of service', ar: 'شروط الاستخدام' },
  refund: { en: 'Refund and warranty policy', ar: 'سياسة الاسترداد والضمان' },
};

export const policyTitle = (slug: PolicySlug, lang: Lang): string => TITLES[slug][lang];

const EN: Record<PolicySlug, string> = {
  privacy: `{brand} sells digital products through this website and our Telegram bot. This page explains what we keep about you and why.

## What we collect
- Your account: your Telegram name, username and id when you sign in with Telegram, or your name and email when you sign up with email.
- Your orders, wallet top-ups and balance, and the messages you send to our support.
- Payment details you give us to confirm a payment, such as a transaction number or a screenshot of a transfer.
- Basic technical data needed to keep you signed in safely, such as the browser you use.

## What we do not collect
- We never see or store your card or bank details. Payments are made through the payment provider you choose.
- Passwords for email accounts are kept by our secure sign-in provider, never by the store.

## How we use it
- To deliver your orders, keep your wallet, and send you your codes and accounts.
- To answer support requests and handle warranty claims.
- To prevent fraud and abuse.
- To tell you about new products or restocks if you have alerts turned on. You can turn them off at any time.

## Sharing
We do not sell your data. We share only what is needed to complete an order: with the payment provider you pay through, and with the supplier of the product you bought.

## Keeping and deleting your data
We keep your account and order history while your account is active, so we can honour warranties and answer questions about past orders. To delete your account, contact {support}.

## Contact
Questions about your privacy: {support}.`,

  terms: `By using the {brand} website or bot you agree to these terms.

## Your account
- You are responsible for your account and for keeping your sign-in details private.
- One person, one account. We may close accounts used for fraud, abuse or chargebacks.

## Products
- We sell digital products: subscriptions, accounts, codes and top-ups. They are delivered on the website, in Telegram, or both.
- Product names and logos belong to their owners. {brand} is an independent seller and is not affiliated with them.
- Each product page shows its duration and conditions. Read them before you buy.

## Prices and wallet
- Prices are shown on the site and can change at any time. You pay the price shown when you place the order.
- Wallet balance can be used for any product on the store. It cannot be withdrawn as cash unless required by law.
- A top-up is added to your wallet once the payment is confirmed.

## Using what you buy
- Follow the instructions that come with your order. Do not change account details unless the instructions say you can.
- Using a product against its owner's rules, or sharing it beyond what was sold, can void the warranty.

## Warranty and refunds
See our refund and warranty policy.

## Changes
We may update these terms. The version on this page is the one that applies.

## Contact
{support}`,

  refund: `Digital products are delivered instantly or within a short time, so the rules below apply instead of a usual return.

## If an order cannot be delivered
The full amount goes back to your wallet automatically, and you can use it for another product.

## Warranty
- Products with a warranty show its length on the order.
- If a product stops working during the warranty and you followed its instructions, open the order and request a replacement, or contact {support} with your order code.
- We replace the product, or, when a replacement is not possible, refund the unused part to your wallet.

## When there is no refund
- The product was delivered and works as described.
- You changed the account details, broke the product's usage rules, or shared it.
- The warranty period has ended.
- You bought the wrong product. Contact us quickly before using it and we will try to help.

## Wallet top-ups
Top-ups are added to your wallet balance. Balance that has not been spent can be refunded to the original payment method in exceptional cases, at our discretion and minus any payment fees.

## How to ask
Contact {support} with your order code. We usually answer within a day.`,
};

const AR: Record<PolicySlug, string> = {
  privacy: `يبيع {brand} منتجات رقمية عبر هذا الموقع وبوت تيليجرام. توضّح هذه الصفحة ما نحتفظ به عنك ولماذا.

## ما نجمعه
- حسابك: اسمك ومعرّفك ورقمك في تيليجرام عند الدخول عبر تيليجرام، أو اسمك وبريدك عند التسجيل بالبريد.
- طلباتك وشحنات محفظتك ورصيدك، والرسائل التي ترسلها للدعم.
- بيانات الدفع التي ترسلها لتأكيد عملية، مثل رقم العملية أو صورة التحويل.
- بيانات تقنية بسيطة لإبقائك مسجّلاً بأمان، مثل نوع المتصفح.

## ما لا نجمعه
- لا نرى ولا نحفظ بيانات بطاقتك أو حسابك البنكي. يتم الدفع عبر مزوّد الدفع الذي تختاره.
- كلمات مرور حسابات البريد يحفظها مزوّد الدخول الآمن، وليس المتجر.

## كيف نستخدمها
- لتسليم طلباتك وإدارة محفظتك وإرسال الأكواد والحسابات.
- للرد على طلبات الدعم ومعالجة طلبات الضمان.
- لمنع الاحتيال وسوء الاستخدام.
- لإعلامك بالمنتجات الجديدة أو عودة التوفر إذا فعّلت التنبيهات، ويمكنك إيقافها متى شئت.

## المشاركة
لا نبيع بياناتك. نشارك فقط ما يلزم لإتمام الطلب: مع مزوّد الدفع الذي تدفع عبره، ومع مورّد المنتج الذي اشتريته.

## الاحتفاظ بالبيانات وحذفها
نحتفظ بحسابك وسجل طلباتك ما دام حسابك فعّالاً، لنتمكن من تطبيق الضمان والإجابة عن الطلبات السابقة. لحذف حسابك تواصل مع {support}.

## التواصل
لأي سؤال عن خصوصيتك: {support}.`,

  terms: `باستخدامك موقع أو بوت {brand} فأنت توافق على هذه الشروط.

## حسابك
- أنت مسؤول عن حسابك وعن الحفاظ على سرية بيانات دخولك.
- حساب واحد لكل شخص. قد نغلق الحسابات المستخدمة في الاحتيال أو سوء الاستخدام أو استرجاع المدفوعات.

## المنتجات
- نبيع منتجات رقمية: اشتراكات وحسابات وأكواد وشحن. تُسلَّم في الموقع أو في تيليجرام أو كليهما.
- أسماء المنتجات وشعاراتها ملك لأصحابها. {brand} بائع مستقل ولا يتبع لهم.
- تعرض صفحة كل منتج مدته وشروطه، فاقرأها قبل الشراء.

## الأسعار والمحفظة
- الأسعار معروضة في الموقع وقد تتغير في أي وقت. تدفع السعر الظاهر عند تقديم الطلب.
- يمكن استخدام رصيد المحفظة لأي منتج في المتجر، ولا يُسحب نقداً إلا إذا فرض القانون ذلك.
- تُضاف الشحنة إلى محفظتك بعد تأكيد الدفع.

## استخدام ما تشتريه
- اتبع التعليمات المرفقة بطلبك، ولا تغيّر بيانات الحساب إلا إذا سمحت التعليمات بذلك.
- استخدام المنتج بما يخالف قواعد مالكه، أو مشاركته بأكثر مما بيع، قد يُسقط الضمان.

## الضمان والاسترداد
راجع سياسة الاسترداد والضمان.

## التعديلات
قد نحدّث هذه الشروط، والنسخة المعروضة في هذه الصفحة هي المعتمدة.

## التواصل
{support}`,

  refund: `تُسلَّم المنتجات الرقمية فوراً أو خلال وقت قصير، لذلك تنطبق القواعد التالية بدلاً من الإرجاع المعتاد.

## إذا تعذّر تسليم الطلب
يعود المبلغ كاملاً إلى محفظتك تلقائياً، ويمكنك استخدامه لمنتج آخر.

## الضمان
- المنتجات المضمونة تُظهر مدة الضمان على الطلب.
- إذا توقف المنتج عن العمل خلال مدة الضمان وكنت قد اتبعت تعليماته، افتح الطلب واطلب الاستبدال، أو تواصل مع {support} مع رقم الطلب.
- نستبدل المنتج، وإذا تعذّر الاستبدال نعيد قيمة المدة غير المستخدمة إلى محفظتك.

## متى لا يوجد استرداد
- تم تسليم المنتج ويعمل كما هو موصوف.
- غيّرت بيانات الحساب أو خالفت قواعد استخدام المنتج أو شاركته.
- انتهت مدة الضمان.
- اشتريت منتجاً بالخطأ. تواصل معنا بسرعة قبل استخدامه وسنحاول المساعدة.

## شحن المحفظة
تُضاف الشحنات إلى رصيد محفظتك. يمكن في حالات استثنائية إعادة الرصيد غير المستخدم إلى وسيلة الدفع الأصلية، حسب تقديرنا وبعد خصم رسوم الدفع.

## كيف تطلب
تواصل مع {support} مع رقم الطلب. نرد عادةً خلال يوم.`,
};

/** The page text: the owner's own if set, else the built-in one filled in. */
export function policyBody(slug: PolicySlug, lang: Lang, custom: Partial<Record<string, string>>, vars: PolicyVars): string {
  const own = (custom[`${slug}_${lang}`] || custom[`${slug}_${lang === 'ar' ? 'en' : 'ar'}`] || '').trim();
  const text = own || (lang === 'ar' ? AR : EN)[slug];
  return text.replace(/\{brand\}/g, vars.brand).replace(/\{support\}/g, vars.support);
}
