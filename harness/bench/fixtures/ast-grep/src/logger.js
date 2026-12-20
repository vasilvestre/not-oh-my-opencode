'use strict';

const logger = {
  info(...args) {
    process.stdout.write(`${args.join(' ')}\n`);
  },
};

module.exports = { logger };
