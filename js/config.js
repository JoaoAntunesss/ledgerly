/* Reading invoices with AI: the Groq key never comes to the browser. Signed-in users (Google) go through this
   server function, which keeps the key and limits use per day. A personal key can still be pasted in Settings. */
window.ONYX_IA_URL = "https://europe-west1-aw-sites-e31c3.cloudfunctions.net/onyxIA";
/* Cockpit (car app) web config, public identifiers of its Firebase project. Filled in when the project has a web app. */
window.ONYX_COCKPIT = { apiKey: "__COCKPIT_API_KEY__", projectId: "app-dashboardcarros", url: "https://app-dashboardcarros-default-rtdb.europe-west1.firebasedatabase.app" };
