'use strict';

/**
 * The development console's log transport: pino-pretty with the same look as the production
 * viewer. A transport runs in a worker thread and its options must be plain data, so the
 * formatter, which is a function, is attached here rather than passed from `logger.ts`.
 */
const pretty = require('pino-pretty');
const options = require('./pino-pretty.config.cjs');

module.exports = (transportOptions) => pretty({ ...transportOptions, ...options });
