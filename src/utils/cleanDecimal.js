// What the box may hold after typing or pasting: null = reject (minus sign, letters,
// second dot), otherwise the text cut to 3 decimals. Pasted commas / spaces are dropped.
export const cleanDecimal = (raw) => {
  const text = raw.replace(/[,\s]/g, "");
  return /^\d*\.?\d*$/.test(text) ? text.replace(/(\.\d{3})\d+$/, "$1") : null;
};
