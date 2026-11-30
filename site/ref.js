// Unica funzione per i link CardTrader: aggiunge il referral (prima dell'eventuale #fragment).
export const REF = "share_code=nicolaninoandreini";

export function withRef(url) {
  const i = url.indexOf("#");
  const base = i < 0 ? url : url.slice(0, i);
  const frag = i < 0 ? "" : url.slice(i);
  return base + (base.includes("?") ? "&" : "?") + REF + frag;
}
