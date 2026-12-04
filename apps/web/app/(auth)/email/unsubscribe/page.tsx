import { Suspense } from "react";
import { AUTH } from "@/components/auth/content";
import { AuthLayout } from "@/components/auth/layout";
import { privateTitle } from "@/components/auth/metadata";
import { UnsubscribeForm } from "@/components/insights/unsubscribe";

export const generateMetadata = () => privateTitle(AUTH.titles.unsubscribe);

export default function UnsubscribePage() {
  return (
    <AuthLayout>
      <Suspense>
        <UnsubscribeForm />
      </Suspense>
    </AuthLayout>
  );
}
