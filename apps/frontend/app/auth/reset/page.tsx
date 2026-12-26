import type { Metadata } from "next";
import { copy } from "../../../src/shared/lib/strings";
import { ResetPasswordScreen } from "./ResetPasswordScreen";

export const metadata: Metadata = {
  title: copy.auth.resetTitle,
  robots: { index: false, follow: false },
};

export default function ResetPasswordPage() {
  return <ResetPasswordScreen />;
}
