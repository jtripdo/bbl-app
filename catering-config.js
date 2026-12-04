// Catering page content: sold by the dozen. Edit here (or tell Claude) to change items and prices.
// Prices match the "Catering" items in Square. counter = what the same food costs at the counter.

export const dozens = [
  {
    name: "The BBL Dozen",
    blurb: "A little of everything, so every guest finds their favorite.",
    price: 112, counter: 128, unit: "dozen",
    items: ["4 s.e.c.", "4 b.e.c.", "2 s.b.e.c.", "2 e.c."],
    featured: true,
  },
  { name: "s.e.c. dozen", blurb: "Sweet garlic sausage, egg, cheese.", price: 115, counter: 132, unit: "dozen" },
  { name: "b.e.c. dozen", blurb: "Bacon, egg, cheese.", price: 115, counter: 132, unit: "dozen" },
  { name: "s.b.e.c. dozen", blurb: "Sweet garlic sausage, bacon, egg, cheese.", price: 135, counter: 156, unit: "dozen" },
  { name: "e.c. dozen", blurb: "Egg and cheese.", price: 72, counter: 84, unit: "dozen" },
];

// Add-ons shown under the dozens.
export const addOns = [
  { name: "french toast sticks tray · feeds 8–12", price: "$42" },
];

// How much to order.
export const feeds = "1 dozen feeds 8–12 people.";
