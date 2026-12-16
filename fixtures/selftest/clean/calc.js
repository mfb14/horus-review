// Returns the average of a list of numbers, or 0 for an empty list.
export function average(nums) {
  if (!nums.length) return 0;
  let total = 0;
  for (const n of nums) total += n;
  return total / nums.length;
}
