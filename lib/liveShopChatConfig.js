export const shopChat = {
  brand: 'Smells Iconic', id: 'smells-iconic', color: '#795147',
  welcome: 'Hi! I’m the Smells Iconic shopping assistant. Want help picking a scent or deciding between the mist and perfume?',
  checkoutHello: 'Hi! I’m the Smells Iconic shopping assistant. Have a quick fragrance or shipping question?',
  starters: ['Help me pick a scent', 'Mist or perfume?', 'Shipping'],
  recommendations: [['Babygirl','babygirl'],['Daddy Is a State of Mind','daddy-is-a-state-of-mind'],['Cherry Afterglow','cherry-afterglow']],
  rules: [
    [/mist.*perfume|perfume.*mist|difference|stronger|lighter/, 'Go with the body mist for a lighter, all-over spray. Choose the perfume for a more concentrated fragrance. Which kind of scent do you usually wear?'],
    [/babygirl|sweet|marshmallow|milk|skin musk/, 'Babygirl is creamy and soft: milk, marshmallow, and skin musk. I’d start there if you like soft, sweet fragrances.'],
    [/daddy|tobacco|saffron|burnt|warm|dark/, 'Daddy Is a State of Mind is a warmer choice: saffron, tobacco, and burnt vanilla. Start there if you prefer something darker than Babygirl.'],
    [/cherry/, 'Cherry Afterglow is the one to explore if you’re looking for a cherry scent. See the full notes on the product page.'],
    [/pick|recommend|scent|gift/, 'For creamy and soft, try Babygirl. For warmer and darker, try Daddy Is a State of Mind. What kind of fragrance do you usually wear?'],
  ],
};
export function answerFor(text) {
  if (/human|real person|talk to (a|the) person|talk to (the )?(team|someone)|tracking|charged|payment failed|wrong item|cancel|lost|missing|refund|my order|damaged|allerg|pregnan|medical|rash|unsafe|broke out/i.test(text)) return null;
  if (/discount|coupon|promo|free gift|free sample|freebie|% off/i.test(text)) {
    return { text: 'I can’t add an offer from chat. Any offer that applies will show in your cart or at checkout.', links: [] };
  }
  if (/shipping|delivery|arrive|deliver|how long|returns|exchange/i.test(text)) {
    return /returns|exchange/i.test(text)
      ? { text: 'The return policy explains what’s eligible and how to start a return.', links: [{ label: 'Return policy', href: '/returns' }] }
      : { text: 'Checkout shows the shipping options for your destination. For processing and delivery details, here’s the shipping page.', links: [{ label: 'Shipping details', href: '/shipping' }] };
  }
  const rule = shopChat.rules.find(([pattern]) => pattern.test(text.toLowerCase()));
  if (!rule) return null;
  return { text: rule[1], links: shopChat.recommendations.map(([label, slug]) => ({ label, href: '/product/' + slug })) };
}
