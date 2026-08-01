const assert = require('node:assert/strict');
const { test } = require('node:test');

const { AsyncLock } = require('./asyncLock');

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

test('runExclusive runs queued critical sections one at a time, in order', async () => {
    const lock = new AsyncLock();
    const events = [];

    const jobA = lock.runExclusive(async () => {
        events.push('A:start');
        await delay(20);
        events.push('A:end');
        return 'A';
    });

    const jobB = lock.runExclusive(async () => {
        events.push('B:start');
        await delay(5);
        events.push('B:end');
        return 'B';
    });

    const results = await Promise.all([jobA, jobB]);

    assert.deepEqual(results, ['A', 'B']);
    assert.deepEqual(events, ['A:start', 'A:end', 'B:start', 'B:end']);
});

test('a rejected critical section does not deadlock subsequent callers', async () => {
    const lock = new AsyncLock();

    await assert.rejects(
        () => lock.runExclusive(async () => {
            throw new Error('boom');
        }),
        /boom/
    );

    const result = await lock.runExclusive(async () => 'still works');
    assert.equal(result, 'still works');
});

test('three concurrent callers are fully serialized (no interleaving)', async () => {
    const lock = new AsyncLock();
    let active = 0;
    let maxActive = 0;

    async function job(id) {
        return lock.runExclusive(async () => {
            active++;
            maxActive = Math.max(maxActive, active);
            await delay(10 - id);
            active--;
            return id;
        });
    }

    const results = await Promise.all([job(1), job(2), job(3)]);

    assert.deepEqual(results, [1, 2, 3]);
    assert.equal(maxActive, 1, 'no two critical sections should ever run concurrently');
});