/* Föreningshuset — anmälan till nyhetsbrevet på publika sidan.
   Skickar e-post + ev. förening till Apps Script-backend, som
   lägger till raden i kalkylarket med prenumeranter. */

function fhInitNewsletterForm() {
  var form = document.getElementById('fhNewsletterForm');
  if (!form) return;

  var emailInput = document.getElementById('fhNewsletterEmail');
  var foreningInput = document.getElementById('fhNewsletterForening');
  var success = document.getElementById('fhNewsletterSuccess');
  var error = document.getElementById('fhNewsletterError');
  var submitBtn = form.querySelector('button[type="submit"]');

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    var email = (emailInput.value || '').trim();
    if (!email) return;

    success.classList.remove('show');
    error.classList.remove('show');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Anmäler …';
    }

    try {
      var result = await fhApiSubscribeNewsletter(email, (foreningInput.value || '').trim());
      if (result.ok) {
        form.reset();
        success.classList.add('show');
      } else {
        error.textContent = result.error || 'Något gick fel — försök igen.';
        error.classList.add('show');
      }
    } catch (err) {
      error.textContent = 'Kunde inte skicka anmälan just nu — kontrollera internetanslutningen och försök igen.';
      error.classList.add('show');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Anmäl mig →';
      }
    }
  });
}
