function columnExists(db, table, column) {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

function renameColumnIfNeeded(db, table, oldName, newName) {
    const tableInfo = db.prepare(`PRAGMA table_info(${table})`).all();
    if (tableInfo.length === 0) {
        return 'nothing-to-rename';
    }

    const hasOld = tableInfo.some((c) => c.name === oldName);
    const hasNew = tableInfo.some((c) => c.name === newName);

    if (hasNew) {
        return 'already-canonical';
    }
    if (!hasOld) {
        return 'nothing-to-rename';
    }

    db.prepare(`ALTER TABLE ${table} RENAME COLUMN ${oldName} TO ${newName}`).run();
    return 'renamed';
}

function ensureUniqueIndex(db, indexName, table, columns) {
    try {
        db.prepare(
            `CREATE UNIQUE INDEX IF NOT EXISTS ${indexName} ON ${table}(${columns.join(', ')})`
        ).run();
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

function findDuplicateVersionRows(db) {
    return db
        .prepare(
            `SELECT parent_document_id, version_number, COUNT(*) as count
             FROM documents
             WHERE parent_document_id IS NOT NULL
             GROUP BY parent_document_id, version_number
             HAVING COUNT(*) > 1`
        )
        .all();
}

module.exports = { columnExists, renameColumnIfNeeded, ensureUniqueIndex, findDuplicateVersionRows };