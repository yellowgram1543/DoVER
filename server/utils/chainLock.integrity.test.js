const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');

const hasher = require('./hasher');
const chainLock = require('./chainLock');
const { AsyncLock } = require('./asyncLock');

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeInMemoryDocumentsDb() {
    const db = new Database(':memory:');
    db.exec(`
        CREATE TABLE documents (
            block_index INTEGER PRIMARY KEY AUTOINCREMENT,
            block_hash TEXT NOT NULL,
            prev_hash TEXT NOT NULL,
            file_hash TEXT NOT NULL
        )
    `);
    return db;
}

/**
 * Stands in for the relevant slice of processDocument(): read the current
 * chain tip, simulate the multi-step async pipeline (OCR/AI/signing) with a
 * delay, then insert the new block. Mirrors the exact sequence described in
 * issue #97 (`getLastBlockHash` -> async work -> `INSERT`) using the real
 * hasher.js functions, without standing up the full processor.js dependency
 * graph (Mongo/GridFS/OCR/Gemini/worker_threads).
 */
async function simulateProcessDocument(db, fileHash, pipelineDelayMs) {
    const prevHash = hasher.getLastBlockHash(db);
    await delay(pipelineDelayMs); // stand-in for OCR / forensics / AI / signing
    const timestamp = new Date().toISOString();
    const blockHash = hasher.generateBlockHash(fileHash, prevHash, timestamp);

    db.prepare('INSERT INTO documents (block_hash, prev_hash, file_hash) VALUES (?, ?, ?)')
        .run(blockHash, prevHash, fileHash);

    return { prevHash, blockHash };
}

test('BUG REPRO: without serialization, concurrent sync-fallback calls fork the chain', async () => {
    const db = makeInMemoryDocumentsDb();
    db.prepare('INSERT INTO documents (block_hash, prev_hash, file_hash) VALUES (?, ?, ?)')
        .run('genesis_block_hash', '0000000000000000', 'genesis_file');

    const [docA, docB] = await Promise.all([
        simulateProcessDocument(db, 'file_hash_A', 15),
        simulateProcessDocument(db, 'file_hash_B', 5),
    ]);

    assert.equal(docA.prevHash, docB.prevHash, 'reproduces the fork: identical prev_hash');

    const rows = db.prepare('SELECT prev_hash FROM documents ORDER BY block_index DESC LIMIT 2').all();
    assert.equal(rows[0].prev_hash, rows[1].prev_hash);
});

test('FIX: chainLock.runExclusive serializes concurrent calls so prev_hash never collides', async () => {
    const db = makeInMemoryDocumentsDb();
    db.prepare('INSERT INTO documents (block_hash, prev_hash, file_hash) VALUES (?, ?, ?)')
        .run('genesis_block_hash', '0000000000000000', 'genesis_file');

    const lock = new AsyncLock();

    const [docA, docB] = await Promise.all([
        lock.runExclusive(() => simulateProcessDocument(db, 'file_hash_A', 15)),
        lock.runExclusive(() => simulateProcessDocument(db, 'file_hash_B', 5)),
    ]);

    assert.notEqual(docA.prevHash, docB.prevHash);
    assert.equal(docB.prevHash, docA.blockHash);

    const rows = db
        .prepare('SELECT block_hash, prev_hash FROM documents ORDER BY block_index ASC')
        .all();
    assert.equal(rows.length, 3);
    for (let i = 1; i < rows.length; i++) {
        assert.equal(
            rows[i].prev_hash,
            rows[i - 1].block_hash,
            `row ${i} must chain to the immediately preceding block`
        );
    }
});

test('FIX: the exported chainLock singleton (as used by upload.js) also prevents the fork', async () => {
    const db = makeInMemoryDocumentsDb();
    db.prepare('INSERT INTO documents (block_hash, prev_hash, file_hash) VALUES (?, ?, ?)')
        .run('genesis_block_hash', '0000000000000000', 'genesis_file');

    const [docA, docB] = await Promise.all([
        chainLock.runExclusive(() => simulateProcessDocument(db, 'concurrent_file_A', 10)),
        chainLock.runExclusive(() => simulateProcessDocument(db, 'concurrent_file_B', 1)),
    ]);

    assert.notEqual(docA.prevHash, docB.prevHash);
});