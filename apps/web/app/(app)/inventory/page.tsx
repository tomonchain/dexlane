import { redirect } from "next/navigation";

/**
 * Les positions physiques sont une rubrique du stock (#188) : l'ancienne adresse y mène, avec le filtre d'emplacement
 * d'un lien gardé (`/inventory?location=BOX-03`). La fiche d'une position reste à `/inventory/<code>`.
 */
export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { location } = await searchParams;
  redirect(typeof location === "string" && location ? `/stock?section=positions&location=${encodeURIComponent(location)}` : "/stock?section=positions");
}
