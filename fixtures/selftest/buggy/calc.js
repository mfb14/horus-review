// Returns the average of a list of numbers.
export function average(nums) {
  let total = 0;
  for (const n of nums) total += n;
  return total / nums.length;
}

// Greets a user by name.
export function greet(user) {
  return 'Hello, ' + user.name.toUpperCase() + '!';
}
