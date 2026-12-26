// Filter the Canadian stock list for the ticker autocomplete:
// symbol-prefix matches first, then name-substring matches, case-insensitive.
export function searchStocks(stocks, query, limit = 25) {
  const q = query.trim().toUpperCase();
  if (!q) return [];
  const prefix = [];
  const name = [];
  for (const s of stocks) {
    if (s.symbol.startsWith(q)) prefix.push(s);
    else if (s.name?.toUpperCase().includes(q)) name.push(s);
  }
  return [...prefix, ...name].slice(0, limit);
}