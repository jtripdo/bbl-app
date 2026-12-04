#!/usr/bin/env python3
"""Builds the catering SEO pages (area pages, event-type pages, delivery-area hub).
Run from the repo root: python3 .github/scripts/seo_pages.py
Edit the AREAS / TYPES data below, then run again. {{brand.*}} placeholders are
filled in when the site is published."""
import html, json, math

CENTER = (27.8935, -82.5113)  # our counter, ZIP 33611: distances + delivery fees are measured from here
RADIUS_MI = 40
SITE = "https://{{brand.site}}"
V = "20261203s"


def miles(p):
    R = 3958.8
    la1, lo1, la2, lo2 = map(math.radians, (*CENTER, *p))
    return 2 * R * math.asin(math.sqrt(math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2))


e = html.escape

AREAS = [
    dict(slug="south-tampa", name="South Tampa &amp; Westshore", short="South Tampa",
         title="Biscuit Catering in South Tampa &amp; Westshore",
         desc="Biscuit catering in South Tampa, Hyde Park, Davis Islands and Westshore. Pick up at our Pasta Packs counter on S Manhattan Ave or get it delivered. No minimum, 24 hours notice.",
         lede="Our counter is right here in South Tampa, so this is home turf. Pick up hot at Pasta Packs or have us bring the biscuits to your office, home or venue.",
         towns=[("Hyde Park", (27.9387, -82.4747)), ("Davis Islands", (27.9195, -82.4510)), ("Palma Ceia", (27.9172, -82.4843)), ("Westshore", (27.9530, -82.5250)), ("Ballast Point", (27.8890, -82.4810)), ("Port Tampa", (27.8620, -82.5280))],
         notes=["<b>Pickup is easy.</b> Our counter is inside Pasta Packs at {{brand.street}}. Choose pickup at checkout and grab your order on the way in.",
                "<b>Westshore offices:</b> tell us the building, floor and any check-in or loading-dock rules when you order, and we'll set up where you need us.",
                "<b>Weekend mornings:</b> the counter is open Saturday and Sunday 7–10:30 AM if you want to taste before you book."],
         ideas=["office", "wedding", "party"],
         faq=[("Can I pick up my catering order in South Tampa?", "Yes. Pick up at our counter inside Pasta Packs, {{brand.street}}, Tampa. Choose pickup when you order."),
              ("Do you deliver to Westshore offices?", "Yes. Westshore is well inside our delivery area. Add your building and floor in the order notes and we'll bring it up and set it out.")]),
    dict(slug="downtown-tampa", name="Downtown &amp; Central Tampa", short="Downtown Tampa",
         title="Breakfast Catering in Downtown Tampa, Ybor &amp; Seminole Heights",
         desc="Biscuit and breakfast catering in Downtown Tampa, Water Street, Ybor City, Tampa Heights, Seminole Heights, Temple Terrace and Carrollwood. No minimum, 24 hours notice.",
         lede="From Downtown and Water Street offices to Seminole Heights backyards, central Tampa is only a few miles from our South Tampa counter, so delivery here is usually free.",
         towns=[("Downtown Tampa", (27.9506, -82.4572)), ("Channel District", (27.9450, -82.4480)), ("Ybor City", (27.9606, -82.4370)), ("Tampa Heights", (27.9700, -82.4630)), ("Seminole Heights", (28.0060, -82.4590)), ("Temple Terrace", (28.0353, -82.3893)), ("Carrollwood", (28.0500, -82.4926)), ("USF area", (28.0587, -82.4139))],
         notes=["<b>Downtown buildings:</b> send the building name, suite and any security check-in so we're not stuck in the lobby while your breakfast cools.",
                "<b>Team breakfasts:</b> a drop-off tray order is the fastest way to feed an office. Everyone picking something different? Use a <a href=\"group.html\">group order</a>.",
                "<b>Campus and department events</b> near USF are in range too. Order at least 24 hours ahead."],
         ideas=["office", "party", "wedding"],
         faq=[("Do you deliver breakfast to downtown Tampa offices?", "Yes. Downtown is near the center of our delivery area. Order online at least 24 hours ahead, or ask for a custom quote for a big group."),
              ("Can you cater in Ybor City or Seminole Heights?", "Yes, both are a few miles from us. We cater homes, offices and venues all over central Tampa.")]),
    dict(slug="new-tampa-wesley-chapel", name="New Tampa, Wesley Chapel &amp; Lutz", short="Wesley Chapel",
         title="Biscuit Catering in New Tampa, Wesley Chapel &amp; Lutz",
         desc="Breakfast and biscuit catering in New Tampa, Wesley Chapel, Lutz, Land O' Lakes, Zephyrhills and Dade City. No minimum, 24 hours notice, delivery based on distance.",
         lede="North of Tampa along I-75 and I-275: neighborhood events, school staff breakfasts, youth sports mornings and office teams. We'll bring the biscuits north.",
         towns=[("New Tampa", (28.1336, -82.3540)), ("Lutz", (28.1511, -82.4615)), ("Land O' Lakes", (28.2189, -82.4576)), ("Wesley Chapel", (28.2397, -82.3279)), ("Zephyrhills", (28.2336, -82.1812)), ("Dade City", (28.3647, -82.1959))],
         notes=["<b>Morning delivery:</b> give us your start time and we'll plan the drive up I-75 or I-275 so food arrives ready to serve.",
                "<b>Neighborhood and HOA events</b> are a great fit for a drop-off tray order or the Biscuit Bar.",
                "<b>Teacher and staff appreciation:</b> no minimum, so a small staff breakfast works as well as a whole-school event."],
         ideas=["party", "office", "wedding"],
         faq=[("Do you deliver catering to Wesley Chapel?", "Yes. Wesley Chapel is about 26 miles from our counter, so delivery is $35, or free on food orders of $300 or more."),
              ("Can you cater a school or HOA breakfast in Lutz or Land O' Lakes?", "Yes. There's no minimum, so you can order for 10 or for a few hundred. Order at least 24 hours ahead.")]),
    dict(slug="brandon-riverview", name="Brandon, Riverview &amp; South Shore", short="Brandon",
         title="Biscuit Catering in Brandon, Riverview &amp; Apollo Beach",
         desc="Breakfast and biscuit catering in Brandon, Valrico, Riverview, Apollo Beach, Ruskin and Sun City Center. No minimum, 24 hours notice, pickup or delivery.",
         lede="East and south of Tampa: Brandon offices, Riverview and Valrico family events, Apollo Beach and Sun City Center brunches. All inside our delivery circle.",
         towns=[("Brandon", (27.9378, -82.2859)), ("Valrico", (27.9370, -82.2365)), ("Seffner", (27.9839, -82.2756)), ("Riverview", (27.8661, -82.3265)), ("Gibsonton", (27.8536, -82.3826)), ("Apollo Beach", (27.7731, -82.4076)), ("Ruskin", (27.7209, -82.4332)), ("Sun City Center", (27.7181, -82.3518))],
         notes=["<b>Quick from Tampa:</b> Brandon is a straight shot on the Selmon Expressway or I-4, so morning deliveries are easy to time.",
                "<b>Church, club and community breakfasts</b> in Sun City Center and Apollo Beach: ask for a custom quote and we'll size it to your headcount.",
                "<b>Family parties:</b> birthdays, showers and game days work great with drop-off trays."],
         ideas=["party", "office", "wedding"],
         faq=[("Do you cater in Brandon and Riverview?", "Yes. Riverview is about 11 miles from our counter and Brandon about 14, so delivery is $20, or free on food orders of $300 or more."),
              ("Do you deliver as far as Sun City Center or Ruskin?", "Yes. Ruskin is about 13 miles and Sun City Center about 16, so delivery is $20, or free on food orders of $300 or more.")]),
    dict(slug="st-petersburg", name="St. Petersburg &amp; South Pinellas", short="St. Pete",
         title="Biscuit &amp; Breakfast Catering in St. Petersburg",
         desc="Biscuit and breakfast catering in St. Petersburg, Pinellas Park, Gulfport, Seminole and St. Pete Beach. Delivered from Tampa. No minimum, 24 hours notice.",
         lede="Downtown St. Pete offices, Gulfport brunches, beach-house mornings in St. Pete Beach. We bring Tampa's biscuits across the bay.",
         towns=[("Downtown St. Pete", (27.7676, -82.6403)), ("Pinellas Park", (27.8428, -82.6995)), ("Gulfport", (27.7484, -82.7034)), ("Seminole", (27.8397, -82.7912)), ("St. Pete Beach", (27.7253, -82.7412)), ("Treasure Island", (27.7692, -82.7690))],
         notes=["<b>Across the bay:</b> St. Pete deliveries cross the Howard Frankland or Gandy Bridge. Tell us your exact start time and we'll leave room for bridge traffic.",
                "<b>Beach brunches and vacation rentals:</b> add the gate code or parking notes so we can get in and set up.",
                "<b>Order a little earlier for weekend mornings</b> across the bridge, so we can lock in your delivery window."],
         ideas=["wedding", "office", "party"],
         faq=[("Do you deliver catering to St. Petersburg?", "Yes. Downtown St. Pete is about 12 miles from our counter, so delivery is $20, or free on food orders of $300 or more."),
              ("Can you cater a brunch at St. Pete Beach?", "Yes. St. Pete Beach is about 18 miles away, so delivery is $20. Send the address, start time and any parking or gate details.")]),
    dict(slug="clearwater", name="Clearwater &amp; North Pinellas", short="Clearwater",
         title="Biscuit Catering in Clearwater, Largo, Dunedin &amp; Palm Harbor",
         desc="Breakfast and biscuit catering in Clearwater, Clearwater Beach, Largo, Dunedin, Safety Harbor, Oldsmar, Palm Harbor and Tarpon Springs. No minimum, 24 hours notice.",
         lede="Clearwater offices, Dunedin and Safety Harbor brunches, beach weddings and Palm Harbor parties. Over the Courtney Campbell and straight to you.",
         towns=[("Oldsmar", (28.0342, -82.6651)), ("Safety Harbor", (27.9909, -82.6929)), ("Clearwater", (27.9659, -82.8001)), ("Clearwater Beach", (27.9772, -82.8270)), ("Dunedin", (28.0197, -82.7718)), ("Largo", (27.9095, -82.7873)), ("Palm Harbor", (28.0781, -82.7637)), ("Tarpon Springs", (28.1461, -82.7568))],
         notes=["<b>Over the causeway:</b> most of our Clearwater deliveries come across the Courtney Campbell. Give us your start time and we'll time it.",
                "<b>Beach and venue events:</b> tell us where to park and where to set up, especially on Clearwater Beach.",
                "<b>Oldsmar and Safety Harbor</b> are among the closest Pinellas towns to us, about 13–14 miles."],
         ideas=["wedding", "party", "office"],
         faq=[("Do you deliver catering to Clearwater?", "Yes. Clearwater is about 18 miles from our counter, so delivery is $20, or free on food orders of $300 or more."),
              ("Do you cater in Dunedin, Palm Harbor or Tarpon Springs?", "Yes. They're about 18–23 miles away. Order at least 24 hours ahead, or earlier for weddings and big events.")]),
    dict(slug="westchase-new-port-richey", name="Westchase, Odessa &amp; West Pasco", short="Westchase",
         title="Biscuit Catering in Westchase, Odessa, Trinity &amp; New Port Richey",
         desc="Breakfast and biscuit catering in Town 'N' Country, Westchase, Citrus Park, Odessa, Trinity, New Port Richey, Hudson and Spring Hill. No minimum, 24 hours notice.",
         lede="Northwest Hillsborough and West Pasco: Westchase offices, Odessa and Trinity family events, New Port Richey brunches. All in our delivery area.",
         towns=[("Town 'N' Country", (28.0106, -82.5773)), ("Citrus Park", (28.0783, -82.5698)), ("Westchase", (28.0550, -82.6090)), ("Odessa", (28.1939, -82.5915)), ("Trinity", (28.1806, -82.6815)), ("New Port Richey", (28.2442, -82.7193)), ("Hudson", (28.3645, -82.6934)), ("Spring Hill", (28.4769, -82.5254))],
         notes=["<b>Close to the airport side of town:</b> Town 'N' Country is under 10 miles from our counter, so delivery there is free.",
                "<b>Up the Suncoast:</b> for Trinity, New Port Richey, Hudson and Spring Hill, tell us your start time and we'll plan the drive.",
                "<b>Office parks and community clubhouses</b> are perfect for a drop-off tray order. Add setup notes when you order."],
         ideas=["office", "party", "wedding"],
         faq=[("Do you cater in Westchase and Odessa?", "Yes. Westchase is about 13 miles from our counter and Odessa about 21. Choose delivery at checkout or request a custom quote."),
              ("Do you deliver to New Port Richey or Spring Hill?", "Yes. New Port Richey is about 27 miles away ($35 delivery). Spring Hill sits right at the edge of our 40-mile area, so request a quote and we'll make it work.")]),
    dict(slug="plant-city-lakeland", name="Plant City &amp; Lakeland", short="Lakeland",
         title="Biscuit Catering in Plant City &amp; Lakeland",
         desc="Breakfast and biscuit catering in Plant City, Dover, Lakeland and Mulberry, delivered from Tampa. No minimum, 24 hours notice, delivery fee based on distance.",
         lede="East along I-4: Plant City farms and festivals, Lakeland offices, churches and family events. Southern biscuits fit right in.",
         towns=[("Dover", (27.9942, -82.2196)), ("Plant City", (28.0186, -82.1146)), ("Mulberry", (27.8953, -81.9734)), ("Lakeland", (28.0395, -81.9498))],
         notes=["<b>Straight down I-4:</b> Plant City is about 26 miles from our counter and Lakeland about 36. Give us your start time and we'll plan the drive.",
                "<b>Bigger events out east:</b> for weddings, church breakfasts or company events, request a custom quote so we can plan staffing and timing.",
                "<b>Farther than Lakeland?</b> Places like Winter Haven are just past our usual circle. Ask anyway."],
         ideas=["party", "wedding", "office"],
         faq=[("Do you deliver catering to Lakeland?", "Yes. Lakeland is about 36 miles from our counter, so delivery is $50, or free on food orders of $300 or more."),
              ("Can you cater an event in Plant City?", "Yes. Plant City is about 26 miles away ($35 delivery). Order online at least 24 hours ahead, or request a custom quote for big events.")]),
    dict(slug="bradenton", name="Bradenton, Parrish &amp; Manatee County", short="Bradenton",
         title="Biscuit Catering in Bradenton, Parrish &amp; Anna Maria Island",
         desc="Breakfast and biscuit catering in Parrish, Ellenton, Palmetto, Bradenton and Anna Maria Island, delivered from Tampa. No minimum, 24 hours notice.",
         lede="South across the county line: Parrish and Ellenton family events, Bradenton offices and Anna Maria Island wedding brunches. Still inside our 40-mile circle.",
         towns=[("Parrish", (27.5878, -82.4251)), ("Ellenton", (27.5217, -82.5276)), ("Palmetto", (27.5214, -82.5723)), ("Bradenton", (27.4989, -82.5748)), ("Anna Maria Island", (27.5300, -82.7334))],
         notes=["<b>Down I-75:</b> Parrish is about 22 miles from our counter and Bradenton about 28. Order at least 24 hours ahead and tell us your start time.",
                "<b>Island weddings and brunches:</b> for Anna Maria Island, request a custom quote so we can plan timing, parking and setup.",
                "<b>Lakewood Ranch or Sarasota?</b> They're just past our usual circle. Ask anyway, we love a road trip."],
         ideas=["wedding", "party", "office"],
         faq=[("Do you deliver catering to Bradenton?", "Yes. Bradenton is about 28 miles from our counter, so delivery is $35, or free on food orders of $300 or more."),
              ("Can you cater a wedding brunch on Anna Maria Island?", "Yes. Request a custom quote with your date, headcount and venue, and we'll plan the menu and timing with you.")]),
]

TYPES = {
    "office": dict(slug="office-breakfast-catering", name="Office breakfasts", short="Office breakfast",
                   blurb="Team meetings, client mornings and staff appreciation."),
    "wedding": dict(slug="wedding-brunch-catering", name="Weddings &amp; brunches", short="Wedding brunch",
                    blurb="Getting-ready breakfasts, rehearsal brunches and day-after brunches."),
    "party": dict(slug="party-catering", name="Parties &amp; game days", short="Party",
                  blurb="Birthdays, showers, tailgates, church and school events."),
}

TYPE_PAGES = [
    dict(key="office", title="Office Breakfast Catering in Tampa",
         desc="Office breakfast catering in Tampa Bay: biscuit sandwich trays delivered and set up for team meetings, client mornings and staff appreciation. No minimum, 24 hours notice.",
         pill="Office catering · Tampa Bay", h1="Office breakfast, <span class=\"hl\">handled.</span>",
         lede="Hot biscuit sandwiches delivered and set out for your team meeting, client morning or staff appreciation day. Order for 8 or 800, with no minimum and 24 hours' notice.",
         sections=[
             ("Why offices book us", ["<b>It's breakfast people actually get excited about.</b> Scratch-made buttermilk biscuits beat another box of pastries.",
                                      "<b>Easy for whoever's ordering.</b> Order online and pay at checkout, or ask for a quote your company can approve first.",
                                      "<b>Everyone wants something different?</b> Start a <a href=\"group.html\">group order</a> and let each person pick their own."]),
             ("What to order", ["<b>Bacon, Egg &amp; Cheese</b> and <b>Sausage, Egg &amp; Cheese</b> are our two best sellers. Start there.",
                                "<b>Egg &amp; Cheese</b> covers the meat-free folks.",
                                "<b>Something sweet:</b> add Bread Pudding French Toast Sticks.",
                                "<b>How much:</b> plan about one biscuit sandwich per person, or one and a half for a hungry crew."]),
             ("Delivery to your office", ["<b>Anywhere within about 40 miles of Tampa</b>, from Westshore and Downtown to St. Pete, Brandon and Wesley Chapel. Farther? Just ask.",
                                          "<b>Tell us the building, floor and check-in rules</b> in your order notes so we can set up where you need us.",
                                          "<b>Delivery is free within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi), and free on food orders of $300 or more.</b>",
                                          "<b>Recurring team breakfast?</b> Ask about a standing order and we'll keep your crew fed every week or month."])],
         faq=[("Do you have a minimum for office catering?", "No minimum. Order for a small team or the whole building."),
              ("How far ahead do I need to order office breakfast?", "At least 24 hours ahead. For large orders or a set delivery time, order earlier or request a custom quote."),
              ("Can my company get a quote before paying?", "Yes. Request a custom quote and we'll email a menu and price you can approve before paying.")]),
    dict(key="wedding", title="Wedding Brunch &amp; Breakfast Catering in Tampa",
         desc="Wedding brunch and breakfast catering in Tampa Bay: getting-ready breakfasts, rehearsal brunches, day-after brunches and biscuit bars. No minimum. Custom quotes.",
         pill="Weddings · Tampa Bay", h1="Biscuits for <span class=\"hl\">the big day.</span>",
         lede="Feed the wedding party while they get ready, host a rehearsal brunch, or send everyone home happy with a day-after brunch. We build the menu around your plans.",
         sections=[
             ("Where biscuits fit in a wedding", ["<b>Getting-ready breakfast</b> for the wedding party: easy to eat, no fork needed.",
                                                  "<b>Rehearsal or welcome brunch</b> for out-of-town guests.",
                                                  "<b>Day-after brunch:</b> the best way to say thanks for coming.",
                                                  "<b>Bridal showers and engagement parties</b> too."]),
             ("Packages that work for weddings", ["<b>The Biscuit Bar:</b> a build-your-own biscuit bar with toppings, spreads and an attendant. Guests talk about it.",
                                                  "<b>The Full Lab:</b> our crew on-site, cooking and serving biscuits hot, with a custom menu built with you.",
                                                  "<b>The Drop-Off:</b> trays delivered and set up, perfect for the getting-ready suite."]),
             ("Planning with us", ["<b>Reach out early.</b> Online orders need 24 hours' notice, but for weddings we recommend booking as soon as you have a date.",
                                   "<b>Send your venue, headcount and timeline</b> and we'll send back a menu and quote.",
                                   "<b>Anywhere within about 40 miles of Tampa</b>, including St. Pete, Clearwater and Anna Maria Island. Destination farther out? Ask.", "<b>Delivery is free within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi), and free on food orders of $300 or more.</b>"])],
         faq=[("Do you cater wedding brunches?", "Yes. Rehearsal brunches, getting-ready breakfasts, day-after brunches and showers. Request a custom quote with your date and headcount."),
              ("Can you set up a biscuit bar at our venue?", "Yes. The Biscuit Bar includes biscuit varieties, toppings and spreads, sides, buffet setup and an attendant."),
              ("How far in advance should we book?", "As early as you can. Wedding dates fill up, and booking early gives us time to plan the menu with you.")]),
    dict(key="party", title="Party, Shower &amp; Game Day Catering in Tampa",
         desc="Biscuit catering for birthdays, baby and bridal showers, tailgates, game days, church and school events in Tampa Bay. No minimum, 24 hours notice, pickup or delivery.",
         pill="Parties · Tampa Bay", h1="Feed the <span class=\"hl\">whole crew.</span>",
         lede="Birthdays, showers, tailgates, game days, church breakfasts and school events. Biscuit sandwich trays are the easiest crowd-pleaser there is.",
         sections=[
             ("Made for a crowd", ["<b>Birthdays and showers:</b> a brunch spread that feels special without the work.",
                                   "<b>Game days and tailgates:</b> hearty, handheld and good at room temperature for a while.",
                                   "<b>Church, school and team events:</b> no minimum, so a small group or a big one both work."]),
             ("Easy ordering", ["<b>Order online</b> at least 24 hours ahead, then pick up at our counter or get it delivered.",
                                "<b>Bigger party?</b> Request a custom quote and we'll size the menu to your headcount.",
                                "<b>Spend $150 or more</b> and get 15% back as BBL credit. <a href=\"catering-rewards.html\">How it works</a>."]),
             ("Where we deliver", ["<b>Anywhere within about 40 miles of Tampa</b>: Brandon, Wesley Chapel, St. Pete, Clearwater, Lakeland, Bradenton and everywhere in between. Farther? Just ask.",
                                   "<b>Delivery is free within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi), and free on food orders of $300 or more.</b>"])],
         faq=[("Is there a minimum for party catering?", "No minimum. Feed 10 or 1,000."),
              ("Can I pick up my party order?", "Yes. Choose pickup and grab it at our counter inside Pasta Packs, {{brand.street}}, Tampa."),
              ("Do you cater tailgates and game days?", "Yes. Biscuit sandwich trays travel well and feed a crowd. Order at least 24 hours ahead.")]),
]

HEAD = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#EDE3CC">
  <title>{title} | {{{{brand.name}}}}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="{url}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="{{{{brand.name}}}}">
  <meta property="og:locale" content="en_US">
  <meta property="og:title" content="{title} | {{{{brand.name}}}}">
  <meta property="og:description" content="{desc}">
  <meta property="og:url" content="{url}">
  <meta property="og:image" content="https://{{{{brand.site}}}}/og.png">
  <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="{{{{brand.name}}}}, scratch-made biscuits in Tampa">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{title} | {{{{brand.name}}}}">
  <meta name="twitter:description" content="{desc}">
  <meta name="twitter:image" content="https://{{{{brand.site}}}}/og.png">
  <meta name="geo.region" content="US-FL"><meta name="geo.placename" content="{place}">
  <link rel="icon" type="image/png" href="/favicon.png?v=2">
  <link rel="apple-touch-icon" href="logo.png">
  <script type="application/ld+json">{ld}</script>
  <link rel="stylesheet" href="order.css?v=20261125h">
  <link rel="stylesheet" href="catering.css?v=20261125h">
  <link rel="stylesheet" href="theme.css?v=20261201a">
<meta name="bbl-version" content="dev">
  <link rel="preload" href="fonts/BBLLab-Regular.woff" as="font" type="font/woff" crossorigin>
  <link rel="stylesheet" href="bbl-font.css?v=20261201f">
  <style>
    .crumbs{{font-size:14px;margin:12px 0 0;opacity:.75}}.crumbs a{{color:inherit}}
    .towns{{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 0;padding:0;list-style:none}}
    .towns li{{background:#fff;border:1px solid var(--line,#E4DCCB);border-radius:999px;padding:8px 14px;font-weight:600}}
    .towns li span{{font-weight:400;opacity:.7;margin-left:6px}}
    .notes{{display:grid;gap:12px;margin:16px 0 0;padding:0;list-style:none}}
    .notes li{{background:#fff;border:1px solid var(--line,#E4DCCB);border-radius:16px;padding:14px 18px;line-height:1.5}}
    .cards3{{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:16px}}
    .cards3 a{{display:block;background:#fff;border:1px solid var(--line,#E4DCCB);border-radius:20px;padding:18px;text-decoration:none;color:inherit}}
    .cards3 a b{{display:block;font-size:18px;margin-bottom:6px}}.cards3 a .go{{display:block;margin-top:10px;font-weight:700}}
    .cfaq details{{background:#fff;border:1px solid var(--line,#E4DCCB);border-radius:16px;padding:14px 18px;margin-bottom:10px}}.cfaq summary{{font-weight:700;cursor:pointer}}.cfaq p{{margin:8px 0 0}}.cfaq .h2{{margin-bottom:20px}}
    .ctaband{{display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between;background:#1F1A14;color:#FBF8F2;border-radius:24px;padding:24px}}
    .ctaband h2{{margin:0;color:#FBF8F2}}.ctaband p{{margin:6px 0 0;opacity:.85}}.ctaband .btns{{display:flex;gap:10px;flex-wrap:wrap}}
    .apop{{display:grid;gap:10px;margin-top:14px}}.apop a{{display:block;background:#fff;border:1px solid var(--line,#E4DCCB);border-radius:16px;padding:14px 18px;color:inherit;text-decoration:none}}
  </style>
</head>
<body>
  <header class="site-head">
    <div class="wrap head-row">
      <a class="brand" href="./"><img class="brand-logo" src="logo-ink.png" alt="{{{{brand.name}}}} home">
      </a>
      <nav aria-label="Main" class="nav">
        <a class="nl" href="about.html">About Us</a>
        <a class="nl" href="order.html">Order Online</a>
        <a class="nl" href="popups.html">Pop-Up Calendar</a>
        <a class="nl on" href="catering.html">Catering</a>
        <a class="nl" href="rewards.html">Rewards</a>
        <a class="nl" href="giftcards.html">Gift Cards</a>
      </nav>
    </div>
  </header>

  <main>
"""

FOOT = """  </main>

  <footer class="site-foot">
    <div class="wrap foot-row">
      <div>
        <img class="foot-logo" src="logo-dark.png" loading="lazy" decoding="async" alt="{{brand.name}}">
        <a class="foot-tag" href="https://instagram.com/{{brand.instagram}}">#{{brand.tagline}}</a>
        <p class="foot-sub">Scratch-made biscuits. Tampa, FL.</p>
        <p class="foot-sub">At Pasta Packs, {{brand.street}}, Tampa, FL {{brand.zip}} · <a href="tel:{{brand.phoneDigits}}">{{brand.phone}}</a></p>
        <p class="foot-sub">Counter: Sat &amp; Sun 7–10:30 AM · Catering every day with 24 hours' notice</p>
      </div>
      <div class="foot-links">
        <div class="eyebrow">Explore</div>
        <a href="./">Home</a>
        <a href="about.html">About Us</a>
        <a href="order.html">Order Online</a>
        <a href="popups.html">Pop-Up Calendar</a>
        <a href="catering.html">Catering</a>
        <a href="catering-areas.html">Where We Deliver</a>
        <a href="rewards.html">Rewards</a>
        <a href="giftcards.html">Gift Cards</a>
        <a href="bbl.html" class="app-link" hidden>Get the App · 50% off 1st order</a>
      </div>
      <div class="foot-links">
        <div class="eyebrow">Contact</div>
        <a href="mailto:{{brand.email}}">{{brand.email}}</a>
        <a href="tel:{{brand.phoneDigits}}">{{brand.phone}}</a>
        <span class="social foot"><a href="https://instagram.com/{{brand.instagram}}" target="_blank" rel="noopener" aria-label="{{brand.name}} on Instagram"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="currentColor" stroke="none"/></svg></a><a href="{{brand.facebook}}" target="_blank" rel="noopener" aria-label="{{brand.name}} on Facebook"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.6-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.9v3h2.6V21h3z"/></svg></a></span>
        <a href="{{brand.mapsUrl}}">Find us on Google</a>
      </div>
    </div>
    <div class="wrap foot-copy">© 2026 {{brand.name}}</div>
  </footer>
{scripts}
  <script type="module" src="appbar.js"></script>
</body>
</html>
"""


def ld(graph):
    return json.dumps({"@context": "https://schema.org", "@graph": graph}, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def crumbs(items):
    return {"@type": "BreadcrumbList", "itemListElement": [{"@type": "ListItem", "position": i + 1, "name": n, "item": SITE + "/" + u} for i, (n, u) in enumerate(items)]}


def faq_html(faq, heading):
    rows = "\n".join(f"      <details><summary>{q}</summary><p>{a}</p></details>" for q, a in faq)
    return f"""    <section class="wrap c-section cfaq">
      <div class="eyebrow">Questions</div>
      <h2 class="h2">{heading}</h2>
{rows}
    </section>
"""


def faq_ld(faq):
    return {"@type": "FAQPage", "mainEntity": [{"@type": "Question", "name": html.unescape(q), "acceptedAnswer": {"@type": "Answer", "text": html.unescape(a)}} for q, a in faq]}


def cta(where):
    return f"""    <section class="wrap c-section">
      <div class="ctaband">
        <div><h2 class="h2">Let's feed your people{where}.</h2><p>No minimum · 24 hours' notice · pickup or delivery</p></div>
        <div class="btns"><a class="btn butter big-cta" href="cater.html">Order catering online</a><a class="btn paper" href="catering.html#inquire">Request a custom quote</a><a class="btn paper" href="tel:{{{{brand.phoneDigits}}}}">Call {{{{brand.phone}}}}</a></div>
      </div>
    </section>
"""


def hero(pill, h1, lede, crumb_html):
    return f"""    <section class="wrap c-hero">
      <div class="c-hero-text">
        <p class="crumbs">{crumb_html}</p>
        <div class="pill-label">{pill}</div>
        <h1>{h1}</h1>
        <p class="lede">{lede}</p>
      </div>
      <div class="c-hero-cta">
        <a class="btn butter big-cta" href="cater.html">Order catering online</a>
        <a class="btn paper" href="catering.html#inquire">Request a custom quote</a>
      </div>
    </section>
"""


PACKAGES = """    <section class="wrap c-section">
      <div class="eyebrow">Packages</div>
      <h2 class="h2">Pick your formula.</h2>
      <div class="cards3">
        <a href="catering.html#packages"><b>The Drop-Off</b>Biscuit sandwich trays delivered and set up, ready to serve.<span class="go">See packages →</span></a>
        <a href="catering.html#packages"><b>The Biscuit Bar</b>A build-your-own biscuit bar with toppings, spreads and an attendant.<span class="go">See packages →</span></a>
        <a href="catering.html#packages"><b>The Full Lab</b>Our crew on-site, cooking and serving biscuits hot.<span class="go">See packages →</span></a>
      </div>
    </section>
"""

PROVIDER = {"@id": SITE + "/#business"}
GEOCIRCLE = {"@type": "GeoCircle", "geoMidpoint": {"@type": "GeoCoordinates", "latitude": CENTER[0], "longitude": CENTER[1]}, "geoRadius": round(RADIUS_MI * 1609.344)}
pages = []

# ---------- area pages ----------
for a in AREAS:
    slug = f"catering-{a['slug']}.html"
    url = f"{SITE}/{slug}"
    towns = sorted(((n, round(miles(p))) for n, p in a["towns"]), key=lambda t: t[1])
    town_html = "".join(f"<li>{e(n)}<span>~{m} mi</span></li>" for n, m in towns)
    notes = "".join(f"<li>{n}</li>" for n in a["notes"])
    ideas = "".join(f'<a href="{TYPES[k]["slug"]}.html"><b>{TYPES[k]["name"]}</b>{TYPES[k]["blurb"]}<span class="go">Learn more →</span></a>' for k in a["ideas"])
    graph = [crumbs([("Home", ""), ("Catering", "catering.html"), ("Where we deliver", "catering-areas.html"), (html.unescape(a["short"]), slug)]),
             {"@type": "Service", "serviceType": "Catering", "name": html.unescape(f"{{{{brand.name}}}} catering in {a['name']}"), "url": url,
              "provider": PROVIDER, "areaServed": [{"@type": "City", "name": n} for n, _ in towns],
              "description": html.unescape(a["desc"])},
             faq_ld(a["faq"])]
    body = hero(f"Catering · {a['short']}", a["title"], a["lede"], f'<a href="./">Home</a> › <a href="catering.html">Catering</a> › <a href="catering-areas.html">Where we deliver</a> › {a["short"]}')
    body += f"""    <section class="wrap c-section">
      <div class="eyebrow">Where we deliver</div>
      <h2 class="h2">{a['name']}</h2>
      <p>Distances are from our South Tampa counter. Don't see your spot? If it's within about {RADIUS_MI} miles, we've got you, and farther out, just ask.</p>
      <ul class="towns">{town_html}</ul>
    </section>
    <section class="wrap c-section">
      <div class="eyebrow">Good to know</div>
      <h2 class="h2">Catering in {a['short']}.</h2>
      <ul class="notes">{notes}<li><b>Delivery is free within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi), and free on food orders of $300 or more.</b> Pickup at our counter is always free.</li></ul>
    </section>
    <section class="wrap c-section">
      <div class="eyebrow">Popular events</div>
      <h2 class="h2">What we cater here.</h2>
      <div class="cards3">{ideas}</div>
    </section>
{PACKAGES}    <section class="wrap c-section hide" id="areaPops" data-towns="{e(json.dumps([n for n, _ in towns]))}">
      <div class="eyebrow">Pop-ups</div>
      <h2 class="h2" id="areaPopsTitle">Catch us at a pop-up.</h2>
      <div class="apop" id="areaPopsList"></div>
    </section>
"""
    body += faq_html(a["faq"], f"Catering in {a['short']}: questions.")
    body += cta(f" in {a['short']}")
    page = HEAD.format(title=a["title"], desc=a["desc"], url=url, place=html.unescape(towns[0][0]).replace("&", "&amp;"), ld=ld(graph)) + body + FOOT.replace("{scripts}", f'  <script type="module" src="areapops.js?v={V}"></script>')
    open(slug, "w").write(page)
    pages.append(slug)

# ---------- event-type pages ----------
for t in TYPE_PAGES:
    meta = TYPES[t["key"]]
    slug = meta["slug"] + ".html"
    url = f"{SITE}/{slug}"
    secs = ""
    for h, items in t["sections"]:
        lis = "".join(f"<li>{i}</li>" for i in items)
        secs += f"""    <section class="wrap c-section">
      <h2 class="h2">{h}</h2>
      <ul class="notes">{lis}</ul>
    </section>
"""
    others = "".join(f'<a href="{TYPES[k]["slug"]}.html"><b>{TYPES[k]["name"]}</b>{TYPES[k]["blurb"]}<span class="go">Learn more →</span></a>' for k in TYPES if k != t["key"])
    areas = "".join(f'<a href="catering-{a["slug"]}.html"><b>{a["short"]}</b>{a["name"]}<span class="go">See area →</span></a>' for a in AREAS)
    graph = [crumbs([("Home", ""), ("Catering", "catering.html"), (html.unescape(meta["short"]) + " catering", slug)]),
             {"@type": "Service", "serviceType": html.unescape(meta["short"]) + " catering", "name": html.unescape(t["title"]), "url": url,
              "provider": PROVIDER, "areaServed": [{"@type": "City", "name": "Tampa"}, {"@type": "Place", "name": "Tampa Bay Area"}, GEOCIRCLE],
              "description": html.unescape(t["desc"])},
             faq_ld(t["faq"])]
    body = hero(t["pill"], t["h1"], t["lede"], f'<a href="./">Home</a> › <a href="catering.html">Catering</a> › {meta["name"]}')
    body += secs + PACKAGES
    body += f"""    <section class="wrap c-section">
      <div class="eyebrow">Where we deliver</div>
      <h2 class="h2">All over Tampa Bay.</h2>
      <p>We deliver anywhere within about {RADIUS_MI} miles of Tampa, and anywhere you want to get buttery (just ask). <a href="catering-areas.html">See the full delivery area →</a></p>
      <div class="cards3">{areas}</div>
    </section>
    <section class="wrap c-section">
      <div class="eyebrow">More catering</div>
      <div class="cards3">{others}</div>
    </section>
"""
    body += faq_html(t["faq"], "Questions.")
    body += cta("")
    page = HEAD.format(title=t["title"], desc=t["desc"], url=url, place="Tampa", ld=ld(graph)) + body + FOOT.replace("{scripts}", "")
    open(slug, "w").write(page)
    pages.append(slug)

# ---------- hub ----------
groups = ""
all_cities = []
for a in AREAS:
    towns = sorted(((n, round(miles(p))) for n, p in a["towns"]), key=lambda t: t[1])
    all_cities += [n for n, _ in towns]
    lo, hi = towns[0][1], towns[-1][1]
    groups += f'<a href="catering-{a["slug"]}.html"><b>{a["name"]}</b>{", ".join(e(n) for n, _ in towns)}<br><span style="opacity:.7">about {lo}–{hi} miles</span><span class="go">See area →</span></a>'
hub_title = "Catering Delivery Area: Tampa Bay, 40 Miles and Beyond"
hub_desc = "Buttermilk Biscuit Lab delivers catering anywhere within about 40 miles of Tampa: St. Pete, Clearwater, Brandon, Wesley Chapel, Lakeland, Bradenton and more. Farther? Just ask."
hub_faq = [("How far do you deliver catering?", f"Anywhere within about {RADIUS_MI} miles of our South Tampa counter, and farther if you ask. We love a road trip."),
           ("How much is delivery?", "Delivery is free within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi), and free on food orders of $300 or more. Pickup at our counter is free."),
           ("What are your counter hours?", "Our counter inside Pasta Packs is open Saturday and Sunday, 7–10:30 AM. Catering is available every day with 24 hours' notice.")]
graph = [crumbs([("Home", ""), ("Catering", "catering.html"), ("Where we deliver", "catering-areas.html")]),
         {"@type": "Service", "serviceType": "Catering", "name": "{{brand.name}} catering delivery area", "url": f"{SITE}/catering-areas.html", "provider": PROVIDER,
          "areaServed": [GEOCIRCLE] + [{"@type": "City", "name": n} for n in all_cities], "description": hub_desc},
         faq_ld(hub_faq)]
body = hero("Delivery area · Tampa Bay", "We deliver within <span class=\"hl\">40 miles.</span>",
            "Anywhere within about 40 miles of Tampa, from St. Pete and Clearwater to Lakeland and Bradenton. And anywhere you want to get buttery 🧈 (just ask).",
            '<a href="./">Home</a> › <a href="catering.html">Catering</a> › Where we deliver')
body += f"""    <section class="wrap c-section">
      <div class="eyebrow">Areas we serve</div>
      <h2 class="h2">Find your spot.</h2>
      <div class="cards3">{groups}</div>
    </section>
    <section class="wrap c-section">
      <div class="eyebrow">How delivery works</div>
      <h2 class="h2">The fine print (it's short).</h2>
      <ul class="notes"><li><b>24 hours' notice</b> for online catering orders, every day of the week. For weddings and big events, reach out early.</li><li><b>Delivery is free within 10 miles of our South Tampa counter, then $20 (10–20 mi), $35 (20–30 mi) or $50 (30–40 mi), and free on food orders of $300 or more.</b> Pickup at our counter inside Pasta Packs, {{{{brand.street}}}}, is free.</li><li><b>No minimum.</b> Feed 10 or 1,000.</li><li><b>Paid in full</b> at checkout, or approve a custom quote first.</li></ul>
    </section>
    <section class="wrap c-section">
      <div class="eyebrow">By event</div>
      <div class="cards3">{''.join(f'<a href="{v["slug"]}.html"><b>{v["name"]}</b>{v["blurb"]}<span class="go">Learn more →</span></a>' for v in TYPES.values())}</div>
    </section>
"""
body += faq_html(hub_faq, "Delivery questions.")
body += cta("")
open("catering-areas.html", "w").write(HEAD.format(title=hub_title, desc=hub_desc, url=f"{SITE}/catering-areas.html", place="Tampa", ld=ld(graph)) + body + FOOT.replace("{scripts}", ""))
pages.append("catering-areas.html")

# ---------- sitemap ----------
base = ["", "popups.html", "order.html", "catering.html", "catering-areas.html"] + [p for p in pages if p != "catering-areas.html"] + ["catering-rewards.html", "cater.html", "rewards.html", "about.html", "group.html", "giftcards.html", "bbl.html"]
sm = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + "".join(f"  <url><loc>{SITE}/{p}</loc><lastmod>2026-12-03</lastmod></url>\n" for p in base) + "</urlset>\n"
open("sitemap.xml", "w").write(sm)
print("\n".join(pages))
