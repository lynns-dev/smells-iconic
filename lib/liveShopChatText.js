// Keep email intentionally supplied in the store chat. Treat payment details
// conservatively, and never send a contact-bearing message to the FAQ responder.
const EMAIL=/([\w.+-]+@[\w.-]+\.[\p{L}]{2,})/gu;
const scrubNumbers=text=>text
  .replace(/\b(CVV2?|CVC2?|security code)\b(?:\s*(?::|=|is)\s*|\s+)\d{3,4}\b/gi,'$1: [removed]')
  .replace(/(?:\+?\d[ .()-]*){10,}/g,'[number removed]');

export function cleanText(raw) {
  if(typeof raw!=='string')return '';
  return raw.trim().slice(0,700).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
    .split(EMAIL).map((part,i)=>i%2 ? part : scrubNumbers(part)).join('').trim();
}

export function containsEmail(text) {
  return typeof text==='string' && text.split(EMAIL).length>1;
}

export function publicMessage(message) {
  return message.role==='visitor' && containsEmail(message.text)
    ? {...message,text:message.text.replace(EMAIL,'[email shared with the shop team]')}
    : message;
}
