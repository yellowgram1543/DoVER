const { AsyncLock } = require('./asyncLock');

/**
 * Singleton lock guarding the "read prev_hash -> run processing pipeline ->
 * INSERT block" sequence in processDocument() for the synchronous
 * (Redis-unavailable) upload fallback path.
 *
 * Background (see issue #97):
 * When Redis is down, `upload.js` calls `processDocument` directly instead
 * of going through the Bull queue. Two concurrent HTTP requests can then
 * both read the same `prev_hash` chain tip before either has committed its
 * INSERT, producing two documents that share a predecessor and permanently
 * forking the hash chain.
 *
 * The Bull queue worker is configured with concurrency 1
 * (`documentQueue.process(1, ...)` in processor.js) and is therefore already
 * serialized — it does not need this lock. Only the sync-fallback call
 * sites in `routes/upload.js` (single upload + batch upload) use it.
 */
const chainLock = new AsyncLock();

module.exports = chainLock;