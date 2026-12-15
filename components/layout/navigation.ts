type MenuItem = { label: string; path: string; relatedPaths?: string[]; hidden?: boolean };

// Masquer un accès conserve son URL, ses données et les rappels déjà activés.
export const familyMenu = { label: "Absences et départs", path: "/familles", hidden: true };

const navigation: MenuItem[] = [
  { label: "Vue d’ensemble", path: "/" },
  { label: "Chambres", path: "/checklist", relatedPaths: ["/occupation"] },
  { label: "Problèmes techniques", path: "/anomalies" },
  { label: "Chambres encombrées", path: "/etat-general-de-chambre" },
  { label: "Suivi des cafards", path: "/cafards" },
  { label: "Inventaire des équipements", path: "/inventaire" },
  { label: "Objets récupérés", path: "/objets-recuperes" },
  { label: "Lingerie", path: "/lingerie", hidden: true },
  familyMenu,
  { label: "Tâches du jour", path: "/quotidien", hidden: true },
  { label: "Rapports", path: "/relatorios" },
];

export const menuItems = navigation.filter(item => !item.hidden);
