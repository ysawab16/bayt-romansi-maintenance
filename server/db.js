import Database from 'better-sqlite3';
import { config } from './config.js';

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

/*
 * Migrations run in order and are recorded in schema_migrations.
 * To extend the system later, append a new entry: never edit an applied one.
 * Phase 1 = migration 1, Phase 2 = migration 2.
 */
const migrations = [
  {
    id: 1,
    name: 'phase1_core',
    sql: `
    CREATE TABLE entities (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL CHECK (kind IN ('branch','hq','maint_mgr','sys_admin')),
      city TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('system_admin','maint_manager','engineer','branch_officer','hq_officer','inventory_officer')),
      entity_id INTEGER REFERENCES entities(id),
      specialty TEXT,
      phone TEXT,
      email TEXT,
      extra_perms TEXT NOT NULL DEFAULT '[]',
      must_change_password INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );

    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT,
      user_agent TEXT
    );

    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE fault_categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE counters (
      name TEXT PRIMARY KEY,
      value INTEGER NOT NULL
    );

    CREATE TABLE requests (
      id INTEGER PRIMARY KEY,
      number TEXT NOT NULL UNIQUE,
      entity_id INTEGER NOT NULL REFERENCES entities(id),
      requester_id INTEGER REFERENCES users(id),
      requester_name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('building','equipment','vehicle')),
      fault_category_id INTEGER REFERENCES fault_categories(id),
      asset TEXT,
      description TEXT NOT NULL,
      priority TEXT NOT NULL CHECK (priority IN ('normal','medium','urgent')),
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN
        ('new','under_review','assigned','in_progress','pending_review','pending_approval','closed','returned')),
      engineer_id INTEGER REFERENCES users(id),
      assigned_at TEXT,
      due_at TEXT,
      work_report TEXT,
      started_at TEXT,
      submitted_at TEXT,
      mgr_reviewed_by INTEGER REFERENCES users(id),
      mgr_reviewed_at TEXT,
      approved_by INTEGER REFERENCES users(id),
      approved_by_name TEXT,
      approved_at TEXT,
      closed_at TEXT,
      deleted_at TEXT,
      deleted_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX idx_requests_status ON requests(status);
    CREATE INDEX idx_requests_entity ON requests(entity_id);
    CREATE INDEX idx_requests_engineer ON requests(engineer_id);
    CREATE INDEX idx_requests_created ON requests(created_at);

    CREATE TABLE attachments (
      id INTEGER PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES requests(id),
      kind TEXT NOT NULL CHECK (kind IN ('fault','after','invoice','receipt','other')),
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      uploaded_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_attachments_request ON attachments(request_id);

    CREATE TABLE status_history (
      id INTEGER PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES requests(id),
      from_status TEXT,
      to_status TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      user_name TEXT,
      note TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_history_request ON status_history(request_id);

    CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY,
      user_id INTEGER,
      user_name TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id INTEGER,
      details TEXT,
      ip TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX idx_audit_created ON audit_log(created_at);
    CREATE INDEX idx_audit_target ON audit_log(target_type, target_id);
    `,
  },
  {
    id: 2,
    name: 'phase2_inventory_costs_invoices_pm',
    sql: `
    CREATE TABLE inventory_items (
      id INTEGER PRIMARY KEY,
      sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      category TEXT,
      unit TEXT NOT NULL DEFAULT 'قطعة',
      qty REAL NOT NULL DEFAULT 0,
      min_qty REAL NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      supplier TEXT,
      purchase_date TEXT,
      location TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE stock_movements (
      id INTEGER PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES inventory_items(id),
      type TEXT NOT NULL CHECK (type IN ('opening','purchase','issue','return','adjust')),
      qty REAL NOT NULL,
      unit_price REAL NOT NULL DEFAULT 0,
      request_id INTEGER REFERENCES requests(id),
      status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
      supplier TEXT,
      reference TEXT,
      notes TEXT,
      balance_after REAL,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      decided_by INTEGER REFERENCES users(id),
      decided_at TEXT
    );
    CREATE INDEX idx_moves_item ON stock_movements(item_id);
    CREATE INDEX idx_moves_request ON stock_movements(request_id);

    CREATE TABLE request_costs (
      request_id INTEGER PRIMARY KEY REFERENCES requests(id),
      external_purchases REAL NOT NULL DEFAULT 0,
      workshop REAL NOT NULL DEFAULT 0,
      labor REAL NOT NULL DEFAULT 0,
      other REAL NOT NULL DEFAULT 0,
      notes TEXT,
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT,
      updated_by INTEGER REFERENCES users(id),
      updated_at TEXT
    );

    CREATE TABLE invoices (
      id INTEGER PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES requests(id),
      number TEXT,
      supplier TEXT,
      amount REAL NOT NULL DEFAULT 0,
      invoice_date TEXT,
      kind TEXT NOT NULL DEFAULT 'purchase' CHECK (kind IN ('purchase','receipt','workshop','other')),
      notes TEXT,
      attachment_id INTEGER REFERENCES attachments(id),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX idx_invoices_request ON invoices(request_id);

    CREATE TABLE pm_schedules (
      id INTEGER PRIMARY KEY,
      asset_name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('building','equipment','vehicle')),
      task TEXT NOT NULL,
      entity_id INTEGER REFERENCES entities(id),
      last_date TEXT,
      next_date TEXT NOT NULL,
      every_value INTEGER NOT NULL,
      every_unit TEXT NOT NULL CHECK (every_unit IN ('day','week','month','year')),
      engineer_id INTEGER REFERENCES users(id),
      notes TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE pm_log (
      id INTEGER PRIMARY KEY,
      schedule_id INTEGER NOT NULL REFERENCES pm_schedules(id),
      done_date TEXT NOT NULL,
      request_id INTEGER REFERENCES requests(id),
      user_id INTEGER REFERENCES users(id),
      notes TEXT,
      created_at TEXT NOT NULL
    );

    ALTER TABLE requests ADD COLUMN pm_schedule_id INTEGER REFERENCES pm_schedules(id);
    `,
  },
];

export function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const applied = new Set(db.prepare('SELECT id FROM schema_migrations').all().map((r) => r.id));
  for (const m of migrations) {
    if (applied.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)')
        .run(m.id, m.name, new Date().toISOString());
    })();
    console.log(`[db] applied migration ${m.id} ${m.name}`);
  }
}

export const now = () => new Date().toISOString();

export function tx(fn) {
  return db.transaction(fn)();
}
