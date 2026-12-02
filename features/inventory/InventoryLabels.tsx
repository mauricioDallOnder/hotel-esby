"use client";

import { useId, useState, type ReactNode } from "react";
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import PrintOutlinedIcon from "@mui/icons-material/PrintOutlined";
import { QRCodeSVG } from "qrcode.react";
import { displayDate } from "@/lib/domain";
import { inventoryKindLabels, type InventoryItem } from "@/lib/inventory";
import styles from "./InventoryLabels.module.css";

type Props = {
  items: Pick<InventoryItem, "id" | "number" | "kind" | "commissionedOn">[];
  children?: ReactNode;
};

export function InventoryLabelsButton({ items, children }: Props) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const title = items.length === 1 ? "Imprimer l’étiquette" : "Imprimer les étiquettes";
  // An A4 sheet with 12 mm margins fits three columns and twelve rows.
  const labelsPerSheet = 36;
  const sheets = Array.from({ length: Math.ceil(items.length / labelsPerSheet) }, (_, index) =>
    items.slice(index * labelsPerSheet, (index + 1) * labelsPerSheet));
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
          {sheets.map(sheet => <div className={styles.group} key={sheet[0].id}>
            {sheet.map(item => <article key={item.id} className={styles.label} aria-label={`Étiquette ${item.number}`}>
              <div className={styles.details}>
                <strong>{inventoryKindLabels[item.kind]}</strong>
                <span className={styles.caption}>Mise en service</span>
                {item.commissionedOn ? <time dateTime={item.commissionedOn}>{displayDate(item.commissionedOn)}</time>
                  : <span>{item.commissionedOn === null ? "Pas encore mis en service" : "Non renseignée"}</span>}
              </div>
              <div className={styles.codePanel}>
                <QRCodeSVG value={new URL(`/inventaire/${encodeURIComponent(item.id)}`, process.env.NEXT_PUBLIC_INVENTORY_ORIGIN || window.location.origin).href}
                  level="M" marginSize={4} size={120} title={`QR code de la fiche ${item.number}`} />
                <strong>{item.number}</strong>
              </div>
            </article>)}
          </div>)}
        </div>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setOpen(false)}>Fermer</Button>
        <Button variant="contained" onClick={() => window.print()} startIcon={<PrintOutlinedIcon />}>Imprimer</Button>
      </DialogActions>
    </Dialog>}
  </>;
}
