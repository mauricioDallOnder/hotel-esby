"use client";

import { useId, useState, type ReactNode } from "react";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import PrintOutlinedIcon from "@mui/icons-material/PrintOutlined";
import { QRCodeSVG } from "qrcode.react";
import { inventoryKindLabels, type InventoryItem } from "@/lib/inventory";
import styles from "./InventoryLabels.module.css";

type Props = {
  items: Pick<InventoryItem, "id" | "number" | "kind">[];
  children?: ReactNode;
};

function HotelMark() {
  return <svg className={styles.mark} viewBox="0 0 120 80" preserveAspectRatio="none"
    role="img" aria-label="Hôtel & Résidence Esbly">
    <rect width="120" height="80" fill="#262622" />
    <g fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <g transform="translate(8 20)">
        <circle cx="11" cy="7" r="4.6" />
        <path d="M17 16a10 10 0 0 0-16 8v3h13m2-7 9-9 4 4-9 9-6 2zM23 13l4 4" />
      </g>
      <g transform="translate(45 20)">
        <path d="M1 3c5-2 10-1 14 2 4-3 9-4 14-2v21c-6-2-10-1-14 2-4-3-9-4-14-2zM15 5v21M21 12h2v7m-3 0h5" />
        <circle cx="22.5" cy="8" r="1" fill="#fff" stroke="none" />
      </g>
      <g transform="translate(84 20)">
        <path d="M1 17v-2a13 13 0 0 1 26 0v7c0 5-4 7-9 7" />
        <rect x="1" y="15" width="4.5" height="9.5" rx="2.2" />
        <rect x="22.5" y="15" width="4.5" height="9.5" rx="2.2" />
        <path d="M15 28.5h3" strokeWidth="3" />
        <path d="M10 15h.1m3.9 0h.1m3.9 0h.1" strokeWidth="2.2" />
      </g>
    </g>
    <text x="60" y="63" textAnchor="middle" fill="#fff" fontFamily="Arial, sans-serif" fontSize="8.5">Hôtel &amp; Résidence Esbly</text>
  </svg>;
}

export function InventoryLabelsButton({ items, children }: Props) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const title = items.length === 1 ? "Imprimer l’étiquette" : "Imprimer les étiquettes";
  return <>
    <Button variant="outlined" startIcon={<PrintOutlinedIcon />} onClick={() => setOpen(true)} disabled={!items.length}>
      {children || title}
    </Button>
    {open && <Dialog open onClose={() => setOpen(false)} aria-labelledby={titleId} fullWidth maxWidth="md" className={styles.dialog}>
      <DialogTitle id={titleId}>{title}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }} className={styles.instructions}>
          {items.length === 1 ? "Une étiquette" : `${items.length} étiquettes`} à découper au format 50 × 20 mm. Imprimez sur papier A4 à 100 % (taille réelle).
        </Typography>
        <div className={styles.sheet}>
          {items.map(item => <article key={item.id} className={styles.label} aria-label={`Étiquette ${item.number}`}>
            <HotelMark />
            <div className={styles.codePanel}>
              <span>{inventoryKindLabels[item.kind]}</span>
              <QRCodeSVG value={new URL(`/inventaire/${encodeURIComponent(item.id)}`, process.env.NEXT_PUBLIC_INVENTORY_ORIGIN || window.location.origin).href}
                level="M" marginSize={4} size={120} title={`QR code de la fiche ${item.number}`} />
              <strong>{item.number}</strong>
            </div>
          </article>)}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setOpen(false)}>Fermer</Button>
        <Button variant="contained" onClick={() => window.print()} startIcon={<PrintOutlinedIcon />}>Imprimer</Button>
      </DialogActions>
    </Dialog>}
  </>;
}
