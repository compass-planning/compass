// Marks a household that was *just created* so its profile opens straight in edit mode.
// Uses sessionStorage so it survives the navigation to the client page, and is cleared once consumed.
const KEY = "compass:newHousehold";
export function markNewHousehold(id: number | string) { try { sessionStorage.setItem(KEY, String(id)); } catch { /* ignore */ } }
export function isNewHousehold(id: number | string | null | undefined): boolean {
  if (id == null) return false;
  try { return sessionStorage.getItem(KEY) === String(id); } catch { return false; }
}
export function clearNewHousehold() { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } }
