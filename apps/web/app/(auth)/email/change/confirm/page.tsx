import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthLayout } from "@/components/auth/layout";
import { EmailChangeForm } from "@/components/email-change";

export const metadata: Metadata = { title: "Confirmer ta nouvelle adresse · Dexlane", robots: { index: false, follow: false } };

export default function EmailChangeConfirmPage() {
  return (
    <AuthLayout>
      <Suspense>
        <EmailChangeForm action="confirm" />
      </Suspense>
    </AuthLayout>
  );
}
