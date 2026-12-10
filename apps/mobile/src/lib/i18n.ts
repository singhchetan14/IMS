/**
 * English and Nepali strings for the phone app. Every key the web app has
 * (apps/web/src/lib/i18n.tsx) is here with the same text, so both apps say the same thing;
 * a test checks that. Phone-only keys start with `mobile.`. Missing Nepali strings fall back
 * to English, so screens never show a raw key.
 */
export type Lang = 'en' | 'ne';

const en = {
  'nav.home': 'Home',
  'nav.sell': 'Sell',
  'nav.products': 'Products',
  'nav.stock': 'Stock',
  'nav.sales': 'Sales',
  'nav.customers': 'Customers',
  'nav.purchasing': 'Buying',
  'nav.reorder': 'Reorder',
  'nav.counts': 'Counts',
  'nav.transfers': 'Transfers',
  'nav.reports': 'Reports',
  'nav.labels': 'Labels',
  'nav.users': 'Staff',
  'nav.locations': 'Locations',
  'nav.audit': 'Audit',
  'nav.account': 'My account',
  'page.products': 'Products',
  'page.stock': 'Stock',
  'page.reports': 'Reports',
  'page.labels': 'Print labels',
  'action.signOut': 'Sign out',
  'lang.label': 'Language',
  // Phone-only strings.
  'mobile.tab.scan': 'Scan',
  'mobile.tab.receive': 'Receive',
  'mobile.tab.lowStock': 'Low stock',
  'mobile.signIn.title': 'Sign in',
  'mobile.signIn.shop': 'Shop ID',
  'mobile.signIn.email': 'Email',
  'mobile.signIn.password': 'Password',
  'mobile.signIn.submit': 'Sign in',
  'mobile.mfa.title': 'Two-step sign-in',
  'mobile.mfa.code': 'Code from your authenticator app',
  'mobile.mfa.useRecovery': 'Use a recovery code instead',
  'mobile.mfa.recovery': 'Recovery code',
  'mobile.mfa.submit': 'Verify',
  'mobile.home.salesToday': 'Sales today',
  'mobile.home.deliveriesDue': 'Deliveries due',
  'mobile.home.nothingLow': 'Nothing is running low.',
  'mobile.scan.permission': 'Allow the camera to scan barcodes.',
  'mobile.scan.allow': 'Allow camera',
  'mobile.scan.typeCode': 'Or type a barcode or SKU',
  'mobile.scan.find': 'Find',
  'mobile.scan.notFound': 'No item has this barcode or SKU.',
  'mobile.scan.again': 'Scan again',
  'mobile.stock.available': 'available',
  'mobile.stock.onHand': 'on hand',
  'mobile.receive.location': 'Receive into',
  'mobile.receive.add': 'Add item',
  'mobile.receive.save': 'Save delivery',
  'mobile.receive.saved': 'Delivery saved.',
  'mobile.receive.empty': 'Scan or type each item in the delivery.',
  'mobile.counts.empty': 'No counts are open. Start one from the web app.',
  'mobile.counts.finish': 'Finish counting',
  'mobile.counts.counted': 'counted',
  'mobile.lowStock.left': 'left',
  'mobile.lowStock.onOrder': 'on order',
  'mobile.snap.title': 'Snap to add',
  'mobile.snap.soon':
    'Take a photo of a new shoe box. Adding products from a photo is coming soon; for now, add products in the web app.',
  'mobile.snap.take': 'Take photo',
  'mobile.retry': 'Try again',
} as const;

export type MessageKey = keyof typeof en;

const ne: Partial<Record<MessageKey, string>> = {
  'nav.home': 'गृहपृष्ठ',
  'nav.sell': 'बिक्री गर्नुहोस्',
  'nav.products': 'सामान',
  'nav.stock': 'मौज्दात',
  'nav.sales': 'बिक्री',
  'nav.customers': 'ग्राहक',
  'nav.purchasing': 'खरिद',
  'nav.reorder': 'पुनः अर्डर',
  'nav.counts': 'गणना',
  'nav.transfers': 'स्थानान्तरण',
  'nav.reports': 'प्रतिवेदन',
  'nav.labels': 'लेबल',
  'nav.users': 'कर्मचारी',
  'nav.locations': 'स्थान',
  'nav.audit': 'लेखा जाँच',
  'nav.account': 'मेरो खाता',
  'page.products': 'सामान',
  'page.stock': 'मौज्दात',
  'page.reports': 'प्रतिवेदन',
  'page.labels': 'लेबल छाप्नुहोस्',
  'action.signOut': 'बाहिर निस्कनुहोस्',
  'lang.label': 'भाषा',
  'mobile.tab.scan': 'स्क्यान',
  'mobile.tab.receive': 'सामान प्राप्त',
  'mobile.tab.lowStock': 'कम मौज्दात',
  'mobile.signIn.title': 'साइन इन',
  'mobile.signIn.shop': 'पसल आईडी',
  'mobile.signIn.email': 'इमेल',
  'mobile.signIn.password': 'पासवर्ड',
  'mobile.signIn.submit': 'साइन इन गर्नुहोस्',
  'mobile.home.salesToday': 'आजको बिक्री',
  'mobile.home.nothingLow': 'कुनै सामान कम छैन।',
  'mobile.receive.save': 'सुरक्षित गर्नुहोस्',
  'mobile.retry': 'फेरि प्रयास गर्नुहोस्',
};

export const DICTIONARIES: Record<Lang, Partial<Record<MessageKey, string>>> = { en, ne };

export function translate(lang: Lang, key: MessageKey): string {
  return DICTIONARIES[lang][key] ?? en[key];
}
