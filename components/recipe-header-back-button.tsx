"use client";

import { ChevronLeft } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

const RecipeHeaderBackButtonContext = createContext({
  showBack: false,
  setShowBack: (_showBack: boolean) => {},
  backHref: null as string | null,
  setBackHref: (_backHref: string | null) => {},
});

export function RecipeHeaderBackButtonProvider({ children }: { children: ReactNode }) {
  const [showBack, setShowBack] = useState(false);
  const [backHref, setBackHref] = useState<string | null>(null);

  return (
    <RecipeHeaderBackButtonContext.Provider value={{ showBack, setShowBack, backHref, setBackHref }}>
      {children}
    </RecipeHeaderBackButtonContext.Provider>
  );
}

export function RecipeHeaderBackButtonEnabled({
  showBack = true,
  backHref = null,
}: {
  showBack?: boolean;
  backHref?: string | null;
}) {
  const { setShowBack, setBackHref } = useContext(RecipeHeaderBackButtonContext);

  useEffect(() => {
    setShowBack(showBack);
    setBackHref(backHref);
    return () => {
      setShowBack(false);
      setBackHref(null);
    };
  }, [backHref, setBackHref, setShowBack, showBack]);

  return null;
}

function useGoBack() {
  const router = useRouter();
  const { backHref } = useContext(RecipeHeaderBackButtonContext);

  return () => {
    if (backHref) router.push(backHref);
    else if (window.history.length > 1) router.back();
    else router.push("/");
  };
}

/** A round back button for pages that hide the header on phones. */
export function RecipeBackButton({ className }: { className?: string }) {
  const goBack = useGoBack();

  return (
    <Button type="button" variant="ghost" size="icon" className={className} aria-label="Go back" onClick={goBack}>
      <Icon icon={ChevronLeft} size="lg" />
    </Button>
  );
}

export function RecipeHeaderBackButton() {
  const { showBack } = useContext(RecipeHeaderBackButtonContext);
  const goBack = useGoBack();

  if (!showBack) return null;

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="shrink-0"
      aria-label="Go back"
      onClick={goBack}
    >
      <Icon icon={ChevronLeft} size="lg" />
    </Button>
  );
}
