'use strict';

const { logger } = require('./logger');
const { formatCount } = require('./util/format');

// console.log('legacy banner stays in this comment');
const banner = 'console.log("documented usage stays in this string")';

function boot(items) {
  console.log('booting with', items.length);
  console.log(formatCount(items.length));
  console.log(
    'loaded',
    items.map((item) => item.name).join(', ')
  );
  console.log('step (1) done');
  console.log();
  return banner;
}

module.exports = { boot };
