const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const { renameColumnIfNeeded } = require('./columnMigrations');

const db = new Database('db.sqlite');

const schemaPath = path.join(__dirname, 'schema.sql');
const schema = fs.readFileSync(schemaPath, 'utf8');

// Always attempt to execute schema for new tables
db.exec(schema);

renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

/**
 * Migration helper to safely add columns if they don't exist
 */
function addColumn(table, column, type) {
    try {
        db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`).run();
        console.log(`[DB_MIGRATE] ✓ Added ${column} to ${table}`);
    } catch (err) {
        if (!err.message.includes('duplicate column name')) {
            console.error(`[DB_MIGRATE] ✗ Error adding ${column} to ${table}:`, err.message);
        }
    }
}

// Ensure all production columns exist for documents table
const docColumns = [
    ['uploader_email', 'TEXT'],
    ['department', 'TEXT DEFAULT "General"'],
    ['prev_hash', 'TEXT'],
    ['storage_id', 'TEXT'],
    ['polygon_txid', 'TEXT'],
    ['ocr_text', 'TEXT'],
    ['ocr_hash', 'TEXT'],
    ['forensic_score', 'TEXT'],
    ['signature_score', 'TEXT'],
    ['ipfs_cid', 'TEXT'],
    ['signature', 'TEXT'],
    ['signer_fingerprint', 'TEXT'],
    ['merkle_root', 'TEXT'],
    ['merkle_proof', 'TEXT'],
    ['parent_document_id', 'INTEGER'],
    ['version_number', 'INTEGER DEFAULT 1'],
    ['version_note', 'TEXT'],
    ['checkpoint_hash', 'TEXT'],
    ['ai_summary', 'TEXT'],
    ['is_tampered', 'BOOLEAN DEFAULT 0'],
    ['last_checked_at', 'DATETIME']
];

docColumns.forEach(([col, type]) => addColumn('documents', col, type));

// Ensure user abuse tracking columns exist
const userColumns = [
    ['abuse_score', 'INTEGER DEFAULT 0'],
    ['is_flagged', 'BOOLEAN DEFAULT 0']
];
userColumns.forEach(([col, type]) => addColumn('users', col, type));

// Ensure key registry verification columns exist
const keyRegistryColumns = [
    ['verified_by', 'TEXT'],
    ['verification_method', 'TEXT'],
    ['revocation_reason', 'TEXT']
];
keyRegistryColumns.forEach(([col, type]) => addColumn('key_registry', col, type));

module.exports = db;
