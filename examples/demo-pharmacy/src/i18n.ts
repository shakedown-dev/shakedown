export type Lang = 'en' | 'ar';

const en = {
  appName: 'Demo Pharmacy',
  login: 'Log in',
  logout: 'Log out',
  username: 'Username',
  password: 'Password',
  invalidLogin: 'Wrong username or password.',
  sell: 'Sell',
  stock: 'Stock',
  receive: 'Receive delivery',
  product: 'Product',
  quantity: 'Quantity',
  sellSubmit: 'Complete sale',
  saleDone: 'Sale complete',
  total: 'Total',
  discount: 'Discount',
  newSale: 'New sale',
  onHand: 'On hand',
  price: 'Price',
  sku: 'SKU',
  supplier: 'Supplier',
  expectedQty: 'Expected quantity',
  receivedQty: 'Received quantity',
  openReceipt: 'Open receipt',
  confirmReceipt: 'Confirm delivery',
  receipt: 'Receipt',
  status: 'Status',
  statusOpen: 'open',
  statusConfirmed: 'confirmed',
  notEnoughStock: 'Not enough stock.',
  needsPharmacist: 'Prescription item: only a pharmacist can sell it.',
  invalidQty: 'Enter a whole quantity of 1 or more.',
  unknownProduct: 'Unknown product.',
  forbidden: 'You do not have access to this page.',
  currency: 'EGP',
  switchLang: 'العربية',
  rx: 'Rx',
} as const;

export type MessageKey = keyof typeof en;

const ar: Record<MessageKey, string> = {
  appName: 'صيدلية تجريبية',
  login: 'تسجيل الدخول',
  logout: 'تسجيل الخروج',
  username: 'اسم المستخدم',
  password: 'كلمة المرور',
  invalidLogin: 'اسم المستخدم أو كلمة المرور غير صحيحة.',
  sell: 'بيع',
  stock: 'المخزون',
  receive: 'استلام شحنة',
  product: 'المنتج',
  quantity: 'الكمية',
  sellSubmit: 'إتمام البيع',
  saleDone: 'تم البيع',
  total: 'الإجمالي',
  discount: 'الخصم',
  newSale: 'بيع جديد',
  onHand: 'المتاح',
  price: 'السعر',
  sku: 'الكود',
  supplier: 'المورد',
  expectedQty: 'الكمية المتوقعة',
  receivedQty: 'الكمية المستلمة',
  openReceipt: 'فتح إذن استلام',
  confirmReceipt: 'تأكيد الاستلام',
  receipt: 'إذن استلام',
  status: 'الحالة',
  statusOpen: 'مفتوح',
  statusConfirmed: 'مؤكد',
  notEnoughStock: 'الكمية غير متوفرة.',
  needsPharmacist: 'صنف بروشتة: يبيعه الصيدلي فقط.',
  invalidQty: 'أدخل كمية صحيحة من 1 أو أكثر.',
  unknownProduct: 'منتج غير معروف.',
  forbidden: 'ليس لديك صلاحية لهذه الصفحة.',
  currency: 'ج.م',
  switchLang: 'English',
  rx: 'روشتة',
};

const dictionaries: Record<Lang, Record<MessageKey, string>> = { en, ar };

export function t(lang: Lang, key: MessageKey): string {
  return dictionaries[lang][key];
}

export function dir(lang: Lang): 'ltr' | 'rtl' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

export function parseLang(value: string | undefined): Lang {
  return value === 'ar' ? 'ar' : 'en';
}
