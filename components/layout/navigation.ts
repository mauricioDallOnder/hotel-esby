import type { SvgIconComponent } from "@mui/icons-material";
import DashboardOutlined from "@mui/icons-material/DashboardOutlined";
import HotelOutlined from "@mui/icons-material/HotelOutlined";
import MeetingRoomOutlined from "@mui/icons-material/MeetingRoomOutlined";
import GroupsOutlined from "@mui/icons-material/GroupsOutlined";
import Diversity3Outlined from "@mui/icons-material/Diversity3Outlined";
import LocalLaundryServiceOutlined from "@mui/icons-material/LocalLaundryServiceOutlined";
import Inventory2Outlined from "@mui/icons-material/Inventory2Outlined";
import HandymanOutlined from "@mui/icons-material/HandymanOutlined";
import PestControlOutlined from "@mui/icons-material/PestControlOutlined";
import DescriptionOutlined from "@mui/icons-material/DescriptionOutlined";
import CategoryOutlined from "@mui/icons-material/CategoryOutlined";
import LuggageOutlined from "@mui/icons-material/LuggageOutlined";
import TaskAltOutlined from "@mui/icons-material/TaskAltOutlined";

type MenuItem = {
  label: string;
  path: string;
  icon: SvgIconComponent;
  keywords: string;
  relatedPaths?: string[];
  hidden?: boolean;
  section?: string;
};

// Masquer un accès conserve son URL, ses données et les rappels déjà activés.
export const familyMenu = { label: "Absences et départs", path: "/familles", hidden: true, icon: GroupsOutlined, keywords: "familles résidents" };

const navigation: MenuItem[] = [
  { label: "Vue d’ensemble", path: "/", icon: DashboardOutlined, keywords: "accueil tableau de bord" },
  { label: "Chambres", path: "/checklist", relatedPaths: ["/occupation"], section: "Contrôles", icon: HotelOutlined, keywords: "checklist contrôle visite tournée inspection historique" },
  { label: "Vie collective", path: "/vie-collective", icon: Diversity3Outlined, keywords: "observations suivi synthèse résidents vie collective" },
  { label: "Problèmes techniques", path: "/anomalies", icon: HandymanOutlined, keywords: "anomalies maintenance interventions réparations" },
  { label: "Chambres encombrées", path: "/etat-general-de-chambre", icon: LuggageOutlined, keywords: "état général encombrement bagages" },
  { label: "Suivi des cafards", path: "/cafards", icon: PestControlOutlined, keywords: "traitement nuisibles" },
  { label: "Inventaire des équipements", path: "/inventaire", section: "Matériel", icon: CategoryOutlined, keywords: "inventaire étiquettes QR code" },
  { label: "Objets récupérés", path: "/objets-recuperes", icon: Inventory2Outlined, keywords: "armoire objets trouvés restitution" },
  { label: "Lingerie", path: "/lingerie", hidden: true, icon: LocalLaundryServiceOutlined, keywords: "linge machines lavage séchage" },
  familyMenu,
  { label: "Tâches du jour", path: "/quotidien", hidden: true, icon: TaskAltOutlined, keywords: "quotidien" },
  { label: "Rapports", path: "/relatorios", section: "Suivi", icon: DescriptionOutlined, keywords: "pdf bilan export télécharger" },
];

export const menuItems = navigation.filter(item => !item.hidden);
export const searchPages = [
  ...menuItems,
  { label: "Occupation des chambres", path: "/occupation", icon: MeetingRoomOutlined, keywords: "libres occupées travaux disponibilité séjours" },
];
