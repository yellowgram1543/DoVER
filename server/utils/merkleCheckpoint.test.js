const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { buildMerkleTree, getMerkleProof, verifyMerkleProof } = require('./merkle');

function makeDb() {
    const db = new Database(':memory:');
    const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    db.exec(schema);
    return db;
}

function insertDocumentWithCheckpoint(db, { blockHash, merkleRoot, merkleProof }) {
    const result = db.prepare(`
        INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, merkle_root, merkle_proof)
        VALUES ('f.txt', 'text/plain', 'tester', 'filehash', 'prevhash', ?, ?, ?)
    `).run(blockHash, merkleRoot, JSON.stringify(merkleProof));

    const documentId = result.lastInsertRowid;
    db.prepare('INSERT INTO merkle_checkpoints (document_id, merkle_root) VALUES (?, ?)')
        .run(documentId, merkleRoot);

    return documentId;
}

function verifyDocumentMerkle(db, documentId) {
    const doc = db.prepare('SELECT * FROM documents WHERE block_index = ?').get(documentId);
    const checkpoint = db.prepare('SELECT merkle_root FROM merkle_checkpoints WHERE document_id = ?').get(documentId);

    if (!doc.merkle_proof || !checkpoint) return 'NOT_COMPUTED';

    const proof = JSON.parse(doc.merkle_proof);
    const valid = verifyMerkleProof(doc.block_hash, proof, checkpoint.merkle_root);
    return valid ? 'VERIFIED' : 'INVALID';
}

test('Merkle checkpoint fix', async (t) => {

    await t.test('valid proof verifies against the separately stored checkpoint root', () => {
        const db = makeDb();
        const hashes = ['h0', 'h1', 'h2', 'h3'];
        const tree = buildMerkleTree(hashes);
        const proof = getMerkleProof(hashes, 3);

        const documentId = insertDocumentWithCheckpoint(db, {
            blockHash: hashes[3],
            merkleRoot: tree.root,
            merkleProof: proof
        });

        assert.strictEqual(verifyDocumentMerkle(db, documentId), 'VERIFIED');
    });

    await t.test('tampering block_hash, merkle_root, and merkle_proof together in the documents row no longer fools verification', () => {
        const db = makeDb();
        const hashes = ['h0', 'h1', 'h2', 'h3'];
        const tree = buildMerkleTree(hashes);
        const proof = getMerkleProof(hashes, 3);

        const documentId = insertDocumentWithCheckpoint(db, {
            blockHash: hashes[3],
            merkleRoot: tree.root,
            merkleProof: proof
        });

        const forgedHashes = ['h0', 'h1', 'h2', 'TAMPERED'];
        const forgedTree = buildMerkleTree(forgedHashes);
        const forgedProof = getMerkleProof(forgedHashes, 3);

        db.prepare('UPDATE documents SET block_hash = ?, merkle_root = ?, merkle_proof = ? WHERE block_index = ?')
            .run('TAMPERED', forgedTree.root, JSON.stringify(forgedProof), documentId);

        assert.strictEqual(verifyDocumentMerkle(db, documentId), 'INVALID');
    });

    await t.test('merkle_checkpoints rejects UPDATE (append-only trust anchor)', () => {
        const db = makeDb();
        const documentId = insertDocumentWithCheckpoint(db, {
            blockHash: 'h3',
            merkleRoot: 'root-abc',
            merkleProof: []
        });

        assert.throws(() => {
            db.prepare('UPDATE merkle_checkpoints SET merkle_root = ? WHERE document_id = ?')
                .run('forged-root', documentId);
        }, /append-only/);
    });

    await t.test('merkle_checkpoints rejects DELETE (append-only trust anchor)', () => {
        const db = makeDb();
        const documentId = insertDocumentWithCheckpoint(db, {
            blockHash: 'h3',
            merkleRoot: 'root-abc',
            merkleProof: []
        });

        assert.throws(() => {
            db.prepare('DELETE FROM merkle_checkpoints WHERE document_id = ?').run(documentId);
        }, /append-only/);
    });

});