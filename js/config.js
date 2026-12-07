/* Groq key for reading invoices with AI. It is NOT stored in Git: when the site is published, GitHub Actions
   replaces __GROQ_API_KEY__ with the repository secret GROQ_API_KEY. Without it, a key can be pasted in Settings. */
window.LEDGERLY_GROQ_KEY = "__GROQ_API_KEY__";
/* Cockpit (car app) web config, public identifiers of its Firebase project. Filled in when the project has a web app. */
window.ONYX_COCKPIT = { apiKey: "__COCKPIT_API_KEY__", projectId: "app-dashboardcarros", url: "https://app-dashboardcarros-default-rtdb.europe-west1.firebasedatabase.app" };
