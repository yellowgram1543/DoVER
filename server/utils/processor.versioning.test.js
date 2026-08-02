const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const { ensureUniqueIndex, findDuplicateVersionRows } = require('../db/columnMigrations');

const schemaPath = path.join(__dirname, '..', 'db', 'schema.sql');
const schema = fs.readFileSync(schemaPath, 'utf8');

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeDb({ withUniqueIndex } = { withUniqueIndex: true }) {
    const db = new Database(':memory:');
    db.exec(schema);
    if (withUniqueIndex) {
        const result = ensureUniqueIndex(db, 'idx_documents_parent_version', 'documents', ['parent_document_id', 'version_number']);
        assert.equal(result.ok, true, 'unique index must apply cleanly to an empty table');
    }
    return db;
}

function insertBaseDoc(db, overrides = {}) {
    const insert = db.prepare(`
        INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, parent_document_id, version_number)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const result = insert.run(
        overrides.filename ?? 'base.txt',
        overrides.file_type ?? 'text/plain',
        overrides.uploaded_by ?? 'Alice',
        overrides.file_hash ?? 'base_file_hash',
        overrides.prev_hash ?? '0000000000000000',
        overrides.block_hash ?? 'base_block_hash',
        overrides.parent_document_id ?? null,
        overrides.version_number ?? 1
    );
    return result.lastInsertRowid;
}

/**
 * Reproduces the ORIGINAL bug: version is read early, then an `await`
 * (simulating the GridFS/OCR/AI pipeline that runs between routes/upload.js's
 * version read and processor.js's INSERT), then the INSERT uses the
 * already-stale precomputed number. No unique index existed before this fix,
 * so both concurrent calls succeed and silently duplicate the version.
 */
async function oldBuggyVersionUpload(db, parentId, delayMs, blockHash) {
    const parent = db.prepare('SELECT version_number FROM documents WHERE block_index = ?').get(parentId);
    const versionNumber = (parent.version_number || 1) + 1; // read happens early
    await delay(delayMs);                                    // simulated async pipeline
    db.prepare(`
        INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, parent_document_id, version_number)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run('v.txt', 'text/plain', 'Bob', `file_${blockHash}`, '0000000000000000', blockHash, parentId, versionNumber);
    return { success: true, version: versionNumber };
}

/**
 * The FIXED logic mirroring processor.js: version is re-resolved and
 * inserted inside a single synchronous db.transaction() (no `await` between
 * the read and the write), with the same UNIQUE-constraint-to-conflict
 * handling processor.js uses.
 */
function fixedVersionUpload(db, parentId, blockHash) {
    try {
        const version = db.transaction(() => {
            let versionNumber = 1;
            if (parentId) {
                const parent = db.prepare('SELECT version_number FROM documents WHERE block_index = ?').get(parentId);
                versionNumber = ((parent && parent.version_number) || 1) + 1;
            }
            db.prepare(`
                INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, parent_document_id, version_number)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run('v.txt', 'text/plain', 'Bob', `file_${blockHash}`, '0000000000000000', blockHash, parentId, versionNumber);
            return versionNumber;
        })();
        return { success: true, version };
    } catch (err) {
        if (/UNIQUE constraint failed/.test(err.message)) {
            return { success: false, error: 'VERSION_CONFLICT' };
        }
        throw err;
    }
}

test('BUG REPRO (#99): without the fix, two concurrent uploads for the same parent_document_id silently duplicate version_number', async () => {
    const db = makeDb({ withUniqueIndex: false }); // pre-fix: no DB backstop either
    const parentId = insertBaseDoc(db);

    const [r1, r2] = await Promise.all([
        oldBuggyVersionUpload(db, parentId, 15, 'blockA'),
        oldBuggyVersionUpload(db, parentId, 5, 'blockB'),
    ]);

    assert.equal(r1.success, true);
    assert.equal(r2.success, true);
    assert.equal(r1.version, r2.version, 'reproduces the bug: both concurrent uploads silently get version_number 2');

    const rows = db.prepare('SELECT version_number FROM documents WHERE parent_document_id = ?').all(parentId);
    assert.deepEqual(rows.map((r) => r.version_number).sort(), [2, 2]);
});

test('FIX (#99): two concurrent uploads for the same parent_document_id — exactly one succeeds with version 2, the other gets a conflict', async () => {
    const db = makeDb();
    const parentId = insertBaseDoc(db);

    const [r1, r2] = await Promise.all([
        Promise.resolve().then(() => fixedVersionUpload(db, parentId, 'blockA')),
        Promise.resolve().then(() => fixedVersionUpload(db, parentId, 'blockB')),
    ]);

    const results = [r1, r2];
    const successes = results.filter((r) => r.success);
    const conflicts = results.filter((r) => !r.success);

    assert.equal(successes.length, 1, 'exactly one of the two concurrent uploads must succeed');
    assert.equal(successes[0].version, 2);
    assert.equal(conflicts.length, 1, 'the other must receive a conflict, not a silent duplicate');
    assert.equal(conflicts[0].error, 'VERSION_CONFLICT');

    const rows = db.prepare('SELECT version_number FROM documents WHERE parent_document_id = ?').all(parentId);
    assert.equal(rows.length, 1, 'only one child document must actually exist in the DB');
    assert.equal(rows[0].version_number, 2);
});

test('FIX (#99): sequential uploads, each chained to the previous version, correctly produce version 2, 3, 4...', () => {
    const db = makeDb();
    const baseId = insertBaseDoc(db);

    const r2 = fixedVersionUpload(db, baseId, 'seqA');
    assert.equal(r2.success, true);
    assert.equal(r2.version, 2);

    const v2Id = db.prepare('SELECT block_index FROM documents WHERE parent_document_id = ? AND version_number = 2').get(baseId).block_index;
    const r3 = fixedVersionUpload(db, v2Id, 'seqB');
    assert.equal(r3.success, true);
    assert.equal(r3.version, 3);

    const v3Id = db.prepare('SELECT block_index FROM documents WHERE parent_document_id = ? AND version_number = 3').get(v2Id).block_index;
    const r4 = fixedVersionUpload(db, v3Id, 'seqC');
    assert.equal(r4.success, true);
    assert.equal(r4.version, 4);
});

test('DB BACKSTOP (#99): idx_documents_parent_version rejects a duplicate even if inserted directly, bypassing app logic entirely', () => {
    const db = makeDb();
    const parentId = insertBaseDoc(db);

    const insert = db.prepare(`
        INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, parent_document_id, version_number)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insert.run('v1.txt', 'text/plain', 'Bob', 'file1', '0000000000000000', 'blockX', parentId, 2);

    assert.throws(
        () => insert.run('v2.txt', 'text/plain', 'Bob', 'file2', '0000000000000000', 'blockY', parentId, 2),
        /UNIQUE constraint failed/
    );
});

test('DB BACKSTOP (#99): multiple base (non-versioned) documents with NULL parent_document_id are unaffected', () => {
    const db = makeDb();

    assert.doesNotThrow(() => {
        insertBaseDoc(db, { block_hash: 'doc1', file_hash: 'file1' });
        insertBaseDoc(db, { block_hash: 'doc2', file_hash: 'file2' });
        insertBaseDoc(db, { block_hash: 'doc3', file_hash: 'file3' });
    });
});

test('SELF-HEAL DEGRADES GRACEFULLY (#99): ensureUniqueIndex reports failure (not a thrown error) on pre-existing dirty data', () => {
    const db = new Database(':memory:');
    db.exec(schema);
    const insert = db.prepare(`
        INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, parent_document_id, version_number)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insert.run('dupe1.txt', 'text/plain', 'Bob', 'f1', '0', 'h1', 42, 2);
    insert.run('dupe2.txt', 'text/plain', 'Bob', 'f2', '0', 'h2', 42, 2); // pre-existing dup

    const result = ensureUniqueIndex(db, 'idx_documents_parent_version', 'documents', ['parent_document_id', 'version_number']);
    assert.equal(result.ok, false);
    assert.match(result.error, /UNIQUE constraint failed/);

    const dupes = findDuplicateVersionRows(db);
    assert.deepEqual(
        dupes.map((d) => ({ parent_document_id: d.parent_document_id, version_number: d.version_number, count: d.count })),
        [{ parent_document_id: 42, version_number: 2, count: 2 }]
    );
});