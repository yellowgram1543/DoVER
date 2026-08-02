/**
 * Small, dependency-free helpers for evolving the SQLite schema on
 * already-deployed databases, shared between server/db/db.js (which runs
 * automatically on every boot) and the standalone server/db/migrate_*.js
 * scripts (run manually).
 *
 * Extracted so the rename/add logic used to fix issue #98's
 * `public_key` vs `public_key_pem` split can be unit tested in isolation,
 * and reused instead of duplicated between the boot-time self-heal and the
 * explicit migration script.
 */

function columnExists(db, table, column) {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

/**
 * Renames `oldName` to `newName` on `table` if, and only if, `oldName`
 * exists and `newName` does not already exist. Safe to call on every boot
 * / every migration run:
 *   - old DB created from the pre-fix schema.sql (has `oldName` only)      -> renames
 *   - old DB created from the legacy migrate_pki.js (has `newName` only)  -> no-op
 *   - fresh DB created from the post-fix schema.sql (has `newName` only)  -> no-op
 *   - table doesn't exist yet at all                                     -> no-op
 *
 * @returns {'renamed'|'already-canonical'|'nothing-to-rename'}
 */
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

module.exports = { columnExists, renameColumnIfNeeded };