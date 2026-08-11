const assert = require('node:assert/strict');
const { test } = require('node:test');
const Database = require('better-sqlite3');

const { columnExists, renameColumnIfNeeded } = require('./columnMigrations');

test('renameColumnIfNeeded renames when only the old column exists', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE key_registry (id INTEGER PRIMARY KEY, public_key TEXT)');

    const result = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

    assert.equal(result, 'renamed');
    assert.equal(columnExists(db, 'key_registry', 'public_key_pem'), true);
    assert.equal(columnExists(db, 'key_registry', 'public_key'), false);
});

test('renameColumnIfNeeded is a no-op when the new column already exists', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE key_registry (id INTEGER PRIMARY KEY, public_key_pem TEXT)');

    const result = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

    assert.equal(result, 'already-canonical');
    assert.equal(columnExists(db, 'key_registry', 'public_key_pem'), true);
});

test('renameColumnIfNeeded is a no-op when neither column exists', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE key_registry (id INTEGER PRIMARY KEY, fingerprint TEXT)');

    const result = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

    assert.equal(result, 'nothing-to-rename');
    assert.equal(columnExists(db, 'key_registry', 'public_key'), false);
    assert.equal(columnExists(db, 'key_registry', 'public_key_pem'), false);
});

test('renameColumnIfNeeded is a no-op when the table does not exist yet', () => {
    const db = new Database(':memory:');

    const result = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

    assert.equal(result, 'nothing-to-rename');
});

test('renameColumnIfNeeded is idempotent (safe to run twice in a row)', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE key_registry (id INTEGER PRIMARY KEY, public_key TEXT)');

    const first = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');
    const second = renameColumnIfNeeded(db, 'key_registry', 'public_key', 'public_key_pem');

    assert.equal(first, 'renamed');
    assert.equal(second, 'already-canonical');
});