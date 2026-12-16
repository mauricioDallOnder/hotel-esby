"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Box, Drawer, IconButton, List, ListItemButton, Typography } from "@mui/material";
import CloseRounded from "@mui/icons-material/CloseRounded";
import { useAppContext } from "@/context/AppContext";
import { roles } from "@/lib/roles";
import { menuItems } from "./navigation";

type SidebarProps = {
  drawerWidth: number;
  mobileOpen: boolean;
  onMobileClose: () => void;
};

export function HotelBrand() {
  const { hotelName } = useAppContext();
  return <Box sx={{ display: "flex", alignItems: "center", gap: 1.4 }}>
    <Box aria-hidden sx={{ display: "grid", placeItems: "center", width: 40, height: 40, borderRadius: "12px", bgcolor: "primary.main", color: "primary.contrastText", flexShrink: 0 }}>
      <svg width="26" height="26" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round">
        <path d="M3 25h22M6 25V6l8-3 8 3v19M12 25v-6h4v6M11 9v1m6-1v1m-6 4v1m6-1v1"/>
      </svg>
    </Box>
    <Box>
      <Typography sx={{ fontWeight: 750, fontSize: "1.09rem", letterSpacing: "-.025em", lineHeight: 1.35 }}>Hôtel Contrôle</Typography>
      <Typography color="text.secondary" sx={{ fontSize: "0.76rem" }}>{hotelName}</Typography>
    </Box>
  </Box>;
}

export function Sidebar({ drawerWidth, mobileOpen, onMobileClose }: SidebarProps) {
  const pathname = usePathname();
  const { role, mode } = useAppContext();
  const content = <Box component="nav" aria-label="Navigation principale" sx={{ px: 1.5, pb: 2 }}>
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 82, mx: 1, mb: 1.5, borderBottom: "1px solid", borderColor: "divider" }}>
      <HotelBrand />
      <IconButton aria-label="Fermer le menu" onClick={onMobileClose} sx={{ display: { md: "none" }, mr: -1 }}><CloseRounded /></IconButton>
    </Box>
    <List disablePadding>
      {menuItems.map(({ path, label, icon: Icon, section, relatedPaths }) => {
        const exact = pathname === path;
        const selected = exact || !!relatedPaths?.includes(pathname) || pathname.startsWith(path + "/");
        return <Box component="li" key={path}>
          {section && <Typography sx={{ mt: 2.8, mb: 0.75, px: 1.6, textTransform: "uppercase", fontSize: 11, letterSpacing: "0.105em", fontWeight: 700 }} color="text.secondary">{section}</Typography>}
          <ListItemButton component={Link} href={path} selected={selected}
            aria-current={exact ? "page" : selected ? "location" : undefined} onClick={onMobileClose}
            sx={{ gap: 1.4, px: 1.5, py: 1.25, minHeight: 46, mb: 0.5, borderRadius: "10px", fontSize: 14, lineHeight: 1.35, fontWeight: selected ? 650 : 500,
              "&.Mui-selected, &.Mui-selected:hover": { bgcolor: "primary.main", color: "primary.contrastText" },
              "&:not(.Mui-selected) svg": { color: "text.secondary" } }}>
            <Icon sx={{ fontSize: 21 }} />{label}
          </ListItemButton>
        </Box>;
      })}
    </List>
    <Typography variant="body2" color="text.secondary" sx={{ display: { md: "none" }, borderTop: "1px solid", borderColor: "divider", mt: 2, py: 1.75, px: 1.5 }}>
      {roles[role]} · {mode === "sheets" ? "Google Sheets" : "Stockage local"}
    </Typography>
  </Box>;
  const size = { width: drawerWidth, maxWidth: "100vw", boxSizing: "border-box" };
  return <>
    <Drawer variant="temporary" open={mobileOpen} onClose={onMobileClose}
      sx={{ display: { xs: "block", md: "none" }, "& .MuiDrawer-paper": size }}>
      {content}
    </Drawer>
    <Drawer variant="permanent" open sx={{ display: { xs: "none", md: "block" }, width: drawerWidth, flexShrink: 0, "& .MuiDrawer-paper": size }}>
      {content}
    </Drawer>
  </>;
}
