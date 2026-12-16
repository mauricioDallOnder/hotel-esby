"use client";

import { useState } from "react";
import Box from "@mui/material/Box";
import Container from "@mui/material/Container";
import { Sidebar } from "./SideBar";
import { Topbar } from "./TopBar";
import { VersionNotice } from "@/components/VersionNotice";

const drawerWidth = 266;

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <Box sx={{ display: "flex", minHeight: "100dvh", bgcolor: "background.default" }}>
      <Box component="a" href="#contenu" sx={{ position: "fixed", zIndex: "tooltip", bgcolor: "background.paper", color: "primary.main", p: 1.5, left: 12, top: -100, "&:focus": { top: 10 } }}>Aller au contenu</Box>
      <Sidebar drawerWidth={drawerWidth} mobileOpen={mobileOpen} onMobileClose={() => setMobileOpen(false)} />
      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
        <Topbar drawerWidth={drawerWidth} onMenuClick={() => setMobileOpen(true)} />
        <Container component="main" id="contenu" tabIndex={-1} maxWidth="xl"
          sx={{ py: { xs: 2, sm: 3, lg: 3.5 }, px: { xs: 2, sm: 3, lg: 4 }, outline: "none", overflowWrap: "anywhere" }}>
          <VersionNotice />
          {children}
        </Container>
      </Box>
    </Box>
  );
}
