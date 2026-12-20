function formatCount(count) {
  // console.log('debug: count', count);
  return `${count} item${count === 1 ? '' : 's'}`;
}

module.exports = { formatCount };
