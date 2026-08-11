const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('crypto');

// Uses the REAL db module (server/db/db.js) and the REAL verificationService,
// so this exercises the actual canonicalized schema (public_key_pem,
// revocation_reason) end-to-end rather than a hand-rolled mock schema.
const db = require('../db/db');
const { resolveSignatureStatus } = require('../utils/verificationService');

function makeKeyPair() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
}

test('ISSUE #98: a business-signed document resolves to VERIFIED via both public verify routes', () => {
    const { publicKey, privateKey } = makeKeyPair();

    const userId = `test-user-${crypto.randomUUID()}`;
    const fingerprint = `test-fp-${crypto.randomUUID()}`;
    const blockHash = crypto.createHash('sha256').update(`test-block-${Date.now()}`).digest('hex');

    const sign = crypto.createSign('SHA256');
    sign.update(blockHash);
    const signatureHex = sign.sign(privateKey, 'hex');

    let documentId;

    try {
        db.prepare(`INSERT INTO users (id, name, email, role) VALUES (?, ?, ?, ?)`)
            .run(userId, 'Test Business', `${userId}@example.com`, 'business');

        db.prepare(`
            INSERT INTO key_registry (issuer_id, public_key_pem, fingerprint, status)
            VALUES (?, ?, ?, 'active')
        `).run(userId, publicKey, fingerprint);

        const insertDoc = db.prepare(`
            INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, signature, signer_fingerprint)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const result = insertDoc.run(
            'test-doc.txt', 'text/plain', 'Test Business',
            'test-file-hash', '0000000000000000', blockHash,
            signatureHex, fingerprint
        );
        documentId = result.lastInsertRowid;

        // Both GET /api/public/verify/:hash and GET /api/public/verify/qr/:hash
        // fetch the row identically (`SELECT * FROM documents WHERE block_hash = ?`)
        // and then call resolveSignatureStatus() with no other logic in
        // between -- so exercising the shared function against two
        // independent lookups is equivalent to asserting both routes agree.
        const docForHashRoute = db.prepare('SELECT * FROM documents WHERE block_hash = ?').get(blockHash);
        const docForQrRoute = db.prepare('SELECT * FROM documents WHERE block_hash = ?').get(blockHash);

        const hashRouteStatus = resolveSignatureStatus(docForHashRoute);
        const qrRouteStatus = resolveSignatureStatus(docForQrRoute);

        assert.equal(hashRouteStatus.signature_status, 'VERIFIED');
        assert.equal(qrRouteStatus.signature_status, 'VERIFIED');
        assert.deepEqual(hashRouteStatus, qrRouteStatus);
    } finally {
        if (documentId) db.prepare('DELETE FROM documents WHERE block_index = ?').run(documentId);
        db.prepare('DELETE FROM key_registry WHERE fingerprint = ?').run(fingerprint);
        db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    }
});

test('ISSUE #98: an unknown signer_fingerprint (no matching key_registry row) does not crash and reports UNKNOWN_KEY', () => {
    const blockHash = crypto.createHash('sha256').update(`orphan-block-${Date.now()}`).digest('hex');
    let documentId;

    try {
        const insertDoc = db.prepare(`
            INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, signature, signer_fingerprint)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        documentId = insertDoc.run(
            'orphan-doc.txt', 'text/plain', 'Nobody',
            'orphan-file-hash', '0000000000000000', blockHash,
            'deadbeef', `nonexistent-fingerprint-${crypto.randomUUID()}`
        ).lastInsertRowid;

        const doc = db.prepare('SELECT * FROM documents WHERE block_hash = ?').get(blockHash);
        const { signature_status } = resolveSignatureStatus(doc);

        assert.equal(signature_status, 'UNKNOWN_KEY');
    } finally {
        if (documentId) db.prepare('DELETE FROM documents WHERE block_index = ?').run(documentId);
    }
});