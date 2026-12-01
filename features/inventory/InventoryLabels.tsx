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
          {items.length === 1 ? "Une étiquette" : `${items.length} étiquettes`} à découper. Imprimez sur papier A4 à 100 %.
        </Typography>
        <div className={styles.sheet}>
          {items.map(item => <article key={item.id} className={styles.label} aria-label={`Étiquette ${item.number}`}>
            <QRCodeSVG value={new URL(`/inventaire/${encodeURIComponent(item.id)}`, process.env.NEXT_PUBLIC_INVENTORY_ORIGIN || window.location.origin).href}
              level="M" marginSize={4} size={120} title={`QR code de la fiche ${item.number}`} />
            <div className={styles.text}>
              <span>Hôtel &amp; Résidence Esbly</span>
              <strong>{item.number}</strong>
              <span>{inventoryKindLabels[item.kind]}</span>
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
