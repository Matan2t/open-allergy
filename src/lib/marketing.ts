/** Marketing copy and conversion content for the homepage and product pages. */

import { BASIC_PACKAGE, DISPATCH_DAYS, SHIPPING, formatIls } from './products';

export interface Benefit {
  title: string;
  body: string;
}

export interface TrustItem {
  title: string;
  body: string;
  /** Short emoji/symbol used as an icon stand-in (no photo assets). */
  icon: string;
}

export interface Testimonial {
  quote: string;
  name: string;
  country: string;
  stars: 5;
}

export interface FaqItem {
  question: string;
  answer: string;
}

export const HERO = {
  title: 'The Allergy Card That Can Save Your Life',
  subtitle:
    'Free food allergy translation cards in dozens of languages - so you can show restaurant staff exactly what you cannot eat, anywhere in the world. Print at home, show on your phone, or order durable plastic cards with a breakaway lanyard.',
  primaryCta: 'Create My Card',
  primaryHref: '/cards/milk/english',
  secondaryCta: 'See How It Works',
  secondaryHref: '#how-it-works',
};

export const OUTCOME = {
  title: 'Never struggle to explain your allergy again',
  lead:
    'You are not buying a piece of plastic. You are buying peace of mind - the confidence to sit down at a restaurant abroad and know the kitchen understands.',
  points: [
    'Clear communication when language fails',
    'Less fear before every meal on a trip',
    'A simple card staff can read in seconds',
  ],
};

export const BENEFITS: Benefit[] = [
  {
    title: 'Communicate instantly',
    body: 'Restaurant staff see your allergy in their language - and English on the back - without guessing or translating under pressure.',
  },
  {
    title: 'Travel with confidence',
    body: 'No more relying on Google Translate at the table. Hand them the card and keep the focus on a safe meal.',
  },
  {
    title: 'Personalized for you',
    body: 'Choose your allergen, your language, and an optional name on the card. Built for real dietary emergencies, not generic warnings.',
  },
  {
    title: 'Durable when you need it',
    body: 'Print free at home, show fullscreen on your phone, or order waterproof plastic cards designed for everyday travel, with a clear card holder, a breakaway lanyard and a retractable badge reel.',
  },
];

export const HOW_IT_WORKS = [
  {
    title: 'Choose allergy and language',
    body: 'Pick from common food allergens (including milk, nuts, fruits, and more) and 49 languages. Preview both sides of your card instantly.',
  },
  {
    title: 'Show, print, or download - free',
    body: 'Open the card fullscreen for staff, or print it at credit-card size and save it as a PDF. No account. No charge.',
  },
  {
    title: 'Optional: order plastic cards',
    body: 'Want something waterproof to wear or keep in a wallet? The basic package has five plastic cards with your design, a clear card holder, a breakaway lanyard and a retractable badge reel.',
  },
];

export const FOUNDER = {
  title: 'Why We Built Open Allergy',
  paragraphs: [
    'Open Allergy started from our own family journey.',
    'I am a father of a child with a life-threatening milk allergy. Like many families dealing with severe allergies, we love traveling, discovering new places, and experiencing the world - but every trip also came with a lot of worry.',
    'Before every meal, there was always a question in the back of our minds:',
  ],
  questions: [
    'Will they understand his allergy?',
    'Will we be able to explain it correctly?',
    'What happens if there is a misunderstanding?',
  ],
  paragraphsAfter: [
    'A simple meal at a restaurant could turn into a stressful moment. A language barrier could make a dangerous situation even harder.',
    'We searched for a simple solution that would help us communicate clearly anywhere in the world. Something reliable that could speak for our child when we cannot.',
    'We could not find the solution we needed, so we decided to create it ourselves.',
    'That is how Open Allergy was born.',
    'We create personalized allergy cards designed to help people communicate their allergies clearly and confidently - wherever they are. The cards are protected, easy to carry, and worn on a breakaway lanyard so the information is always available when it matters most.',
  ],
  missionLabel: 'Our mission is simple:',
  mission:
    'To help families with allergies enjoy traveling, eating, and exploring the world with more confidence and less fear.',
  closing: 'Because an allergy should not stop anyone from experiencing life.',
};

export const TRUST_ITEMS: TrustItem[] = [
  {
    icon: '🌍',
    title: 'Worldwide shipping',
    body: `We ship to every country by tracked mail, for a flat ${formatIls(SHIPPING.priceAgorot)}.`,
  },
  {
    icon: '💧',
    title: 'Waterproof cards',
    body: 'Plastic cards are built for bags, pockets, and busy travel days.',
  },
  {
    icon: '🔗',
    title: 'Breakaway lanyard',
    body: 'Keep the card close: the lanyard releases when pulled, and the badge reel clips to a belt or bag.',
  },
  {
    icon: '🔒',
    title: 'Secure payment',
    body: "You pay on our payment provider's secure page. We never see or store your card number.",
  },
  {
    icon: '✏️',
    title: 'Personalized design',
    body: 'Your allergen, language, and optional name on a double-sided card.',
  },
  {
    icon: '⚡',
    title: `Dispatched within ${DISPATCH_DAYS} days`,
    body: `Your package is printed, packed and shipped by tracked mail within ${DISPATCH_DAYS} days of payment, and we email you the tracking number.`,
  },
];

/** Sample testimonials for conversion layout until real reviews replace them. */
export const TESTIMONIALS: Testimonial[] = [
  {
    stars: 5,
    name: 'Sarah M.',
    country: 'United States',
    quote:
      'Restaurant staff understood my daughter\'s peanut allergy immediately. The card gave us peace of mind while traveling in Japan.',
  },
  {
    stars: 5,
    name: 'Daniel K.',
    country: 'Germany',
    quote:
      'I used to panic every time we ate out abroad. Showing the Greek milk allergy card on my phone changed that overnight.',
  },
  {
    stars: 5,
    name: 'Amira H.',
    country: 'United Kingdom',
    quote:
      'Clear, serious, and easy for waiters to read. We finally felt like we could explain the allergy without fighting a language barrier.',
  },
  {
    stars: 5,
    name: 'Noah R.',
    country: 'Canada',
    quote:
      'Printed one for our trip to Italy and ordered a plastic copy for the next vacation. Simple tool, huge relief for our family.',
  },
  {
    stars: 5,
    name: 'Elena P.',
    country: 'Spain',
    quote:
      'The English side helped when staff switched languages. We did not have to argue or guess - the card did the talking.',
  },
  {
    stars: 5,
    name: 'Tomáš V.',
    country: 'Czech Republic',
    quote:
      'As a parent of a child with a severe egg allergy, this is the first free tool that actually felt built for real travel stress.',
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: 'How many allergies can I include?',
    answer:
      'You can select up to 5 allergens on one free multi-allergy card so staff see everything at a glance. For the clearest kitchen message, many families still print one card per allergen. Plastic cards include every allergen you select.',
  },
  {
    question: 'What is in the basic package?',
    answer: `Five identical double-sided plastic cards with your design (credit-card size), a clear card holder, a breakaway lanyard and a retractable badge reel. It costs ${formatIls(BASIC_PACKAGE.priceAgorot)} plus ${formatIls(SHIPPING.priceAgorot)} shipping to anywhere in the world.`,
  },
  {
    question: 'How many languages are supported?',
    answer:
      'We currently support 49 languages, with English always available on the back of the card. The community can add more through GitHub.',
  },
  {
    question: 'Can I customize both sides?',
    answer:
      'The front is your chosen language. The back is always English so staff who speak English can still help. You can optionally add a name on the card.',
  },
  {
    question: 'Is the card waterproof?',
    answer:
      'Free downloads are for paper or phone use. Optional plastic cards are waterproof and built for everyday travel.',
  },
  {
    question: 'How long does shipping take?',
    answer: `We dispatch within ${DISPATCH_DAYS} days of payment by tracked mail and email you the tracking number. Delivery time after that depends on the destination and the local post.`,
  },
  {
    question: 'Do you ship worldwide?',
    answer: `Yes, to every country by tracked mail, for a flat ${formatIls(SHIPPING.priceAgorot)}. Customs duties, if any, are paid by the recipient. If our shipping partner cannot deliver to your address, we will ask you for another one.`,
  },
  {
    question: 'Can I reorder later?',
    answer:
      'Yes. Come back anytime, choose the same allergen and language, and order again - or just re-download the free card.',
  },
  {
    question: 'Is the lanyard safe for children?',
    answer:
      'The package uses a breakaway lanyard, which releases when pulled - an important safety feature for children. It also includes a retractable badge reel (yo-yo) to clip the card to a belt or bag.',
  },
  {
    question: 'Can restaurants understand the translations?',
    answer:
      'Cards are written for kitchen staff, not literal machine-speak. Many translations are still awaiting native-speaker review and are clearly marked until verified. Always confirm when you can, and carry emergency medication.',
  },
  {
    question: 'What happens if I make a mistake?',
    answer:
      'For free cards, just change the options and print again. For plastic cards, write to us through the contact page with your order reference as soon as possible - we can fix the design or the address before the package is dispatched.',
  },
];

export const URGENCY = {
  title: 'Protect your next trip before the stress starts',
  body: 'Never rely on Google Translate in an emergency. Create your free allergy travel card now - while you still have time to check the wording.',
};

export const FINAL_CTA = {
  title: 'Ready to Travel With Confidence?',
  button: 'Create My Allergy Card',
  href: '/cards/milk/english',
};

export function socialProofStats(allergenCount: number, languageCount: number) {
  return [
    { label: `${languageCount} languages` },
    { label: `${allergenCount} allergens` },
    { label: 'Free forever' },
    { label: 'Open source' },
    { label: 'Designed by an allergy parent' },
  ];
}
