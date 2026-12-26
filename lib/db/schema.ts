// LOCI Homestay Manager – mô hình dữ liệu (Đặc tả mục 4), viết bằng Drizzle ORM.
// Tiền: bigint VND, đọc ra dạng number (an toàn tới 9 triệu tỷ). Ngày đêm phòng: date, đọc ra "YYYY-MM-DD".
// Tháng: chuỗi "YYYY-MM".

import { sql } from "drizzle-orm";
import {
  bigint, boolean, date, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const money = (name: string) => bigint(name, { mode: "number" }).notNull().default(0);
const day = (name: string) => date(name, { mode: "string" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

// ---------- 4.1 Danh mục ----------
export const roleEnum = pgEnum("role", ["ADMIN", "INVESTOR", "MANAGER", "ACCOUNTANT", "HOUSEKEEPER"]);

export const users = pgTable("users", {
  id: id(),
  name: text("name").notNull(),
  phone: text("phone").unique(),
  email: text("email").unique(),
  passwordHash: text("password_hash").notNull(),
  role: roleEnum("role").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** Vị trí công việc (Báo cáo công việc): CLEANER, SUPERVISOR, CSKH, TECH, MANAGER. Tách khỏi role (quyền truy cập). */
  position: text("position"),
});

export const investors = pgTable("investors", {
  id: id(),
  name: text("name").notNull(),
  userId: text("user_id").unique().references(() => users.id),
  // Liên hệ và pháp lý
  phone: text("phone"),
  email: text("email"),
  taxCode: text("tax_code"), // MST hoặc CCCD
  address: text("address"),
  // Tài khoản nhận tiền quyết toán
  bankName: text("bank_name"),
  bankAccountNo: text("bank_account_no"),
  bankAccountName: text("bank_account_name"),
  // Hợp đồng
  managementFeePct: numeric("management_fee_pct", { precision: 5, scale: 2, mode: "number" }), // null = dùng mức chung managementFeePct
  /** Phí Host lũy tiến từng phần theo bậc lợi nhuận; null = cố định managementFeePct % lợi nhuận. */
  feeTiers: jsonb("fee_tiers").$type<{ upTo: number | null; pct: number }[]>(),
  // CĐT đặc biệt (vd Uxistay) chịu thêm thuế trong quyết toán; null = không áp dụng
  vatPct: numeric("vat_pct", { precision: 5, scale: 2, mode: "number" }), // thuế suất GTGT; VAT = DT × vat_pct / (100 + vat_pct)
  pitPct: numeric("pit_pct", { precision: 5, scale: 2, mode: "number" }), // thuế TNCN, % lợi nhuận sau phí quản lý
  /** Cơ sở của NĐT này chịu chi phí chung (Unix), chia đều theo phòng. Không NĐT nào bật = chia cho mọi cơ sở. */
  sharesCommonCost: boolean("shares_common_cost").notNull().default(false),
  contractStartOn: day("contract_start_on"),
  contractEndOn: day("contract_end_on"),
  contractUrl: text("contract_url"),
  payoutDay: integer("payout_day"), // ngày chuyển tiền hằng tháng (1–28)
  active: boolean("active").notNull().default(true),
  note: text("note"),
  /** Webhook bot Lark của nhóm chat có chủ nhà: nhận tin nhắc duyệt chi phí. Trống = gửi nhóm Lark chung. */
  larkWebhookUrl: text("lark_webhook_url"),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** @deprecated Đã chuyển sang dayladau_accounts (migration 0003). Không đọc/ghi; sẽ xóa ở migration sau. */
  dayladauHostId: text("dayladau_host_id"),
  /** @deprecated Như trên. */
  dayladauTokenEncrypted: text("dayladau_token_encrypted"),
});

/** Tài khoản Dayladau (host ID + access token) của NĐT. Mỗi cơ sở lấy đơn từ đúng 1 tài khoản; 1 tài khoản có thể dùng cho nhiều cơ sở. */
export const dayladauAccounts = pgTable("dayladau_accounts", {
  id: id(),
  investorId: text("investor_id").notNull().references(() => investors.id),
  label: text("label").notNull(), // vd "TK Hội An"
  hostId: text("host_id").notNull().unique(),
  tokenEncrypted: text("token_encrypted").notNull(), // AES-256-GCM, không bao giờ trả ra client
  tokenLast4: text("token_last4"), // để hiện "…abcd" mà không cần giải mã
  tokenUpdatedAt: ts("token_updated_at"),
  active: boolean("active").notNull().default(true), // false = tạm dừng đồng bộ
  /**
   * Chỉ dùng lấy phiếu thanh toán, không đồng bộ đơn/đánh giá. Dùng cho host sở hữu listing nhưng đơn đã về qua tài khoản khác
   * (vd Myslay, Citisnug hiện trong tài khoản Unixstay): Dayladau trả tiền theo chủ listing, token Unixstay không đọc được phiếu của họ.
   */
  payoutOnly: boolean("payout_only").notNull().default(false),
  lastSyncedAt: ts("last_synced_at"),
  lastSyncStatus: text("last_sync_status"), // OK | FAILED
  lastSyncError: text("last_sync_error"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const properties = pgTable("properties", {
  id: id(),
  investorId: text("investor_id").notNull().references(() => investors.id),
  dayladauAccountId: text("dayladau_account_id").references(() => dayladauAccounts.id), // null = chỉ nhập đơn tay
  name: text("name").notNull(),
  address: text("address"),
  investmentAmount: money("investment_amount"),
  investmentStartMonth: text("investment_start_month"),
  occupancyKpiPct: integer("occupancy_kpi_pct").notNull().default(70),
  variableCostPerNight: money("variable_cost_per_night"),
  fixedCostMonthly: money("fixed_cost_monthly"),
  /** Mã viết tắt trong nội dung chuyển khoản (vd "vp", "pkb") để gợi ý cơ sở khi đọc sao kê. */
  bankCodes: text("bank_codes").array().notNull().default(sql`'{}'::text[]`),
  active: boolean("active").notNull().default(true),
});

export const rooms = pgTable(
  "rooms",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    name: text("name").notNull(),
    // Listing Dayladau đang gắn: mã listing là duy nhất trong một tài khoản (tên listing có thể trùng giữa các tài khoản)
    dayladauAccountId: text("dayladau_account_id").references(() => dayladauAccounts.id),
    dayladauRoomId: text("dayladau_room_id"),
    openedOn: day("opened_on").notNull(),
    closedOn: day("closed_on"),
    revenueKpiMonthly: money("revenue_kpi_monthly"), // KPI doanh thu / tháng, 0 = chưa đặt
  },
  (t) => [uniqueIndex("rooms_dayladau_listing").on(t.dayladauAccountId, t.dayladauRoomId)],
);

// Listing Dayladau cố ý bỏ qua (phòng đã xóa): đồng bộ không nhập đơn và không báo "listing chưa gắn phòng".
// Gắn lại listing vào phòng thì tự bỏ khỏi danh sách này.
export const ignoredListings = pgTable(
  "ignored_listings",
  {
    dayladauAccountId: text("dayladau_account_id").notNull().references(() => dayladauAccounts.id),
    listingKey: text("listing_key").notNull(),
    reason: text("reason"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.dayladauAccountId, t.listingKey] })],
);

// Listing phụ của phòng: listing cũ hoặc listing thứ hai của cùng một phòng trên Dayladau.
// Listing chính vẫn nằm ở rooms.dayladau_room_id. Một listing chỉ thuộc một phòng (chính hoặc phụ), kiểm tra ở lib/dayladau/room-listings.ts.
export const roomListings = pgTable(
  "room_listings",
  {
    roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    dayladauAccountId: text("dayladau_account_id").notNull().references(() => dayladauAccounts.id),
    listingKey: text("listing_key").notNull(),
  },
  (t) => [primaryKey({ columns: [t.dayladauAccountId, t.listingKey] }), index("room_listings_room").on(t.roomId)],
);

export const userPropertyAccess = pgTable(
  "user_property_access",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.propertyId] })],
);

// ---------- 4.2 Doanh thu ----------
// AIRBNB_PAYOUT: đơn dựng từ email payout Airbnb chưa khớp đơn Dayladau nào, phòng gán tay theo listing (lib/airbnb/payout-bookings.ts)
export const bookingSourceEnum = pgEnum("booking_source", ["DAYLADAU", "MANUAL", "AIRBNB_PAYOUT"]);
export const bookingStatusEnum = pgEnum("booking_status", ["CONFIRMED", "CANCELLED"]);

export const bookings = pgTable(
  "bookings",
  {
    id: id(),
    source: bookingSourceEnum("source").notNull(),
    externalId: text("external_id").unique(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id").notNull().references(() => rooms.id),
    channel: text("channel").notNull(),
    guestName: text("guest_name"),
    bookedAt: day("booked_at"),
    checkIn: day("check_in").notNull(),
    checkOut: day("check_out").notNull(),
    /** Giờ nhận / trả phòng thật (reservation.start_time / end_time của Dayladau). null = chỉ biết ngày (đơn nhập tay, dữ liệu cũ). */
    checkInAt: ts("check_in_at"),
    checkOutAt: ts("check_out_at"),
    grossAmount: money("gross_amount"),
    commissionAmount: money("commission_amount"),
    netAmount: money("net_amount"),
    status: bookingStatusEnum("status").notNull(),
    rentalType: text("rental_type"), // type_rental của Dayladau; null = thuê theo đêm
    transferProofUrl: text("transfer_proof_url"),
    rawPayload: jsonb("raw_payload"),
    /** Dấu sha1 của raw_payload (rawHashOf ở lib/services/bookings.ts), để đồng bộ so nhanh mà không đọc lại raw_payload. */
    rawHash: text("raw_hash"),
    // DB còn cột guest_id tự tính từ raw_payload (migration 0038). Không khai ở đây vì có chỗ đọc cả dòng rồi ghi lại,
    // mà Postgres không cho ghi vào cột tự tính. Đọc qua GUEST_ID ở lib/services/guest-returns.ts.
    createdById: text("created_by_id"),
    lastSyncedAt: ts("last_synced_at"),
  },
  (t) => [
    index("bookings_prop_checkin").on(t.propertyId, t.checkIn),
    index("bookings_room_checkin_at").on(t.roomId, t.checkInAt),
    // Khách đến trong khoảng giờ của các cơ sở (bảng dọn phòng, cảnh báo dọn ngay): lọc theo cơ sở rồi giờ đến
    index("bookings_prop_checkin_at").on(t.propertyId, t.checkInAt),
    // Quyền xem ảnh chuyển khoản (lib/services/photos.ts)
    index("bookings_transfer_proof").on(t.transferProofUrl).where(sql`${t.transferProofUrl} is not null`),
  ],
);

export const nightKindEnum = pgEnum("night_kind", ["NIGHT", "HOURLY", "CANCEL_FEE"]);

export const bookingNights = pgTable(
  "booking_nights",
  {
    id: id(),
    bookingId: text("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
    propertyId: text("property_id").notNull(),
    roomId: text("room_id").notNull(),
    nightDate: day("night_date").notNull(),
    netAmount: money("net_amount"),
    kind: nightKindEnum("kind").notNull().default("NIGHT"), // chỉ NIGHT tính vào công suất
  },
  (t) => [uniqueIndex("nights_booking_date").on(t.bookingId, t.nightDate), index("nights_prop_date").on(t.propertyId, t.nightDate)],
);

export const bookingChangeLogs = pgTable("booking_change_logs", {
  id: id(),
  bookingId: text("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  changedAt: ts("changed_at").notNull().defaultNow(),
  changedBy: text("changed_by").notNull(), // "SYNC" hoặc userId
  reason: text("reason"),
  before: jsonb("before"),
  after: jsonb("after").notNull(),
});

/**
 * Đánh giá của khách. Nguồn chính: API review của Dayladau (lib/dayladau/reviews.ts), đồng bộ cùng job đơn đặt phòng.
 * Điểm theo thang của Dayladau (1–5). review_date = ngày trả phòng: đánh giá tính vào tháng khách trả phòng.
 */
export const reviews = pgTable(
  "reviews",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id"),
    bookingId: text("booking_id"),
    channel: text("channel").notNull(),
    score: numeric("score", { precision: 4, scale: 2 }).notNull(), // = overall
    reviewDate: day("review_date").notNull(),
    content: text("content"),
    // Dữ liệu từ Dayladau
    dayladauAccountId: text("dayladau_account_id").references(() => dayladauAccounts.id),
    externalId: text("external_id").unique(), // id review trên Dayladau
    guestName: text("guest_name"),
    listingName: text("listing_name"),
    location: numeric("location", { precision: 4, scale: 2, mode: "number" }),
    accuracy: numeric("accuracy", { precision: 4, scale: 2, mode: "number" }),
    checkin: numeric("checkin", { precision: 4, scale: 2, mode: "number" }),
    cleanliness: numeric("cleanliness", { precision: 4, scale: 2, mode: "number" }),
    communication: numeric("communication", { precision: 4, scale: 2, mode: "number" }),
    checkIn: day("check_in"),
    checkOut: day("check_out"),
    rawPayload: jsonb("raw_payload"),
    lastSyncedAt: ts("last_synced_at"),
  },
  (t) => [index("reviews_prop_date").on(t.propertyId, t.reviewDate)],
);

// ---------- 4.3 Chi phí ----------
export const costScopeEnum = pgEnum("cost_scope", ["DIRECT", "COMMON"]);
export const paymentStatusEnum = pgEnum("payment_status", ["UNPAID", "PAID"]);
/** Kế toán kê khai → PENDING; chủ đầu tư (chi phí chung: Admin) duyệt → APPROVED mới tính vào lãi lỗ. */
export const expenseApprovalEnum = pgEnum("expense_approval", ["PENDING", "APPROVED", "REJECTED"]);

export const expenseCategories = pgTable("expense_categories", {
  id: id(),
  name: text("name").notNull(),
  scope: costScopeEnum("scope").notNull(),
  active: boolean("active").notNull().default(true),
});

export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    propertyId: text("property_id").references(() => properties.id), // null = chi phí chung
    categoryId: text("category_id").notNull().references(() => expenseCategories.id),
    month: text("month").notNull(),
    incurredOn: day("incurred_on").notNull(),
    amount: money("amount"),
    description: text("description").notNull(),
    paymentStatus: paymentStatusEnum("payment_status").notNull().default("UNPAID"),
    paidAt: ts("paid_at"),
    receiptUrls: text("receipt_urls").array().notNull().default(sql`'{}'::text[]`),
    taskId: text("task_id"),
    createdById: text("created_by_id").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    // Duyệt chi: chỉ APPROVED được ghi nhận vào quyết toán, báo cáo
    approvalStatus: expenseApprovalEnum("approval_status").notNull().default("PENDING"),
    approvedById: text("approved_by_id"),
    approvedAt: ts("approved_at"),
    rejectReason: text("reject_reason"),
    updatedById: text("updated_by_id"),
    updatedAt: ts("updated_at"),
    /** Dòng sao kê sinh ra khoản chi này (nếu ghi nhận từ sao kê). Một dòng chia nhiều tháng hạch toán → nhiều khoản cùng id. */
    bankTransactionId: text("bank_transaction_id"),
  },
  (t) => [
    index("expenses_month_prop").on(t.month, t.propertyId), index("expenses_approval").on(t.approvalStatus), index("expenses_bank_txn").on(t.bankTransactionId),
    index("expenses_receipt_urls").using("gin", t.receiptUrls),
  ],
);

// ---------- Sao kê ngân hàng ----------
/** Một lần tải file sao kê lên. */
export const bankStatements = pgTable("bank_statements", {
  id: id(),
  bank: text("bank").notNull(), // "MB"
  accountNo: text("account_no").notNull(),
  accountName: text("account_name"),
  fromDate: day("from_date"),
  toDate: day("to_date"),
  openingBalance: bigint("opening_balance", { mode: "number" }),
  closingBalance: bigint("closing_balance", { mode: "number" }),
  fileName: text("file_name"),
  uploadedById: text("uploaded_by_id").notNull(),
  uploadedAt: ts("uploaded_at").notNull().defaultNow(),
});

/** NEW: tiền ra chưa phân loại · RECORDED: đã ghi nhận chi phí · IGNORED: không phải chi phí · INCOME: tiền vào */
export const bankTxnStatusEnum = pgEnum("bank_txn_status", ["NEW", "RECORDED", "IGNORED", "INCOME"]);

export const bankTransactions = pgTable(
  "bank_transactions",
  {
    id: id(),
    statementId: text("statement_id").notNull().references(() => bankStatements.id, { onDelete: "cascade" }),
    accountNo: text("account_no").notNull(),
    ref: text("ref").notNull(), // số bút toán, chống nhập trùng khi tải lại sao kê chồng kỳ
    txnAt: ts("txn_at").notNull(),
    bookedOn: day("booked_on").notNull(),
    debit: money("debit"), // tiền ra
    credit: money("credit"), // tiền vào
    balance: bigint("balance", { mode: "number" }),
    counterparty: text("counterparty"),
    content: text("content").notNull(),
    status: bankTxnStatusEnum("status").notNull(),
    note: text("note"), // lý do bỏ qua
    handledById: text("handled_by_id"),
    handledAt: ts("handled_at"),
  },
  (t) => [uniqueIndex("bank_txn_ref").on(t.accountNo, t.ref), index("bank_txn_status").on(t.status, t.bookedOn)],
);

export const monthPeriods = pgTable("month_periods", {
  month: text("month").primaryKey(),
  commonCostsFinalized: boolean("common_costs_finalized").notNull().default(false),
});

/** Chỉ tiêu tháng của từng cơ sở do admin nhập. Chỉ tiêu của NĐT tự cộng từ các cơ sở. */
export const propertyTargets = pgTable(
  "property_targets",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    month: text("month").notNull(), // YYYY-MM
    revenue: money("revenue"), // VND cả tháng
    occupancyPct: numeric("occupancy_pct", { precision: 5, scale: 2, mode: "number" }).notNull().default(0), // trên đêm mở bán
    adr: money("adr"), // VND/đêm, tính gộp cả doanh thu thuê giờ
    updatedBy: text("updated_by").references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("property_targets_property_month").on(t.propertyId, t.month)],
);

// ---------- 4.4 Quyết toán ----------
export const settlementStatusEnum = pgEnum("settlement_status", ["DRAFT", "LOCKED"]);

export const settlements = pgTable(
  "settlements",
  {
    id: id(),
    investorId: text("investor_id").notNull().references(() => investors.id),
    month: text("month").notNull(),
    status: settlementStatusEnum("status").notNull(),
    totalRevenue: money("total_revenue"),
    totalDirectCost: money("total_direct_cost"),
    totalCommonCost: money("total_common_cost"),
    totalProfit: money("total_profit"),
    managementFee: money("management_fee"),
    feePct: numeric("fee_pct", { precision: 5, scale: 2, mode: "number" }), // mức phí lúc khóa sổ; null = khóa trước khi có cột này
    feeTiers: jsonb("fee_tiers").$type<{ upTo: number | null; pct: number }[]>(), // bậc lũy tiến lúc khóa sổ; null = phí cố định feePct
    investorNet: money("investor_net"),
    // Thuế của CĐT đặc biệt lúc khóa sổ (0 = không áp dụng)
    vatPct: numeric("vat_pct", { precision: 5, scale: 2, mode: "number" }),
    vatAmount: money("vat_amount"),
    pitPct: numeric("pit_pct", { precision: 5, scale: 2, mode: "number" }),
    pitAmount: money("pit_amount"),
    lockedAt: ts("locked_at"),
    lockedById: text("locked_by_id"),
  },
  (t) => [uniqueIndex("settlements_inv_month").on(t.investorId, t.month)],
);

export const settlementLines = pgTable("settlement_lines", {
  id: id(),
  settlementId: text("settlement_id").notNull().references(() => settlements.id, { onDelete: "cascade" }),
  propertyId: text("property_id").notNull(),
  roomCount: integer("room_count").notNull(),
  soldNights: integer("sold_nights").notNull(),
  availableNights: integer("available_nights").notNull(),
  revenue: money("revenue"),
  adjustments: money("adjustments"),
  directCost: money("direct_cost"),
  commonCostAlloc: money("common_cost_alloc"),
  profit: money("profit"),
});

export const settlementUnlockLogs = pgTable("settlement_unlock_logs", {
  id: id(),
  settlementId: text("settlement_id").notNull().references(() => settlements.id, { onDelete: "cascade" }),
  at: ts("at").notNull().defaultNow(),
  byUserId: text("by_user_id").notNull(),
  reason: text("reason").notNull(),
});

export const adjustments = pgTable(
  "adjustments",
  {
    id: id(),
    propertyId: text("property_id").notNull(),
    appliedMonth: text("applied_month").notNull(),
    originalMonth: text("original_month").notNull(),
    bookingId: text("booking_id"),
    amount: money("amount"),
    reason: text("reason").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("adj_prop_month").on(t.propertyId, t.appliedMonth)],
);

// ---------- 4.5 Công việc ----------
export const taskTypeEnum = pgEnum("task_type", ["CLEANING", "CHECKIN", "CHECKOUT", "MAINTENANCE", "PURCHASE", "BAD_REVIEW", "INVENTORY", "RECURRING"]);
export const taskStatusEnum = pgEnum("task_status", ["TODO", "IN_PROGRESS", "DONE", "CANCELLED"]);
export const priorityEnum = pgEnum("priority", ["LOW", "MEDIUM", "HIGH", "URGENT"]);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id"),
    bookingId: text("booking_id"),
    type: taskTypeEnum("type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    assignedById: text("assigned_by_id").notNull(),
    assigneeId: text("assignee_id").references(() => users.id),
    dueAt: ts("due_at").notNull(),
    priority: priorityEnum("priority").notNull().default("MEDIUM"),
    status: taskStatusEnum("status").notNull().default("TODO"),
    /** Lúc bắt đầu làm (tick hoặc chụp mục đầu tiên), để đo thời gian dọn một phòng (Bảng KPI). */
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    /** Người bấm hoàn thành (có thể là người ca hỗ trợ, khác người được giao). */
    completedById: text("completed_by_id"),
    photoUrls: text("photo_urls").array().notNull().default(sql`'{}'::text[]`),
    /** Báo cáo nhanh dọn phòng: một ảnh toàn cảnh thay cho checklist đầy đủ (lib/services/cleaning.ts quickCompleteCleaning). */
    quickPhotoUrl: text("quick_photo_url"),
    recurrenceRule: text("recurrence_rule"),
    templateId: text("template_id"),
  },
  (t) => [
    index("tasks_prop_status_due").on(t.propertyId, t.status, t.dueAt),
    // Bảng dọn phòng đọc việc CLEANING theo cơ sở và hạn dọn, không lọc trạng thái
    index("tasks_prop_type_due").on(t.propertyId, t.type, t.dueAt),
    index("tasks_photo_urls").using("gin", t.photoUrls),
  ],
);

/**
 * Mẫu checklist dọn phòng do Admin/Quản lý sửa. propertyId null = mẫu mặc định cho mọi cơ sở;
 * cơ sở có mẫu riêng thì dùng mẫu riêng. steps: [{ id, item, needPhoto, hint, sample }] (lib/services/checklists.ts).
 */
export const checklistTemplates = pgTable("checklist_templates", {
  id: id(),
  name: text("name").notNull(),
  items: text("items").array().notNull().default(sql`'{}'::text[]`),
  type: text("type").notNull().default("CLEANING"),
  propertyId: text("property_id"),
  steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`),
  updatedAt: ts("updated_at"),
  updatedById: text("updated_by_id"),
});

export const checklistResults = pgTable("checklist_results", {
  id: id(),
  taskId: text("task_id").notNull().unique().references(() => tasks.id, { onDelete: "cascade" }),
  // [{ item, done, note, needPhoto, photo }]: needPhoto = mục bắt buộc chụp ảnh, photo = ảnh đã chụp cho mục đó
  results: jsonb("results").notNull(),
});

/**
 * Công việc chung mỗi ngày của một cơ sở: checklist khu vực chung, khu giặt sấy, kho amenities (lib/services/area-checks.ts).
 * Một dòng cho mỗi (cơ sở, ngày, khu), tạo khi nhân viên tick hoặc chụp mục đầu tiên; results chép từ mẫu lúc tạo.
 * photo_urls: mọi ảnh đã chụp, để kiểm tra quyền xem ảnh.
 */
export const areaChecks = pgTable(
  "area_checks",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    date: day("date").notNull(),
    area: text("area").notNull(), // COMMON, LAUNDRY, AMENITY
    results: jsonb("results").notNull(),
    photoUrls: text("photo_urls").array().notNull().default(sql`'{}'::text[]`),
    startedById: text("started_by_id"),
    updatedAt: ts("updated_at"),
    completedAt: ts("completed_at"),
    completedById: text("completed_by_id"),
  },
  (t) => [uniqueIndex("area_checks_prop_date_area").on(t.propertyId, t.date, t.area), index("area_checks_photo_urls").using("gin", t.photoUrls)],
);

/** Sự cố cơ sở vật chất do nhân viên báo (thiếu chìa khoá, thiếu đồ, hỏng thiết bị…). Mở cho tới khi quản lý đóng. */
export const facilityIssues = pgTable(
  "facility_issues",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id"),
    category: text("category").notNull(), // KEY, SUPPLY, BROKEN, OTHER
    description: text("description").notNull(),
    photoUrl: text("photo_url"),
    reportedById: text("reported_by_id").notNull().references(() => users.id),
    reportedAt: ts("reported_at").notNull().defaultNow(),
    assigneeId: text("assignee_id").references(() => users.id),
    resolvedAt: ts("resolved_at"),
    resolvedById: text("resolved_by_id"),
    resolutionNote: text("resolution_note"),
  },
  (t) => [index("facility_issues_prop_open").on(t.propertyId, t.resolvedAt)],
);

/** Ca làm của buồng phòng: sáng, tối tính công theo lương tháng; tăng ca tính theo lần. */
export const shiftEnum = pgEnum("attendance_shift", ["MORNING", "EVENING", "OVERTIME"]);

export const attendance = pgTable(
  "attendance",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    propertyId: text("property_id").notNull(),
    date: day("date").notNull(),
    shift: shiftEnum("shift").notNull().default("MORNING"),
    /** Ca hỗ trợ: sang dọn cơ sở khác (hoặc cơ sở của mình nhưng không phải người phụ trách chính). */
    support: boolean("support").notNull().default(false),
    checkInAt: ts("check_in_at").notNull(),
    checkOutAt: ts("check_out_at"),
    /** Ảnh vào ca đã in ngày giờ, cơ sở, tọa độ lên ảnh (components/CameraStamp.tsx). */
    photoUrl: text("photo_url"),
    /** Ảnh kết thúc ca, in dấu giống ảnh vào ca. */
    checkOutPhotoUrl: text("check_out_photo_url"),
    // Vị trí máy lúc chụp ảnh vào ca; null = người dùng không cho lấy vị trí
    lat: numeric("lat", { precision: 9, scale: 6, mode: "number" }),
    lng: numeric("lng", { precision: 9, scale: 6, mode: "number" }),
    accuracyM: integer("accuracy_m"),
    /** Địa chỉ tra từ GPS lúc chụp ảnh vào ca, đúng dòng in trên ảnh. */
    checkInAddress: text("check_in_address"),
    // Vị trí máy lúc chụp ảnh kết thúc ca
    checkOutLat: numeric("check_out_lat", { precision: 9, scale: 6, mode: "number" }),
    checkOutLng: numeric("check_out_lng", { precision: 9, scale: 6, mode: "number" }),
    checkOutAccuracyM: integer("check_out_accuracy_m"),
    checkOutAddress: text("check_out_address"),
    note: text("note"),
    /** Giám sát buồng phòng đã xem ảnh vào ca và xác nhận. */
    checkedAt: ts("checked_at"),
    checkedById: text("checked_by_id"),
  },
  (t) => [
    uniqueIndex("attendance_user_date_shift").on(t.userId, t.date, t.shift),
    index("attendance_photo").on(t.photoUrl).where(sql`${t.photoUrl} is not null`),
    index("attendance_checkout_photo").on(t.checkOutPhotoUrl).where(sql`${t.checkOutPhotoUrl} is not null`),
  ],
);

/** Lương tháng theo ca của từng nhân viên buồng phòng, admin đặt. 1 công = lương tháng ÷ (số ngày trong tháng − ngày nghỉ). */
export const housekeeperPay = pgTable("housekeeper_pay", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  morningMonthly: money("morning_monthly"), // lương ca sáng cả tháng
  eveningMonthly: money("evening_monthly"), // lương ca tối cả tháng
  updatedBy: text("updated_by"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Khoản cộng/trừ tay vào lương tháng (ứng lương, phụ cấp…). */
export const payrollAdjustments = pgTable(
  "payroll_adjustments",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    amount: bigint("amount", { mode: "number" }).notNull(), // dương = cộng, âm = trừ
    reason: text("reason").notNull(),
    createdBy: text("created_by").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("payroll_adj_month").on(t.month, t.userId)],
);

// ---------- 4.6 Cấu hình và cảnh báo ----------
export const settings = pgTable("settings", {
  key: text("key").primaryKey(), // managementFeePct, commission.Airbnb, syncCron, larkWebhookUrl, ...
  value: text("value").notNull(),
});

export const alerts = pgTable(
  "alerts",
  {
    id: id(),
    type: text("type").notNull(), // LOW_OCCUPANCY, TASK_OVERDUE, SYNC_FAILED, UNMAPPED_ROOM, LOCKED_MONTH_CHANGED
    key: text("key").notNull().unique(), // chống tạo trùng cảnh báo đang mở
    propertyId: text("property_id"),
    month: text("month"),
    message: text("message").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
  },
  // Đóng cảnh báo đang mở theo loại (mỗi lượt cảnh báo dọn phòng, đồng bộ): chỉ quét cảnh báo chưa đóng
  (t) => [index("alerts_open_type").on(t.type).where(sql`${t.resolvedAt} is null`)],
);

/** Điện thoại / trình duyệt đã bật nhận thông báo đẩy (Web Push) của một tài khoản. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    userAgent: text("user_agent"),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastSentAt: ts("last_sent_at"),
  },
  (t) => [index("push_sub_user").on(t.userId)],
);

/** Hộp thông báo trong app của từng tài khoản; `key` chống gửi trùng cùng một sự việc cho một người. */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    url: text("url"),
    propertyId: text("property_id"),
    urgent: boolean("urgent").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    pushedAt: ts("pushed_at"),
    readAt: ts("read_at"),
  },
  (t) => [uniqueIndex("notifications_user_key").on(t.userId, t.key), index("notifications_user_unread").on(t.userId, t.readAt)],
);

export const syncRuns = pgTable("sync_runs", {
  id: id(),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  created: integer("created").notNull().default(0),
  updated: integer("updated").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  errors: jsonb("errors"),
});

// ---------- 4.7 Payout Airbnb từ Gmail ----------
// Mỗi NĐT kết nối Gmail nhận email payout của tài khoản Airbnb. Chỉ đọc (gmail.readonly).

export const gmailAccounts = pgTable("gmail_accounts", {
  id: id(),
  investorId: text("investor_id").notNull().references(() => investors.id),
  email: text("email").notNull().unique(),
  refreshTokenEncrypted: text("refresh_token_encrypted").notNull(), // AES-256-GCM, không bao giờ trả ra client
  connectedById: text("connected_by_id"),
  active: boolean("active").notNull().default(true),
  lastSyncedAt: ts("last_synced_at"),
  lastSyncStatus: text("last_sync_status"), // OK | FAILED
  lastSyncError: text("last_sync_error"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const payoutParseEnum = pgEnum("payout_parse_status", ["OK", "PARTIAL", "FAILED"]);

/** Một email payout = một lần Airbnb chuyển tiền (có thể gộp nhiều đơn). */
export const airbnbPayouts = pgTable(
  "airbnb_payouts",
  {
    id: id(),
    gmailAccountId: text("gmail_account_id").references(() => gmailAccounts.id), // null = email dán tay trên web
    investorId: text("investor_id").notNull().references(() => investors.id),
    gmailMessageId: text("gmail_message_id").notNull(), // email dán tay: "paste:" + mã băm nội dung
    receivedAt: ts("received_at").notNull(),
    payoutDate: day("payout_date").notNull(), // ngày gửi tiền (theo email), giờ VN
    amount: money("amount"), // tổng tiền chuyển, VND
    currency: text("currency").notNull().default("VND"),
    payoutCode: text("payout_code"), // "Mã khoản chi trả" / Payout ID: Airbnb có khi gửi lặp cùng một khoản
    totalUsd: numeric("total_usd", { precision: 14, scale: 2, mode: "number" }), // tổng USD các dòng
    exchangeRate: numeric("exchange_rate", { precision: 14, scale: 4, mode: "number" }), // VNĐ/USD của email
    subject: text("subject"),
    bodyText: text("body_text"), // nội dung đã bỏ HTML, giữ lại để tách lại khi đổi bộ tách
    parseStatus: payoutParseEnum("parse_status").notNull(),
    parseNote: text("parse_note"),
  },
  (t) => [uniqueIndex("payouts_account_msg").on(t.gmailAccountId, t.gmailMessageId), index("payouts_inv_date").on(t.investorId, t.payoutDate), index("payouts_inv_code").on(t.investorId, t.payoutCode)],
);

export const payoutMatchEnum = pgEnum("payout_match_status", ["MATCHED", "AMOUNT_DIFF", "NOT_FOUND"]);

/**
 * Từng dòng giao dịch trong một email payout (một đơn thường có dòng tiền phòng + các dòng thuế khấu trừ âm),
 * khớp với bookings theo mã đặt phòng. Trạng thái khớp và số lệch tính cho cả đơn, ghi giống nhau trên mọi dòng của đơn.
 */
export const airbnbPayoutItems = pgTable(
  "airbnb_payout_items",
  {
    id: id(),
    payoutId: text("payout_id").notNull().references(() => airbnbPayouts.id, { onDelete: "cascade" }),
    confirmationCode: text("confirmation_code"),
    guestName: text("guest_name"),
    lineType: text("line_type"), // Tiền phòng, Thuế TNCN, Thuế VAT, Phí dọn dẹp…
    listingName: text("listing_name"),
    listingId: text("listing_id"), // ID listing Airbnb
    usdAmount: numeric("usd_amount", { precision: 14, scale: 2, mode: "number" }),
    checkIn: day("check_in"),
    checkOut: day("check_out"),
    amount: bigint("amount", { mode: "number" }), // VNĐ phân bổ theo tỷ giá của email; null = email không có tổng VNĐ
    bookingId: text("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    matchStatus: payoutMatchEnum("match_status").notNull().default("NOT_FOUND"),
    diffAmount: bigint("diff_amount", { mode: "number" }), // cả đơn: VNĐ sau thuế Airbnb đã chuyển (mọi email) − thực nhận trong hệ thống
  },
  (t) => [index("payout_items_payout").on(t.payoutId), index("payout_items_code").on(t.confirmationCode), index("payout_items_booking").on(t.bookingId)],
);

/**
 * Phòng gán tay cho một listing Airbnb trong email payout, dùng khi dòng payout chưa khớp được đơn nào.
 * Gán theo listing nên áp dụng cho mọi payout (cũ và mới) của listing đó. Đơn đã khớp vẫn lấy phòng của đơn.
 */
export const airbnbListingRooms = pgTable(
  "airbnb_listing_rooms",
  {
    investorId: text("investor_id").notNull().references(() => investors.id),
    listingKey: text("listing_key").notNull(), // ID listing Airbnb; email không có ID thì là tên listing
    roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.investorId, t.listingKey] })],
);

// ---------- 4.8 Phiếu thanh toán Dayladau ----------
// Dayladau gom tiền các đơn đặt trên Dayladau (app, web, CTV…) và chuyển cho host theo phiếu, thường mỗi tuần một phiếu.
// Nguồn: GET /v1/payouts?host_id=&start_time=&end_time= và GET /v1/orders?host_id=&version=2&payout_status=paid|unpaid
// (lib/dayladau/payouts.ts). Đơn Airbnb/Booking đồng bộ qua Dayladau không nằm trong phiếu này.

/** Một phiếu thanh toán Dayladau = một lần Dayladau chuyển tiền cho host. */
export const dayladauPayouts = pgTable(
  "dayladau_payouts",
  {
    id: id(),
    dayladauAccountId: text("dayladau_account_id").notNull().references(() => dayladauAccounts.id),
    investorId: text("investor_id").notNull().references(() => investors.id),
    externalId: text("external_id").notNull().unique(), // id phiếu trên Dayladau
    createdOnDayladauAt: ts("created_on_dayladau_at").notNull(),
    payoutDate: day("payout_date").notNull(), // ngày tạo phiếu, giờ VN
    amount: money("amount"), // số tiền phiếu
    status: text("status").notNull(), // confirmed | cancelled | …
    confirmedAt: ts("confirmed_at"),
    orderCount: integer("order_count").notNull().default(0),
    /** Tổng tiền từng đơn trong phiếu; khác amount = phiếu có đơn chưa lấy được hoặc Dayladau cộng sai. */
    itemsTotal: money("items_total"),
    pictureUrl: text("picture_url"), // ảnh chứng từ chuyển khoản
    transferRef: text("transfer_ref"),
    note: text("note"),
    lastSyncedAt: ts("last_synced_at"),
  },
  (t) => [index("dl_payouts_acc_date").on(t.dayladauAccountId, t.payoutDate)],
);

/**
 * Từng đơn trong phiếu thanh toán, kèm kết quả đối chiếu với đơn trong hệ thống (bookings.external_id).
 * payout_id null = đơn Dayladau đang chờ thanh toán (payout_status=unpaid), thay mới mỗi lần đồng bộ.
 */
export const dayladauPayoutItems = pgTable(
  "dayladau_payout_items",
  {
    id: id(),
    payoutId: text("payout_id").references(() => dayladauPayouts.id, { onDelete: "cascade" }),
    dayladauAccountId: text("dayladau_account_id").notNull().references(() => dayladauAccounts.id),
    orderId: text("order_id").notNull(),
    listingKey: text("listing_key"),
    listingName: text("listing_name"), // nickname listing (VP202…), không có thì tên listing
    guestName: text("guest_name"),
    checkIn: day("check_in"),
    checkOut: day("check_out"),
    orderStatus: text("order_status"), // reservation.status: completed, cancelled…
    source: text("source"), // app_ios, web, ctv…
    grossAmount: money("gross_amount"), // khách trả
    amount: money("amount"), // tiền Dayladau trả host cho đơn (payout_amount, không có thì Σ items.host_amount)
    bookingId: text("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    bookingNet: bigint("booking_net", { mode: "number" }), // thực nhận đang ghi trong hệ thống lúc đối chiếu
    matchStatus: payoutMatchEnum("match_status").notNull().default("NOT_FOUND"),
    diffAmount: bigint("diff_amount", { mode: "number" }), // amount − bookingNet
  },
  (t) => [
    uniqueIndex("dl_payout_items_payout_order").on(t.payoutId, t.orderId),
    index("dl_payout_items_acc").on(t.dayladauAccountId),
    index("dl_payout_items_order").on(t.orderId),
    index("dl_payout_items_booking").on(t.bookingId),
  ],
);

// ---------- Báo cáo công việc (lib/services/work-reports.ts) ----------

/** Báo cáo cuối ca: một bản mỗi người mỗi ngày. summary: số liệu app tự gom lúc nộp. */
export const shiftReports = pgTable(
  "shift_reports",
  {
    id: id(),
    userId: text("user_id").notNull().references(() => users.id),
    date: day("date").notNull(),
    position: text("position").notNull(),
    propertyId: text("property_id").references(() => properties.id),
    summary: jsonb("summary").notNull().default(sql`'{}'::jsonb`),
    unfinished: text("unfinished"),
    supplies: text("supplies"),
    lostItems: text("lost_items"),
    handover: text("handover"),
    /** CSKH nhập mỗi tuần từ trang quản trị OTA: thời gian phản hồi tin nhắn TB (phút), ca ngày / ca đêm (KPI 15). */
    msgResponseDayMin: integer("msg_response_day_min"),
    msgResponseNightMin: integer("msg_response_night_min"),
    submittedAt: ts("submitted_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("shift_reports_user_date").on(t.userId, t.date)],
);

/** Phiếu kiểm phòng 100 điểm của giám sát: nghiệm thu sau dọn (ACCEPT) hoặc kiểm đột xuất (SPOT). */
export const roomInspections = pgTable(
  "room_inspections",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id"),
    taskId: text("task_id"),
    kind: text("kind").notNull(), // ACCEPT, SPOT
    /** { bed, bath, dust, floor, amenity, device }: điểm từng mục theo thang trong INSPECTION_ITEMS. */
    scores: jsonb("scores").notNull(),
    total: integer("total").notNull(),
    fatal: text("fatal").array().notNull().default(sql`'{}'::text[]`),
    passed: boolean("passed").notNull(),
    /** Lần nghiệm thu đầu của lượt dọn (KPI 11 tính phòng Đạt ngay lần đầu). */
    firstAttempt: boolean("first_attempt").notNull().default(true),
    note: text("note"),
    photoUrl: text("photo_url"),
    inspectorId: text("inspector_id").notNull().references(() => users.id),
    cleanerId: text("cleaner_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("room_inspections_prop_at").on(t.propertyId, t.createdAt)],
);

/** Sự cố khách báo, CSKH ghi (KPI 14). handler: SELF, TECH, SUPERVISOR. */
export const guestIncidents = pgTable(
  "guest_incidents",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id"),
    category: text("category").notNull(),
    description: text("description").notNull(),
    guestReportedAt: ts("guest_reported_at").notNull(),
    handler: text("handler").notNull().default("SELF"),
    createdById: text("created_by_id").notNull().references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
    resolvedById: text("resolved_by_id"),
    roomChanged: boolean("room_changed").notNull().default(false),
    resolutionNote: text("resolution_note"),
    ticketId: text("ticket_id"),
  },
  (t) => [index("guest_incidents_prop_open").on(t.propertyId, t.resolvedAt)],
);

/** Phiếu sửa chữa của kỹ thuật (KPI 19, 20, 21). Đóng phiếu có chi phí thì tạo một khoản chi chờ duyệt. */
export const maintenanceTickets = pgTable(
  "maintenance_tickets",
  {
    id: id(),
    propertyId: text("property_id").notNull().references(() => properties.id),
    roomId: text("room_id"),
    title: text("title").notNull(),
    category: text("category").notNull().default("OTHER"),
    urgent: boolean("urgent").notNull().default(false),
    source: text("source").notNull().default("STAFF"), // GUEST, STAFF, PERIODIC
    incidentId: text("incident_id"),
    reportedAt: ts("reported_at").notNull().defaultNow(),
    createdById: text("created_by_id").notNull().references(() => users.id),
    assigneeId: text("assignee_id").references(() => users.id),
    acceptedAt: ts("accepted_at"),
    arrivedAt: ts("arrived_at"),
    arrivedPhotoUrl: text("arrived_photo_url"),
    completedAt: ts("completed_at"),
    cause: text("cause"),
    fixNote: text("fix_note"),
    cost: money("cost"),
    invoicePhotoUrl: text("invoice_photo_url"),
    beforePhotoUrl: text("before_photo_url"),
    afterPhotoUrl: text("after_photo_url"),
    needRevisit: boolean("need_revisit").notNull().default(false),
    /** Phiếu trước của cùng phòng, cùng loại đã đóng trong 30 ngày (tái phát, KPI 20). */
    recurredFromId: text("recurred_from_id"),
    expenseId: text("expense_id"),
  },
  (t) => [index("maintenance_tickets_prop_open").on(t.propertyId, t.completedAt)],
);

/** Listing có nằm ở trang 1 kết quả tìm kiếm không, giám sát tự kiểm mỗi tuần (KPI 4). week: thứ Hai của tuần. */
export const listingRanks = pgTable(
  "listing_ranks",
  {
    roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    week: day("week").notNull(),
    top: boolean("top").notNull(),
    checkedById: text("checked_by_id").notNull(),
    checkedAt: ts("checked_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.week] })],
);

/** CSKH phân loại đơn hủy: khách hủy hay chủ nhà hủy (KPI 16). */
export const cancelTags = pgTable("cancel_tags", {
  bookingId: text("booking_id").primaryKey().references(() => bookings.id),
  byWhom: text("by_whom").notNull(), // GUEST, HOST
  reason: text("reason"),
  taggedById: text("tagged_by_id").notNull(),
  taggedAt: ts("tagged_at").notNull().defaultNow(),
});

// ---------- Quy tắc giá (drizzle/0037_pricing_rules.sql) ----------
/**
 * Quy tắc giá do Quản lý nhập. kind: HOLIDAY (lễ), SEASON (mùa) — báo trực hotline tăng giá OTA trước notifyDaysBefore ngày;
 * LAST_MINUTE — hoursBefore giờ trước khung bán slotStart, lọc phòng chưa có đơn và báo giảm discountPct %.
 * propertyIds rỗng = mọi cơ sở. weekdays: 0 = CN … 6 = T7. floorPrice tính bằng nghìn đồng.
 */
export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: id(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    propertyIds: text("property_ids").array().notNull().default(sql`'{}'::text[]`),
    startOn: day("start_on"),
    endOn: day("end_on"),
    nightPct: numeric("night_pct", { precision: 5, scale: 2, mode: "number" }),
    hourlyPct: numeric("hourly_pct", { precision: 5, scale: 2, mode: "number" }),
    priceNote: text("price_note"),
    notifyDaysBefore: integer("notify_days_before").notNull().default(14),
    slotLabel: text("slot_label"),
    slotStart: text("slot_start"),
    slotEnd: text("slot_end"),
    hoursBefore: numeric("hours_before", { precision: 4, scale: 2, mode: "number" }).notNull().default(2),
    discountPct: numeric("discount_pct", { precision: 5, scale: 2, mode: "number" }),
    floorPrice: integer("floor_price"),
    minEmptyPct: integer("min_empty_pct").notNull().default(0),
    weekdays: integer("weekdays").array().notNull().default(sql`'{0,1,2,3,4,5,6}'::integer[]`),
    active: boolean("active").notNull().default(true),
    note: text("note"),
    notifiedAt: ts("notified_at"),
    otaDoneAt: ts("ota_done_at"),
    otaDoneBy: text("ota_done_by"),
    createdBy: text("created_by"),
    updatedBy: text("updated_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [index("pricing_rules_kind_start").on(t.kind, t.startOn)],
);

/** Hotline đã giảm giá trên OTA cho phòng trống sát giờ của một cơ sở trong một ngày (tab Công việc của CSKH). */
export const pricingSlotDone = pgTable(
  "pricing_slot_done",
  {
    ruleId: text("rule_id").notNull().references(() => pricingRules.id, { onDelete: "cascade" }),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    date: day("date").notNull(),
    doneBy: text("done_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    doneAt: ts("done_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ruleId, t.propertyId, t.date] })],
);
