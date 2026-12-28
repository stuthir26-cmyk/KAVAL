export function accepts(seconds) {
  return Number.isInteger(seconds) && seconds > 0 && seconds <= 900;
}
