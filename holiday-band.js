// Shows date-limited website bands (like the holiday office breakfast band) and hides them on their own.
// Mark a band with hidden and data-until="YYYY-MM-DD" (last day to show, Tampa time).
(function () {
  var today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  var bands = document.querySelectorAll("[data-until]");
  for (var i = 0; i < bands.length; i++) {
    var until = bands[i].getAttribute("data-until");
    if (/^\d{4}-\d{2}-\d{2}$/.test(until) && today <= until) bands[i].hidden = false;
  }
})();
