const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const schemaPath = path.join(__dirname, 'schema.sql');
const schema = fs.readFileSync(schemaPath, 'utf8');

test('SCHEMA CONSISTENCY (#98): key_registry has public_key_pem, not public_key', () => {
    const db = new Database(':memory:');
    db.exec(schema);

    const columns = db.prepare('PRAGMA table_info(key_registry)').all().map((c) => c.name);

    assert.ok(columns.includes('public_key_pem'), 'key_registry must have a public_key_pem column');
    assert.ok(!columns.includes('public_key'), 'key_registry must NOT have a stale public_key column (issue #98 root cause)');
});

test('SCHEMA CONSISTENCY (#98): key_registry has revocation_reason (used by routes/admin.js revoke handler)', () => {
    const db = new Database(':memory:');
    db.exec(schema);

    const columns = db.prepare('PRAGMA table_info(key_registry)').all().map((c) => c.name);

    assert.ok(columns.includes('revocation_reason'), 'key_registry must have revocation_reason, or POST /api/admin/keys/revoke/:id throws "no such column"');
});