// Settings and text, kept in this browser. Storage can be full or forbidden: then
// the page still works, but forgets.

const PREFIX = "vstf.";

export const store = {
  get(key, otherwise) {
    try {
      return localStorage.getItem(PREFIX + key) ?? otherwise;
    } catch {
      return otherwise;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(PREFIX + key, value);
    } catch {
      // forgotten
    }
  },
  list(key) {
    try {
      const found = JSON.parse(this.get(key, "[]"));
      return Array.isArray(found) ? found : [];
    } catch {
      return [];
    }
  },
};
