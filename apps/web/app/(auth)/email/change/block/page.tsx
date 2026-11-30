import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthLayout } from "@/components/auth/layout";
import { EmailChangeForm } from "@/components/email-change";

export const metadata: Metadata = { title: "Bloquer le changement d'adresse · Dexlane", robots: { index: false, follow: false } };

export default function EmailChangeBlockPage() {
  return (
    <AuthLayout>
      <Suspense>
        <EmailChangeForm action="block" />
      </Suspense>
    </AuthLayout>
  );
}
