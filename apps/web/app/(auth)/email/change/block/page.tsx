import { Suspense } from "react";
import { AUTH } from "@/components/auth/content";
import { AuthLayout } from "@/components/auth/layout";
import { privateTitle } from "@/components/auth/metadata";
import { EmailChangeForm } from "@/components/email-change";

export const generateMetadata = () => privateTitle(AUTH.titles.emailChangeBlock);

export default function EmailChangeBlockPage() {
  return (
    <AuthLayout>
      <Suspense>
        <EmailChangeForm action="block" />
      </Suspense>
    </AuthLayout>
  );
}
