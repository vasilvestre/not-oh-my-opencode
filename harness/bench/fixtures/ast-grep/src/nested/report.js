'use strict';

const { logger } = require('../logger');

function report(rows) {
  console.log("report rows:", rows.length);
  if (!rows.length) {
    console.log(
      "empty report"
    );
    return;
  }
  console.log(`first row: ${rows[0].label} (${rows[0].id})`);
}

module.exports = { report };
