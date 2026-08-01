/**
 * Minimal dependency-free async mutex.
 *
 * Guarantees that the functions passed to `runExclusive` execute one at a
 * time, in call order, even when they `await` internally (i.e. even when
 * they yield the event loop to other concurrent requests). This is exactly
 * the property required to make a "read the current chain tip, do some
 * async work, then write the next block" sequence atomic across concurrent
 * Node.js requests sharing a single process/event loop.
 *
 * It intentionally does NOT depend on the `async-mutex` package so the fix
 * doesn't require adding a new production dependency.
 */
class AsyncLock {
    constructor() {
        // `_tail` always resolves (never rejects) so a failure in one
        // caller's critical section can never permanently deadlock the
        // lock for callers queued behind it.
        this._tail = Promise.resolve();
    }

    /**
     * Queues `fn` to run once every previously-queued call has settled.
     * @param {() => Promise<any>|any} fn - critical section to execute exclusively.
     * @returns {Promise<any>} resolves/rejects with fn's own outcome.
     */
    runExclusive(fn) {
        const previous = this._tail;
        const run = previous.then(fn, fn);

        // Advance the tail to a version of `run` that never rejects, so the
        // next queued caller always starts regardless of this call's outcome.
        this._tail = run.then(
            () => undefined,
            () => undefined
        );

        return run;
    }
}

module.exports = { AsyncLock };