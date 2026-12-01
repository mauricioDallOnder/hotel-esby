import { AppShell } from "@/components/layout/AppShell";
import { InventoryPage } from "@/features/inventory/InventoryPage";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppShell><InventoryPage key={id} itemId={id} /></AppShell>;
}
