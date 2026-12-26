const SISTEMA_DB_KEY = "sistema_app_v1";

const DEFAULT_DB = {
  categories: [
    { id: "cat-escola", name: "Escola", locked: false, hidden: false },
    { id: "cat-compras", name: "Compras", locked: false, hidden: false }
  ],
  notes: [],
  viewMode: "grid",
  sortBy: "updated",
  dark: false
};

export function loadDB() {
  try {
    const raw = JSON.parse(localStorage.getItem(SISTEMA_DB_KEY) || "null");
    if (!raw) return structuredClone(DEFAULT_DB);
    return {
      ...structuredClone(DEFAULT_DB),
      ...raw,
      categories: Array.isArray(raw.categories) && raw.categories.length
        ? raw.categories
        : structuredClone(DEFAULT_DB.categories),
      notes: Array.isArray(raw.notes) ? raw.notes : []
    };
  } catch {
    return structuredClone(DEFAULT_DB);
  }
}

export function saveDB(db) {
  localStorage.setItem(SISTEMA_DB_KEY, JSON.stringify(db));
}
