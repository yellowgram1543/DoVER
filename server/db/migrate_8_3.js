const Database = require('better-sqlite3');
const path = require('path');
const { renameColumnIfNeeded } = require('./columnMigrations');

// Open the existing database
const dbPath = path.resolve(__dirname, '..', '..', 'db.sqlite');
const db = new Database(dbPath);

console.log('Starting Phase 8-3 migration: Canonicalizing key_registry.public_key -> public_key_pem...');

try {
    const result = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

    if (result === 'renamed') {
        console.log('✓ Renamed key_registry.public_key -> public_key_pem.');
    } else if (result === 'already-canonical') {
        console.log('✓ key_registry.public_key_pem already exists — nothing to do.');
    } else {
        console.log('✓ key_registry table not present yet — nothing to do.');
    }

    console.log('Migration completed successfully.');
} catch (error) {
    console.error('Migration failed:', error.message);
} finally {
    db.close();
}