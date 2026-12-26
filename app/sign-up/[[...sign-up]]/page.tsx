import { SignUp } from "@clerk/nextjs";

import { WelcomeScreen } from "@/components/welcome-screen";

export default function SignUpPage() {
  return (
    <WelcomeScreen>
      <SignUp />
    </WelcomeScreen>
  );
}
