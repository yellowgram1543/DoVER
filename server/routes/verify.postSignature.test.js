const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('crypto');

const db = require('../db/db');
const { resolveSignatureStatus } = require('../utils/verificationService');

function makeKeyPair() {
    return crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
}

test('ISSUE #100: POST /api/verify signature block resolves business-key-signed docs as VERIFIED (no false TAMPERED)', () => {
    const { publicKey, privateKey } = makeKeyPair();
    const userId = `test-user-${crypto.randomUUID()}`;
    const fingerprint = `test-fp-${crypto.randomUUID()}`;
    const blockHash = crypto.createHash('sha256').update(`post-verify-${Date.now()}`).digest('hex');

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

        documentId = db.prepare(`
            INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, signature, signer_fingerprint)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run('doc.txt', 'text/plain', 'Test Business', 'file-hash', '0000000000000000', blockHash, signatureHex, fingerprint)
          .lastInsertRowid;

        // This is exactly what POST /api/verify (routes/verify.js line ~359)
        // does: resolveSignatureStatus(doc), then signature_mismatch =
        // status === 'INVALID'. Same call GET /:hash and GET /public/verify
        // use -- so all three routes now agree.
        const doc = db.prepare('SELECT * FROM documents WHERE block_index = ?').get(documentId);
        const { signature_status } = resolveSignatureStatus(doc);
        const signature_mismatch = signature_status === 'INVALID';

        assert.equal(signature_status, 'VERIFIED');
        assert.equal(signature_mismatch, false, 'a valid business-key signature must not be flagged as a mismatch (no false TAMPERED verdict, no FAILED_VERIFICATION abuse signal)');
    } finally {
        if (documentId) db.prepare('DELETE FROM documents WHERE block_index = ?').run(documentId);
        db.prepare('DELETE FROM key_registry WHERE fingerprint = ?').run(fingerprint);
        db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    }
});

test('ISSUE #100: env-key fallback still works for documents with no signer_fingerprint', () => {
    const originalEnv = process.env.PUBLIC_KEY_B64;
    const { publicKey, privateKey } = makeKeyPair();
    process.env.PUBLIC_KEY_B64 = Buffer.from(publicKey, 'utf8').toString('base64');

    const blockHash = crypto.createHash('sha256').update(`env-key-${Date.now()}`).digest('hex');
    const sign = crypto.createSign('SHA256');
    sign.update(blockHash);
    const signatureHex = sign.sign(privateKey, 'hex');

    let documentId;
    try {
        documentId = db.prepare(`
            INSERT INTO documents (filename, file_type, uploaded_by, file_hash, prev_hash, block_hash, signature)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run('doc.txt', 'text/plain', 'Authority', 'file-hash-2', '0000000000000000', blockHash, signatureHex)
          .lastInsertRowid;

        const doc = db.prepare('SELECT * FROM documents WHERE block_index = ?').get(documentId);
        const { signature_status } = resolveSignatureStatus(doc);

        assert.equal(signature_status, 'VERIFIED');
    } finally {
        if (documentId) db.prepare('DELETE FROM documents WHERE block_index = ?').run(documentId);
        if (originalEnv === undefined) delete process.env.PUBLIC_KEY_B64;
        else process.env.PUBLIC_KEY_B64 = originalEnv;
    }
});