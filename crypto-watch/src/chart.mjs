export function priceHistory(prices) {
  const values = prices.filter(value => Number.isFinite(value) && value >= 0);
  if (values.length < 2) return null;
  const low = Math.min(...values), high = Math.max(...values);
  const path = values.map((value, i) => {
    const x = 1 + i * 398 / (values.length - 1);
    const y = high === low ? 45 : 85 - 80 * ((value - low) / (high - low));
    return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
  }).join(' ');
  return {first: values[0], last: values.at(-1), low, high, path};
}
