import { AUTH_SEO } from "@/components/auth/content";
import { ForgotPasswordForm } from "@/components/auth/forms";
import { authMetadata } from "@/components/auth/metadata";

export const generateMetadata = () => authMetadata(AUTH_SEO.forgotPassword, "/forgot-password", { noindex: true });

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
