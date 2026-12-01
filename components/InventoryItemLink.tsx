import NextLink from "next/link";
import Link from "@mui/material/Link";
import type { InventoryItemRef } from "@/lib/rooms";

export function InventoryItemLink({ item }: { item?: InventoryItemRef }) {
  if (!item) return null;
  return <> · <Link component={NextLink} href={`/inventaire/${item.id}`}>{item.number}</Link></>;
}
