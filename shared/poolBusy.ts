/**
 * POOL-queue-bound (1 Jan 2027): the sentence a caller sees when the request pool refuses them because its queue is
 * full. Shared rather than duplicated, so the browser recognises the answer the server actually sent instead of a copy
 * of the string, and the retry is decided on the same words in one place.
 */
export const POOL_BUSY_MESSAGE = "We are busy right now. Please try again.";
