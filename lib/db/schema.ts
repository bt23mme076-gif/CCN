import { pgTable, text, integer, boolean, timestamp, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

export const superAdmins = pgTable('super_admins', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  password_hash: text('password_hash').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const operators = pgTable('operators', {
  id: text('id').primaryKey(), // slug, e.g. 'ccn', 'reliancecable'
  name: text('name').notNull(), // display name
  business_name: text('business_name').notNull(),
  subdomain: text('subdomain').notNull().unique(), // ccn → ccn.yourdomain.com
  cashfree_vendor_id: text('cashfree_vendor_id'), // set after Easy Split KYC
  commission_percent: integer('commission_percent').notNull().default(10), // CCN's cut
  kyc_status: text('kyc_status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  status: text('status').notNull().default('active'), // 'active' | 'pending' | 'suspended'
  // Branding — shown on customer-facing pages for this operator's subdomain
  logo_url: text('logo_url'),
  primary_color: text('primary_color').default('#6366f1'), // hex color for buttons/accents
  tagline: text('tagline'),
  support_phone: text('support_phone'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  name: text('name').notNull(),
  mobile: text('mobile').notNull().unique(),
  stb_number: text('stb_number').notNull(),
  area: text('area').notNull(),
  pin_hash: text('pin_hash').notNull(),
  outstanding_balance: integer('outstanding_balance').default(0).notNull(), // in rupees, cash dues
  notes: text('notes'),
  fast_recharge_enabled: boolean('fast_recharge_enabled').default(false).notNull(),
  fast_recharge_amount: integer('fast_recharge_amount').default(0).notNull(), // in paise
  payment_mode: text('payment_mode').default('default').notNull(), // 'default' (follow global PayU switch) | 'payu' | 'upi' — 'payu'/'upi' override the global switch
  created_at: timestamp('created_at').defaultNow().notNull(),
  deleted_at: timestamp('deleted_at'), // soft-delete: set by admin "delete", cleared/purged only by super admin
});

export const plans = pgTable('plans', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  name: text('name').notNull(),
  price: integer('price').notNull(), // in paise
  duration_days: integer('duration_days').notNull(),
  channels: text('channels').array().notNull(),
  is_popular: boolean('is_popular').default(false).notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// Additional STB connections for a customer (beyond their primary stb_number)
export const customerConnections = pgTable('customer_connections', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  stb_number: text('stb_number').notNull(),
  area: text('area').notNull().default(''),
  label: text('label'), // optional nickname e.g. "Home", "Office"
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('cust_conns_customer_id_idx').on(table.customer_id),
}));

export const recharges = pgTable('recharges', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  customer_id: text('customer_id').notNull().references(() => customers.id),
  // null = primary STB (customers.stb_number); set = additional connection
  connection_id: text('connection_id').references(() => customerConnections.id),
  plan_id: text('plan_id').references(() => plans.id),
  plan_name: text('plan_name').notNull(),
  duration_days: integer('duration_days'), // overrides plan's default duration when a multi-month recharge was bought
  amount: integer('amount').notNull(), // in paise
  due_amount_paise: integer('due_amount_paise').default(0), // portion of `amount` that was the customer's pre-existing due, combined into this same payment
  status: text('status').notNull(), // 'pending' | 'paid' | 'activated' | 'failed'
  cashfree_order_id: text('cashfree_order_id'),
  cashfree_payment_id: text('cashfree_payment_id'),
  cashfree_signature: text('cashfree_signature'),
  upi_reference: text('upi_reference'), // customer-submitted UTR/transaction ref for manual UPI verification
  paid_at: timestamp('paid_at'),
  activated_at: timestamp('activated_at'),
  activated_by: text('activated_by'),
  expires_at: timestamp('expires_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
  deleted_at: timestamp('deleted_at'), // soft-delete: set by admin "delete", cleared/purged only by super admin
}, (table) => ({
  customerIdx: index('recharges_customer_id_idx').on(table.customer_id),
  statusIdx: index('recharges_status_idx').on(table.status),
}));

export const admins = pgTable('admins', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  username: text('username').notNull(),
  password_hash: text('password_hash').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  // Usernames only need to be unique within an operator, not platform-wide —
  // every operator should be able to have an admin called "admin".
  operatorUsernameIdx: uniqueIndex('admins_operator_username_idx').on(table.operator_id, table.username),
}));

export const announcements = pgTable('announcements', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  text: text('text').notNull(),
  is_active: boolean('is_active').default(true).notNull(),
  speed: integer('speed').default(30).notNull(), // seconds for one full scroll (lower = faster)
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// Customer-specific plan price overrides
export const customerPriceOverrides = pgTable('customer_price_overrides', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  plan_id: text('plan_id').notNull().references(() => plans.id, { onDelete: 'cascade' }),
  custom_price: integer('custom_price').notNull(), // in paise
  note: text('note'), // optional admin note e.g. "Loyal customer discount"
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  // /api/plans looks up overrides by customer_id on every logged-in page load.
  customerIdx: index('price_overrides_customer_id_idx').on(table.customer_id),
}));

// Customer-specific multi-month recharge discounts, set per plan per duration tier (3/6/12 months)
export const customerPlanDiscounts = pgTable('customer_plan_discounts', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  plan_id: text('plan_id').notNull().references(() => plans.id, { onDelete: 'cascade' }),
  months: integer('months').notNull(), // 3, 6, or 12
  discount_percent: integer('discount_percent').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('plan_discounts_customer_id_idx').on(table.customer_id),
  uniqueCombo: uniqueIndex('plan_discounts_customer_plan_months_idx').on(table.customer_id, table.plan_id, table.months),
}));

export const accessories = pgTable('accessories', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  name: text('name').notNull(),
  price: integer('price').notNull(), // in paise
  description: text('description'),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const advertisements = pgTable('advertisements', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  business_name: text('business_name').notNull(),
  image_data: text('image_data').notNull(), // base64 data URL or external https URL
  phone: text('phone'),
  is_active: boolean('is_active').default(true).notNull(),
  expires_at: timestamp('expires_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const channels = pgTable('channels', {
  id: integer('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  name: text('name').notNull(),
  hd_sd: text('hd_sd').notNull(),
  genre: text('genre').notNull(),
  epg: integer('epg').notNull(),
  type: text('type').notNull(),
  mrp: integer('mrp').notNull(), // in paise
  price: integer('price').notNull(), // in paise
  is_active: boolean('is_active').default(true).notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});


export const accessoryOrders = pgTable('accessory_orders', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  customer_id: text('customer_id').notNull().references(() => customers.id),
  accessory_id: text('accessory_id').notNull().references(() => accessories.id),
  accessory_name: text('accessory_name').notNull(),
  amount: integer('amount').notNull(), // in paise
  status: text('status').notNull(), // 'pending' | 'paid' | 'delivered' | 'failed'
  cashfree_order_id: text('cashfree_order_id'),
  cashfree_payment_id: text('cashfree_payment_id'),
  cashfree_signature: text('cashfree_signature'),
  upi_reference: text('upi_reference'),
  paid_at: timestamp('paid_at'),
  delivered_at: timestamp('delivered_at'),
  delivered_by: text('delivered_by'),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('acc_orders_customer_id_idx').on(table.customer_id),
  statusIdx: index('acc_orders_status_idx').on(table.status),
}));

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('push_subs_customer_id_idx').on(table.customer_id),
}));

// Relations
export const customersRelations = relations(customers, ({ many }) => ({
  recharges: many(recharges),
  priceOverrides: many(customerPriceOverrides),
  accessoryOrders: many(accessoryOrders),
  connections: many(customerConnections),
}));

export const customerConnectionsRelations = relations(customerConnections, ({ one, many }) => ({
  customer: one(customers, { fields: [customerConnections.customer_id], references: [customers.id] }),
  recharges: many(recharges),
}));

export const plansRelations = relations(plans, ({ many }) => ({
  recharges: many(recharges),
  priceOverrides: many(customerPriceOverrides),
}));

export const customerPriceOverridesRelations = relations(customerPriceOverrides, ({ one }) => ({
  customer: one(customers, { fields: [customerPriceOverrides.customer_id], references: [customers.id] }),
  plan: one(plans, { fields: [customerPriceOverrides.plan_id], references: [plans.id] }),
}));

export const rechargesRelations = relations(recharges, ({ one }) => ({
  customer: one(customers, { fields: [recharges.customer_id], references: [customers.id] }),
  connection: one(customerConnections, { fields: [recharges.connection_id], references: [customerConnections.id] }),
  plan: one(plans, { fields: [recharges.plan_id], references: [plans.id] }),
}));

export const accessoriesRelations = relations(accessories, ({ many }) => ({
  orders: many(accessoryOrders),
}));

export const accessoryOrdersRelations = relations(accessoryOrders, ({ one }) => ({
  customer: one(customers, {
    fields: [accessoryOrders.customer_id],
    references: [customers.id],
  }),
  accessory: one(accessories, {
    fields: [accessoryOrders.accessory_id],
    references: [accessories.id],
  }),
}));

export const retrackRequests = pgTable('retrack_requests', {
  id: text('id').primaryKey(),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  customer_name: text('customer_name').notNull(),
  stb_number: text('stb_number').notNull(),
  mobile: text('mobile').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'done'
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const adminPushSubscriptions = pgTable('admin_push_subscriptions', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id), // whose alerts this device receives; set on (re-)subscribe
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const settlements = pgTable('settlements', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  cashfree_settlement_id: text('cashfree_settlement_id'),
  amount_paise: integer('amount_paise').notNull(),
  settled_at: timestamp('settled_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const refunds = pgTable('refunds', {
  id: text('id').primaryKey(),
  recharge_id: text('recharge_id').references(() => recharges.id),
  operator_id: text('operator_id').references(() => operators.id),
  amount_paise: integer('amount_paise').notNull(),
  cashfree_refund_id: text('cashfree_refund_id'),
  reason: text('reason'),
  status: text('status').notNull().default('pending'), // 'pending' | 'processed' | 'failed'
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const employees = pgTable('employees', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  name: text('name').notNull(),
  is_active: boolean('is_active').notNull().default(true),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// Single-row global config, editable from the superadmin panel. Row id is
// always 'global' — there's only ever one.
export const appSettings = pgTable('app_settings', {
  id: text('id').primaryKey().default('global'),
  payu_enabled: boolean('payu_enabled').notNull().default(true), // false = UPI for customers on payment_mode 'default'; per-customer 'payu'/'upi' override it
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

export const expenses = pgTable('expenses', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  title: text('title').notNull(),
  amount: integer('amount').notNull(), // in rupees
  category: text('category').notNull(), // 'salary' | 'rent' | 'maintenance' | 'fuel' | 'other'
  employee_id: text('employee_id').references(() => employees.id),
  note: text('note'),
  date: timestamp('date').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

// Paid banner ads shown on the CCN live stream (OBS "L shape add" / "Full Screen add" scenes).
// Packages are the price list the admin maintains; bookings are what advertisers submit from /advertise.
export const streamAdPackages = pgTable('stream_ad_packages', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  ad_type: text('ad_type').notNull(), // 'l_shape' | 'full_screen'
  name: text('name').notNull(), // e.g. '1 Day L-Shape'
  description: text('description'), // banner size / timing guidance shown to advertisers
  price: integer('price').notNull(), // in paise
  duration_days: integer('duration_days').notNull().default(1),
  is_active: boolean('is_active').default(true).notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const streamAdBookings = pgTable('stream_ad_bookings', {
  id: text('id').primaryKey(), // doubles as the PayU txnid
  operator_id: text('operator_id').references(() => operators.id),
  package_id: text('package_id').references(() => streamAdPackages.id, { onDelete: 'set null' }),
  ad_type: text('ad_type').notNull(), // 'l_shape' | 'full_screen'
  package_name: text('package_name').notNull(),
  duration_days: integer('duration_days').notNull(),
  amount: integer('amount').notNull(), // in paise
  advertiser_name: text('advertiser_name').notNull(),
  business_name: text('business_name'),
  phone: text('phone').notNull(),
  banner_data: text('banner_data').notNull(), // base64 data URL
  scroll_text: text('scroll_text'), // optional ticker line under the banner
  start_date: timestamp('start_date'),
  end_date: timestamp('end_date'),
  notes: text('notes'), // advertiser's message
  admin_note: text('admin_note'),
  status: text('status').notNull(), // 'pending' (unpaid) | 'paid' | 'approved' | 'live' | 'completed' | 'rejected' | 'failed'
  upi_reference: text('upi_reference'),
  paid_at: timestamp('paid_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  statusIdx: index('stream_ad_bookings_status_idx').on(table.status),
}));

// Per-MSO "recharges paused" switch — flipped by the admin when that MSO's
// own portal is down and plans can't be activated. id = `${operatorId}:${mso}`.
export const rechargePauses = pgTable('recharge_pauses', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').notNull(),
  mso: text('mso').notNull(), // see lib/mso.ts — 'gtpl' | 'nxt'
  paused: boolean('paused').notNull().default(false),
  message: text('message'),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// UPI AutoPay set up outside this app: the admin makes a per-customer mandate
// QR in the Collect app and uploads it here. Nothing here talks to Collect —
// statuses are moved by the customer and admin, and each month's debit is
// recorded by the admin ("Received"), which creates a normal paid recharge.
export const autopaySubscriptions = pgTable('autopay_subscriptions', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  connection_id: text('connection_id').references(() => customerConnections.id, { onDelete: 'cascade' }), // null = primary STB
  plan_id: text('plan_id').references(() => plans.id, { onDelete: 'set null' }),
  plan_name: text('plan_name').notNull(),
  amount: integer('amount').notNull(), // in paise
  duration_days: integer('duration_days').notNull(),
  status: text('status').notNull(), // 'requested' | 'qr_ready' | 'registered' | 'active' | 'cancelled'
  mandate_name: text('mandate_name').notNull(), // details the customer filled in, entered into Collect as-is
  mandate_mobile: text('mandate_mobile').notNull(),
  mandate_months: integer('mandate_months').notNull(), // how many months the mandate runs
  qr_data: text('qr_data'), // base64 data URL of the QR made in Collect
  next_debit_date: timestamp('next_debit_date').notNull(), // midnight IST of the next expected debit
  last_debit_at: timestamp('last_debit_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('autopay_customer_id_idx').on(table.customer_id),
  statusIdx: index('autopay_status_idx').on(table.status),
}));

// Daily coupon shown on the operator's local TV channel. The code itself is
// never stored — it is derived from the operator id + IST date (lib/coupon.ts),
// so it rotates at midnight on its own. This row only holds the operator's
// on/off switch and discount terms; no row = coupons off.
export const couponSettings = pgTable('coupon_settings', {
  operator_id: text('operator_id').primaryKey().references(() => operators.id),
  enabled: boolean('enabled').default(false).notNull(),
  discount_percent: integer('discount_percent').default(5).notNull(),
  max_discount_paise: integer('max_discount_paise').default(0).notNull(), // 0 = no cap
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});

// One row per order a coupon was applied to. Only rows whose recharge ended up
// paid/activated count toward the once-a-month limit, so an abandoned checkout
// doesn't use up the customer's coupon.
export const couponRedemptions = pgTable('coupon_redemptions', {
  id: text('id').primaryKey(),
  operator_id: text('operator_id').references(() => operators.id),
  customer_id: text('customer_id').notNull().references(() => customers.id, { onDelete: 'cascade' }),
  recharge_id: text('recharge_id').notNull().references(() => recharges.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  discount_percent: integer('discount_percent').notNull(),
  discount_paise: integer('discount_paise').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('coupon_redemptions_customer_id_idx').on(table.customer_id),
  operatorIdx: index('coupon_redemptions_operator_id_idx').on(table.operator_id),
}));

// The payment screenshot a customer uploads after paying by UPI QR, what the AI
// read off it, and the checks that came out of that. Kept out of `recharges`
// so the (large) image never rides along on ordinary recharge queries.
export const paymentProofs = pgTable('payment_proofs', {
  id: text('id').primaryKey(),
  recharge_id: text('recharge_id').notNull().unique().references(() => recharges.id, { onDelete: 'cascade' }),
  operator_id: text('operator_id').references(() => operators.id),
  image_data: text('image_data').notNull(), // data:image/jpeg;base64,...
  utr: text('utr'),                       // what was finally used: read off the image, else typed
  typed_utr: text('typed_utr'),           // what the customer typed, if anything
  read_amount_paise: integer('read_amount_paise'),
  read_date: text('read_date'),           // YYYY-MM-DD as shown on the screenshot
  read_status: text('read_status'),       // 'success' | 'failed' | 'pending' | 'unknown'
  ai_read: boolean('ai_read').default(false).notNull(), // false = AI unavailable / couldn't read it
  amount_ok: boolean('amount_ok'),        // null = couldn't tell
  date_ok: boolean('date_ok'),
  utr_reused: boolean('utr_reused').default(false).notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  utrIdx: index('payment_proofs_utr_idx').on(table.utr),
}));

// WhatsApp recharge bot: where each customer is in the conversation.
export const whatsappSessions = pgTable('whatsapp_sessions', {
  wa_id: text('wa_id').primaryKey(),             // sender's WhatsApp number, e.g. 919876543210
  customer_id: text('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  connection_id: text('connection_id'),          // 'primary' | customer_connections.id
  state: text('state').default('idle').notNull(), // 'idle' | 'ask_identity' | 'awaiting_screenshot' | 'awaiting_utr' | 'paid'
  recharge_id: text('recharge_id'),              // the order waiting for its screenshot
  last_message_id: text('last_message_id'),      // de-duplicates Meta's webhook retries
  last_inbound_at: timestamp('last_inbound_at'), // free replies are allowed for 24h after this
  updated_at: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  customerIdx: index('whatsapp_sessions_customer_id_idx').on(table.customer_id),
}));

// "Is the admin around to activate recharges?" When enabled, online recharge
// is open only until available_until; the admin extends it by answering the
// Telegram bot (or from the admin panel). No row / disabled = always open.
export const availabilitySettings = pgTable('availability_settings', {
  operator_id: text('operator_id').primaryKey().references(() => operators.id),
  enabled: boolean('enabled').default(false).notNull(),
  message: text('message'), // shown to customers while closed; null = default text
  lease_minutes: integer('lease_minutes').default(240).notNull(), // how long one "yes" keeps recharge open
  available_until: timestamp('available_until'),
  last_prompt_at: timestamp('last_prompt_at'), // last time the bot asked, so it doesn't spam
  updated_at: timestamp('updated_at').defaultNow().notNull(),
});
