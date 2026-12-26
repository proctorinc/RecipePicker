import { SignIn } from "@clerk/nextjs";

import { WelcomeScreen } from "@/components/welcome-screen";

export default function SignInPage() {
  return (
    <WelcomeScreen>
      <SignIn />
    </WelcomeScreen>
  );
}
