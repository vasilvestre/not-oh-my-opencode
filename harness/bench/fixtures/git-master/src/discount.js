'use strict';

function applyPercent(amountCents, percent) {
  return Math.round(amountCents * (1 - percent / 100));
}

module.exports = { applyPercent };
