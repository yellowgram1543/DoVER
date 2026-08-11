const Database = require('better-sqlite3');
const path = require('path');
const { ensureUniqueIndex, findDuplicateVersionRows } = require('./columnMigrations');

const dbPath = path.resolve(__dirname, '..', '..', 'db.sqlite');
const db = new Database(dbPath);

console.log('Starting version-index migration: enforcing UNIQUE(parent_document_id, version_number)...');

try {
    const dupes = findDuplicateVersionRows(db);

    if (dupes.length > 0) {
        console.error(`✗ Found ${dupes.length} conflicting (parent_document_id, version_number) pair(s) -- cannot add the unique index until these are resolved:`);
        for (const row of dupes) {
            console.error(`  parent_document_id=${row.parent_document_id}  version_number=${row.version_number}  (${row.count} rows)`);
        }
        console.error('Resolve by renumbering all but one row in each conflicting group (e.g. UPDATE documents SET version_number = ... WHERE block_index = ...), then re-run this migration.');
        process.exitCode = 1;
    } else {
        const result = ensureUniqueIndex(db, 'idx_documents_parent_version', 'documents', ['parent_document_id', 'version_number']);
        if (result.ok) {
            console.log('✓ idx_documents_parent_version created (or already present).');
            console.log('Migration completed successfully.');
        } else {
            console.error('Migration failed:', result.error);
            process.exitCode = 1;
        }
    }
} catch (error) {
    console.error('Migration failed:', error.message);
    process.exitCode = 1;
} finally {
    db.close();
}