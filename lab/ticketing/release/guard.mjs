export function accepts(seconds) {
  return Number.isInteger(seconds) && seconds >= 30 && seconds <= 900;
}
