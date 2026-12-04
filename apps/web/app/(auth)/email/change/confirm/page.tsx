import { Suspense } from "react";
import { AUTH } from "@/components/auth/content";
import { AuthLayout } from "@/components/auth/layout";
import { privateTitle } from "@/components/auth/metadata";
import { EmailChangeForm } from "@/components/email-change";

export const generateMetadata = () => privateTitle(AUTH.titles.emailChangeConfirm);

export default function EmailChangeConfirmPage() {
  return (
    <AuthLayout>
      <Suspense>
        <EmailChangeForm action="confirm" />
      </Suspense>
    </AuthLayout>
  );
}
