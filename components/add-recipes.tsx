"use client";

import { AddRecipesLinks } from "@/components/add-recipes-links";
import { CustomRecipeForm } from "@/components/custom-recipe-form";
import { PageGlow } from "@/components/page-glow";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function AddRecipes({
  initialText,
  boards,
  canPublish,
}: {
  initialText: string;
  boards: { boardId: string; name: string }[];
  canPublish: boolean;
}) {
  // Both tabs stay mounted so switching keeps a chosen photo and live progress.
  return (
    <Tabs defaultValue="links" className="space-y-2.5 md:space-y-5">
      <PageGlow />
      <TabsList className="grid animate-rise grid-cols-2 md:inline-grid md:min-w-96">
        <TabsTrigger value="links">Paste links</TabsTrigger>
        <TabsTrigger value="manual">Type it in</TabsTrigger>
      </TabsList>
      <TabsContent value="links" forceMount className="data-[state=inactive]:hidden">
        <AddRecipesLinks initialText={initialText} />
      </TabsContent>
      <TabsContent value="manual" forceMount className="data-[state=inactive]:hidden">
        <CustomRecipeForm boards={boards} canPublish={canPublish} />
      </TabsContent>
    </Tabs>
  );
}
